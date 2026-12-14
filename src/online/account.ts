import type { StorageChange, StorageEventSource, StorageLike } from '../save/store';
import { isRecord, parseJson } from './json';
import type { AccountAnswer } from './types';

/**
 * 로그인한 계정(번호 · 닉네임)을 기억하는 키(옛 이름 접두어 그대로 — 저장 키 규칙). 랜딩도 읽는다(있을 때만 「내 기록」을 묻는다 — site/auth.ts ·
 * 그리기 전 site/index.html 인라인 스크립트, 판정은 asAccount와 같다 — site/auth.test.ts가 견준다).
 */
export const ACCOUNT_KEY = 'apex-overdrive:account';

/**
 * 이 기기에서 마지막으로 로그인한 닉네임(로그아웃해도 남고, 계정을 지우면 잊는다 — 로그인 카드의 로그인 탭 미리 채우기).
 * 로그인 키와 나눈 까닭: 로그인 키는 「있으면 로그인」이라 다른 탭이 그 키의 바뀜으로 로그인·로그아웃을 따라간다 — 남겨 둘 값을 섞지 않는다.
 */
export const LAST_NICK_KEY = 'apex-overdrive:last-nickname';

/** 로그인 상태가 어디서 바뀌었나: 이 탭(set·clear) · 다른 탭(storage 이벤트 — listen). */
export type AccountChangeFrom = 'here' | 'otherTab';

/** 닉네임으로 볼 수 있는 값(글자이고 공백뿐이 아님 — 서버 닉네임은 앞뒤 공백이 없다). */
const isNickname = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
/** 계정 번호로 볼 수 있는 값(서버 players.id — 1부터 오르는 정수). */
const isAccountId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;

/**
 * 서버 답(가입·로그인·나)이나 기억에서 읽은 값이 계정이면 닉네임 · 번호 두 칸만 새 객체로, 아니면 undefined.
 * 모양은 우리 서버가 지키지만 틀린 값을 로그인 상태로 두지 않는다(계정 화면은 없음을 서버 오류로 다룬다).
 */
export function asAccount(v: unknown): AccountAnswer | undefined {
  if (!isRecord(v)) return undefined;
  const { nickname, id } = v;
  return isNickname(nickname) && isAccountId(id) ? { nickname, id } : undefined;
}

/** 같은 계정인가(둘 다 로그인 전이어도 같다). */
const same = (a: AccountAnswer | undefined, b: AccountAnswer | undefined): boolean => a?.id === b?.id && a?.nickname === b?.nickname;

/**
 * 이 브라우저의 로그인 상태(설계 3-2). 로그인 열쇠는 HttpOnly 쿠키라 스크립트가 못 읽으니, 계정 번호(계정별 사본 키)와 화면에 띄울 닉네임만
 * 따로 기억한다(`{"nickname":"…","id":N}` — 비밀 아님, 서버가 진실. 번호가 없는 옛 꼴은 로그인 전으로 읽는다). 로그인이 풀렸으면 서버에 묻는 요청
 * (「내 기록」 받기·올리기)이 auth로 알려 clearIf로 지운다. 쿠키가 기억과 다른 계정이면 「내 기록」 답의 계정으로 setIf. 다른 탭의 로그인·로그아웃은
 * listen으로 따라간다. 기억이 없는데 쿠키가 살아 있으면 다시 로그인할 때까지 모른다. 저장소가 없거나 쓰기에 실패하면 메모리에만 둔다(그 실행 동안만
 * 로그인 상태가 남는다 — 로그인 키는 옛 값을 지워 본다, write). 마지막으로 로그인한 닉네임(lastNickname)은 따로 기억한다(LAST_NICK_KEY — `{"nickname":"…"}`, 저장소 규칙은 같다).
 */
