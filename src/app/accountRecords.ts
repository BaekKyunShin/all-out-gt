import type { AccountState } from '../online/account';
import { accountKey, accountKeysIn, type StorageKeys } from '../save/accountKeys';
import { DeferredWriter } from '../save/deferredWriter';
import { GhostStore, type PendingUpload } from '../save/ghostStore';
import { RaceStore } from '../save/raceStore';
import type { StorageEventSource, StorageLike } from '../save/store';
import { SIM_VERSION } from '../sim/version';

/** 한 계정의 이 PC 사본: 기록 도전 · 레이스(키는 accountKey — 계정 번호로 나눈다). */
interface AccountCopy {
  readonly id: number;
  readonly ghosts: GhostStore;
  readonly race: RaceStore;
}

/** 로그인 전 기록 도전 사본(memory): 올릴 것이 없다 — 손님은 기록을 올리지 않는다(결과 판에 순위 줄이 없다). */
class GuestGhosts extends GhostStore {
  override pending(): PendingUpload[] {
    return [];
  }
}

/** 이 탭에서 연 사본과 그 사본의 다른 탭 듣기 끊기. */
interface Opened {
  copy: AccountCopy;
  unlisten: () => void;
}

/**
 * 지금 로그인한 계정의 이 PC 사본(로그인 전이면 없음 — 손님은 기록을 남기지 않는다). 계정 상태를 따라(로그인·로그아웃·다른 탭) 바꿔 끼우고 onChange로 알린다.
 * 계정 번호마다 이 탭에 사본 하나 — 같은 키를 두 인스턴스가 쥐면 같은 탭의 쓰기에는 storage 이벤트가 없어 서로 못 보고(올린 판을 다시 올린다),
 * 올리기의 늦은 로그인 확인(Uploader — 사본이 같은지)도 틀린다. 그래서 로그아웃해도 연 사본은 닫지 않고(저장소에도 남는다) 다시 로그인하면 그대로 쓴다
 * (다른 탭이 그 키를 지웠을 때만 닫는다 — closeGone).
 * 사본의 쓰기는 모두 같은 쓰개(DeferredWriter — 주행 중 미루기)로. 저장소가 한도에 걸리면 못 보낸 기록이 없는 다른 계정 사본을 지워 자리를 낸다(freeSpace).
 */
export class AccountRecords {
  private readonly storage: (StorageLike & StorageKeys) | null;
  private readonly writer: DeferredWriter;
  private readonly events: StorageEventSource;
  private readonly opened = new Map<number, Opened>();
  private readonly listeners = new Set<(copy: AccountCopy | undefined) => void>();
  private now: AccountCopy | undefined;
  private mem: GhostStore | undefined;

  /** events: 다른 탭의 쓰기를 들을 곳(브라우저에서는 window). */
  constructor(
    storage: (StorageLike & StorageKeys) | null,
    account: Pick<AccountState, 'id' | 'subscribe'>,
    writer: DeferredWriter,
    events: StorageEventSource,
  ) {
    this.storage = storage;
    this.writer = writer;
    this.events = events;
    this.now = account.id === undefined ? undefined : this.open(account.id);
    account.subscribe((a) => this.follow(a?.id));
    events.addEventListener('storage', (e) => this.closeGone(e.key));
  }

  /** 지금 계정의 사본(로그인 전이면 undefined). */
  get current(): AccountCopy | undefined {
    return this.now;
  }