export class AccountState {
  private readonly storage: StorageLike | null;
  private readonly key: string;
  private readonly lastKey: string;
  private current: AccountAnswer | undefined;
  private last: string | undefined;
  private readonly listeners = new Set<(account: AccountAnswer | undefined, from: AccountChangeFrom) => void>();
  /**
   * 새로 알게 될 때마다 오른다(set·clear — 값이 같아도 — · 다른 탭의 바뀜).
   * 요청(기록 올리기·「내 기록」 받기)은 stamp·clearIf·setIf로 보낼 때의 번호와 답이 온 때의 번호가 같을 때만 늦은 답을 쓴다 — 날아가는 동안 더 새로 안 것을 덮지 않게.
   */
  private epoch = 0;

  constructor(storage: StorageLike | null, key = ACCOUNT_KEY, lastKey = LAST_NICK_KEY) {
    this.storage = storage;
    this.key = key;
    this.lastKey = lastKey;
    this.current = this.readAccount();
    this.last = this.readLast();
  }

  /** 로그인한 닉네임(로그인 전이면 undefined). */
  get nickname(): string | undefined {
    return this.current?.nickname;
  }

  /** 로그인한 계정 번호(계정별 사본 키 — 로그인 전이면 undefined). */
  get id(): number | undefined {
    return this.current?.id;
  }

  /** 이 기기에서 마지막으로 로그인한 닉네임: 로그아웃·로그인이 풀려도 남고, 계정을 지우면(clear forget) 없다. 로그인 중이면 그 닉네임. */
  get lastNickname(): string | undefined {
    return this.last;
  }

  /**
   * 계정이 바뀔 때마다(번호나 닉네임) 새 계정(로그아웃이면 undefined)과 바뀐 곳(이 탭 here · 다른 탭 otherTab)으로 부른다. 돌려주는 함수를 부르면 구독을 끊는다.
   * 바뀐 곳은 다른 탭의 로그인만 따로 받으려는 쪽(계정 화면 — 로그인·계정 만들기 카드는 다른 탭이 로그인하면 닫는다)이 쓴다.
   * 구독자가 던지면 SaveStore처럼 부른 쪽으로 나간다(값·저장은 이미 바뀐 뒤 — 뒤 구독자는 이번 알림을 못 받는다).
   */
  subscribe(listener: (account: AccountAnswer | undefined, from: AccountChangeFrom) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 가입·로그인에 성공했을 때(서버가 답한 계정 — 번호 · 닉네임만 기억한다). 빈 닉네임·틀린 번호는 부른 쪽 버그라 던진다. */
  set(answer: AccountAnswer): void {
    const account = asAccount(answer);
    if (!account) throw new Error('번호·닉네임이 맞지 않는 계정으로 로그인 상태를 둘 수 없다');
    this.epoch++;
    this.remember(account.nickname);
    this.apply(account);
  }

  /**
   * 로그아웃·로그인이 풀렸을 때(마지막 닉네임은 남는다). 계정을 지웠으면 forget — 마지막 닉네임도 잊는다(알리기 전에 — 구독자도 잊은 것을 본다).
   * 로그인 전에 forget만 해도 된다(그때는 알림이 없다).
   */
  clear(opts: { forget?: boolean } = {}): void {
    this.epoch++;
    if (opts.forget) this.forgetLast();
    this.apply(undefined);
  }

  /** 지금 로그인 상태의 표식. 로그인 열쇠를 싣는 요청을 보내기 직전에 받아 두었다가 그 요청이 auth로 답하면 clearIf에 넘긴다. */
  stamp(): number {
    return this.epoch;
  }

  /**
   * 표식을 받은 뒤 set·clear·다른 탭의 바뀜이 없었을 때만 지운다(지웠으면 참). 오래 걸리는 올리기 사이 로그아웃 → 다른 계정으로
   * 로그인했는데, 옛 열쇠로 보낸 요청의 늦은 auth가 새 로그인을 지우지 않게.
   * 알려진 한계: 다른 탭이 기억된 것과 같은 계정(번호·닉네임)으로 다시 로그인하면 storage 이벤트가 오지 않아 늦은 auth가 지울 수 있다(드물다 — 다시 로그인하면 된다).
   */
  clearIf(stamp: number): boolean {
    if (stamp !== this.epoch) return false;
    this.clear();
    return true;
  }

  /**
   * 표식을 받은 뒤 바뀐 것이 없을 때만 그 계정으로 둔다(뒀으면 참). 쿠키의 계정이 기억과 다를 때(RecordSync — 「내 기록」 답의 계정) 쓴다:
   * 다른 탭의 로그인 기억 쓰기가 용량에 걸려 삼켜지면 이 탭은 옛 계정을 기억한 채로 남는다.
   */
  setIf(stamp: number, answer: AccountAnswer): boolean {
    if (stamp !== this.epoch) return false;
    this.set(answer);
    return true;
  }

  /**
   * 다른 탭의 로그인·로그아웃을 따라간다(같은 키나 저장소 전체가 바뀌면 다시 읽어, 바뀌었으면 알린다). 돌려주는 함수를 부르면 그만 듣는다.
   * storage 이벤트는 다른 탭의 쓰기에만 오니 자기 쓰기로 되돌아 알리는 일은 없다.
   */
  listen(target: StorageEventSource): () => void {
    const onStorage = (e: StorageChange): void => {
      // 마지막 닉네임은 다시 읽기만 한다(로그인 상태가 아니다 — 알림·표식과 무관)
      if (e.key === null || e.key === this.lastKey) this.last = this.readLast();
      if (e.key !== null && e.key !== this.key) return;
      this.epoch++;
      const next = this.readAccount();
      if (same(next, this.current)) return;
      this.current = next;
      this.notify('otherTab');
    };
    target.addEventListener('storage', onStorage);
    return () => target.removeEventListener('storage', onStorage);
  }

  /** 바뀌었으면 메모리 → 저장소 → 알림 차례로. */
  private apply(next: AccountAnswer | undefined): void {
    if (same(next, this.current)) return;
    this.current = next;
    this.write(this.key, next);
    this.notify('here');
  }

  private notify(from: AccountChangeFrom): void {
    for (const listener of this.listeners) listener(this.current, from);
  }

  /** 마지막 닉네임을 기억한다(바뀌었을 때만 쓴다). */
  private remember(nickname: string): void {
    if (nickname === this.last) return;
    this.last = nickname;
    this.write(this.lastKey, { nickname });
  }

  private forgetLast(): void {
    if (this.last === undefined) return;
    this.last = undefined;
    this.write(this.lastKey, undefined);
  }

  /** 기억한 계정(로그인 키). */
  private readAccount(): AccountAnswer | undefined {
    return asAccount(this.read(this.key));
  }

  /** 기억한 마지막 닉네임(마지막 닉네임 키). */
  private readLast(): string | undefined {
    const v = this.read(this.lastKey);
    return isRecord(v) && isNickname(v.nickname) ? v.nickname : undefined;
  }

  /**
   * 기억한 값(JSON). 읽을 수 없거나 모양이 틀리면 없는 것으로 보기만 하고 지우지 않는다 — 배포 뒤 옛 탭·새 탭이 같이 열려 저장 꼴이 다르면
   * 한 탭이 다른 탭의 로그인 값을 지우게 된다(로그인·로그아웃의 쓰기가 덮어쓴다).
   */
  private read(key: string): unknown {
    let raw: string | null;
    try {
      raw = this.storage?.getItem(key) ?? null;
    } catch {
      return undefined;
    }
    return raw === null ? undefined : parseJson(raw);
  }

  /**
   * 쓰기 실패(용량·차단)는 삼킨다 — 메모리 값은 이미 바뀌었다. 로그인 키를 못 썼으면 옛 값을 지워 본다: 다른 탭이 옛 계정에 남으면
   * 새 쿠키로 그 계정의 판을 보낸다 — 지우면 손님으로 떨어진다(지우기는 용량에 걸리지 않는다).
   */
  private write(key: string, value: object | undefined): void {
    try {
      if (value === undefined) this.storage?.removeItem(key);
      else this.storage?.setItem(key, JSON.stringify(value));
    } catch {
      if (key !== this.key || value === undefined) return; // 메모리에만 둔다
      try {
        this.storage?.removeItem(key);
      } catch {
        // 지우기도 막혔다 — 메모리에만 둔다
      }
    }
  }
}