  /** 사본이 바뀔 때마다(다른 계정 · 로그아웃) 새 사본으로 부른다. 돌려준 함수를 부르면 끊는다. */
  onChange(fn: (copy: AccountCopy | undefined) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** 저장소 없는 기록 도전 사본(로그인 전 자동 주행 — E2E·시험): 저장도 올리기도 하지 않는다. 페이지 동안 같은 것(다음 판의 반투명한 차). */
  memory(): GhostStore {
    return (this.mem ??= new GuestGhosts(null, '', this.writer));
  }

  /**
   * 계정을 지웠을 때(서버가 지운 뒤 — 로그인 상태를 지운 다음에 부른다): 이 탭에서 연 그 계정 사본을 닫고(미룬 쓰기 · 늦은 올림 표시 · 다른 탭 알림이
   * 키를 다시 만들지 않게) 저장소의 그 계정 키를 모두 지운다.
   */
  deleteAccountData(id: number): void {
    this.forget(id);
  }

  private follow(id: number | undefined): void {
    const next = id === undefined ? undefined : this.open(id);
    if (next === this.now) return;
    this.now = next;
    for (const fn of this.listeners) fn(next);
  }

  /** 그 계정의 사본(이 탭에서 이미 열었으면 그것). 열면 다른 탭의 쓰기를 듣는다. */
  private open(id: number): AccountCopy {
    const have = this.opened.get(id);
    if (have) return have.copy;
    const free = (): boolean => this.freeSpace(id);
    const copy: AccountCopy = {
      id,
      ghosts: new GhostStore(this.storage, accountKey(id, 'ghosts'), this.writer, free),
      race: new RaceStore(this.storage, accountKey(id, 'race'), this.writer, free),
    };
    const offs = [copy.ghosts.listen(this.events), copy.race.listen(this.events)];
    this.opened.set(id, { copy, unlisten: () => offs.forEach((off) => off()) });
    return copy;
  }

  /** 이 탭에서 연 그 계정 사본을 닫는다(그 뒤로는 저장소에 쓰지 않고 다른 탭을 듣지 않는다 — 다시 열면 새 사본). */
  private close(id: number): void {
    const o = this.opened.get(id);
    if (!o) return;
    o.copy.ghosts.close();
    o.copy.race.close();
    o.unlisten();
    this.opened.delete(id);
  }

  /**
   * 다른 탭이 연 사본의 키를 지웠으면(계정 지우기 · 자리 내기 · 비우기) 그 사본을 닫는다 — 미룬 쓰기·늦은 올림 표시가 키를 다시 만들지 않게.
   * 지금 계정 사본은 닫지 않는다(그 계정은 이 탭에서 쓰는 중 — 계정을 지운 탭은 로그인 상태부터 지우므로 이 탭도 먼저 로그아웃한다).
   */
  private closeGone(key: string | null): void {
    const storage = this.storage;
    if (!storage) return;
    const gone = (k: string): boolean => {
      try {
        return storage.getItem(k) === null;
      } catch {
        return false;
      }
    };
    for (const id of [...this.opened.keys()]) {
      if (id === this.now?.id) continue;
      const keys = [accountKey(id, 'ghosts'), accountKey(id, 'race')].filter((k) => key === null || k === key);
      if (keys.some(gone)) this.close(id);
    }
  }

  /** 그 계정 사본을 이 탭에서 닫고 저장소의 그 계정 키를 모두 지운다. 지운 키가 있었는지(지우다 실패하면 거짓). */
  private forget(id: number): boolean {
    this.close(id);
    if (!this.storage) return false;
    const keys = accountKeysIn(this.storage).get(id) ?? [];
    try {
      for (const k of keys) this.storage.removeItem(k);
    } catch {
      return false;
    }
    return keys.length > 0;
  }

  /**
   * 한도에 걸린 사본(own 계정)의 자리를 낸다: 서버로 못 보낸 기록이 없는 다른 계정 사본 하나를 지운다(서버에서 다시 받으면 된다, 번호 순).
   * 못 보낸 것이 있는 사본은 지우지 않는다 — 그 사람은 지금 없어 그 기록은 이 PC에만 있다(own이 지금 계정이면 메모리에만 두어도 동기화로 서버에 간다.
   * 단서: own이 로그아웃한 계정이면 동기화가 돌지 않아, 메모리에만 둔 그 기록은 새로 고치면 잃는다).
   * own과 지금 계정의 사본도 지우지 않는다. 지웠는지(지울 것이 없으면 거짓 — 쓰는 쪽은 메모리에만 둔다).
   */
  private freeSpace(own: number): boolean {
    if (!this.storage) return false;
    const others = [...accountKeysIn(this.storage).keys()].filter((id) => id !== own && id !== this.now?.id);
    const victim = others.find((id) => !this.mayHaveUnsent(id));
    if (victim === undefined) {
      console.warn('저장 공간이 모자라다 — 이 계정 사본은 메모리에만', own);
      return false;
    }
    return this.forget(victim);
  }

  /**
   * 그 계정 사본에 서버로 못 보낸 기록이 있을 수 있나. 이 탭에서 연 사본이면 그것으로, 아니면 저장소를 읽기만 한다(자리를 낼 때만 푼다).
   * 다 읽을 수 없으면(다음 판의 꼴 · 저장소 막힘 · 깨진 기록 도전 기록) 모르니 있다고 본다.
   */
  private mayHaveUnsent(id: number): boolean {
    const { ghosts, race } = this.opened.get(id)?.copy ?? this.peek(id);
    if (!ghosts.persistent || !race.persistent || ghosts.dropped) return true;
    return ghosts.pending(SIM_VERSION).length > 0 || race.unsent().length > 0;
  }

  /** 저장소의 그 계정 사본을 읽기만 한다: 쓰기(깨진 부분 백업 등)는 끝내 내보내지 않는 쓰개에 맡겨 버린다. */
  private peek(id: number): Omit<AccountCopy, 'id'> {
    const never = new DeferredWriter(() => true);
    return { ghosts: new GhostStore(this.storage, accountKey(id, 'ghosts'), never), race: new RaceStore(this.storage, accountKey(id, 'race'), never) };
  }
}
