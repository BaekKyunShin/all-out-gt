import type { GhostStore } from '../save/ghostStore';
import type { RaceStore } from '../save/raceStore';
import { asAccount, type AccountState } from './account';
import { isPermanent, type Api, type ApiResult } from './api';
import type { RaceResult } from './types';
import type { Uploader } from './uploader';

/** 동기화가 쓰는 계정 사본(AccountRecords의 사본 — 좁은 꼴). */
interface SyncCopy {
  readonly id: number;
  readonly ghosts: Pick<GhostStore, 'applyServer'>;
  readonly race: Pick<RaceStore, 'add' | 'unsent' | 'markSent' | 'discard' | 'beginFetch' | 'applyServer'>;
}

/** 지금 계정 사본을 내는 쪽(AccountRecords — 로그인 전이면 undefined). */
interface SyncRecords {
  readonly current: SyncCopy | undefined;
}

/** 결승한 레이스 한 판(Game의 RaceSummary에서 쓰는 칸). 완주 랩이 없으면 bestLapMs 없음. */
type FinishedRace = Pick<RaceResult, 'trackId' | 'carId' | 'timeOfDay' | 'weather'> & { position: number; distanceM: number; bestLapMs?: number };

/** 지금 계정 사본의 「내 기록」 받기: 아직(로그인 전 포함) · 받는 중 · 받음 · 못 받음(사본은 그대로 — 다음 계기에 다시). */
type SyncStatus = 'idle' | 'loading' | 'ready' | 'failed';

/** 단계의 끝: 다음 단계로 · 이번 동기화를 멈춤(서버에 닿지 못함 · 로그인 풀림 · 계정이 바뀜 — 다음 요청도 소용없다). */
type Step = 'go' | 'stop';

/** 판 번호(UUID v4 소문자). crypto.randomUUID는 보안 출처에만 있어(LAN http 개발 서버엔 없다) 직접 짓는다. */
function uuidV4(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * 지금 계정의 이 PC 사본을 서버(원본)와 맞춘다(설계 3절). sync: ① 「내 기록」을 받아 답의 계정을 보고 두 사본에 합치고 ② 못 보낸 레이스 판을
 * 옛것부터 하나씩 보내고 ③ 못 올린 기록 도전 판을 올린다(Uploader). 받기가 먼저라 쿠키가 다른 계정이면 판을 보내기 전에 안다.
 * ②에서 하나라도 보냈으면 ③ 전에 한 번 더 받는다(「받는 중」 그대로): 서버에 이미 있던 판(보낸 답을 잃음 · 다른 탭이 보냄)은 답 줄과 이 PC의 판에
 * 다 들어 두 번 세이고, 결승 차례는 보내기만 해 다음 받기까지(보통 새로 고칠 때까지) 남는다 — 다음 받기의 표가 보낸 판으로 정리한다.
 * 로그인 전이면 하지 않는다. 한 탭에 하나씩만 돌고, 도는 동안 또 부르면 끝난 뒤 한 번 더 돈다.
 * 받기는 조작 기록까지 전부 받는다(다 찬 계정 72줄 실측 약 880KB, gzip 108KB · br 68KB — 계정 기록 계획 5.2) — 배포에서 함수 응답 압축(content-encoding)을 확인한 뒤 다시 본다(계획 6.5).
 * 던지지 않는다(예상 못 한 오류는 console.error · failed).
 */
export class RecordSync {
  private readonly api: Pick<Api, 'race' | 'myRecords'>;
  private readonly account: Pick<AccountState, 'nickname' | 'stamp' | 'clearIf' | 'setIf'>;
  private readonly records: SyncRecords;
  private readonly uploader: Pick<Uploader, 'flush'>;
  private readonly listeners = new Set<(status: SyncStatus) => void>();
  /** 마지막으로 상태를 낸 사본과 그 상태. */
  private state: { copy: SyncCopy | undefined; status: SyncStatus } = { copy: undefined, status: 'idle' };
  private running: Promise<void> | undefined;
  /** 도는 동안 또 불렸다 — 끝난 뒤 한 번 더. */
  private again = false;
  /** 다음 차례에 받기·올리기까지 할지(sync가 불렸다). */
  private wantFull = false;

  constructor(
    api: Pick<Api, 'race' | 'myRecords'>,
    account: Pick<AccountState, 'nickname' | 'stamp' | 'clearIf' | 'setIf'>,
    records: SyncRecords,
    uploader: Pick<Uploader, 'flush'>,
  ) {
    this.api = api;
    this.account = account;
    this.records = records;
    this.uploader = uploader;
  }

  /** 지금 계정 사본의 상태(계정이 바뀐 뒤 아직 돌지 않았으면 idle). */
  get status(): SyncStatus {
    return this.state.copy === this.records.current ? this.state.status : 'idle';
  }

  /** 지금 계정 사본의 상태가 바뀔 때마다 부른다(던져도 동기화는 이어 간다). 돌려준 함수를 부르면 끊는다. */
  subscribe(fn: (status: SyncStatus) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** 받기 · 보내기 · 올리기(첫 화면 뒤 · 로그인 · 다른 탭 로그인). 다시 돈 것까지 끝나면 풀린다. */
  sync(): Promise<void> {
    return this.request(true);
  }

  /**
   * 레이스 결승: 로그인했으면 판 결과를 사본에 남기고 보낸다. 이 사본을 이미 받았으면 보내기만(사본은 서버 줄 ⊕ 이 PC의 판이라 그 판이 이미 보인다),
   * 아직 받지 못했거나 지난 받기가 실패했으면 받기부터 다시(sync와 같은 차례). 로그인 전이면 아무것도 하지 않는다(손님은 기록을 남기지 않는다).
   */
  raceFinished(r: FinishedRace): Promise<void> {
    const copy = this.records.current;
    if (!copy) return Promise.resolve();
    copy.race.add({
      id: uuidV4(),
      trackId: r.trackId,
      carId: r.carId,
      timeOfDay: r.timeOfDay,
      weather: r.weather,
      bestLapMs: r.bestLapMs ?? null,
      won: r.position === 1,
      distanceKm: r.distanceM / 1000,
    });
    return this.request(false);
  }

  /** full: 받기·올리기까지(아니면 보내기만 — 이 사본을 아직 받지 못했으면 그래도 받는다). */
  private request(full: boolean): Promise<void> {
    this.wantFull ||= full;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    return (this.running = this.loop());
  }

  private async loop(): Promise<void> {
    try {
      await null; // running을 먼저 쥔다 — 첫 알림을 받는 쪽이 sync를 불러도 루프가 둘이 되지 않게
      do {
        this.again = false;
        await this.once();
      } while (this.again);
    } finally {
      this.running = undefined;
    }
  }

  private async once(): Promise<void> {
    const copy = this.records.current;
    const loaded = this.state.copy === copy && this.state.status === 'ready';
    const full = this.wantFull || !loaded;
    this.wantFull = false;
    if (!copy) return this.set(undefined, 'idle');
    if (full) this.set(copy, 'loading');
    try {
      const got = full ? await this.receive(copy) : undefined;
      if (got === 'stop') return this.set(copy, 'failed');
      const sent = await this.sendRaces(copy);
      if (sent.step === 'stop') return this.set(copy, 'failed');
      if (got === undefined) return;
      if (sent.any) {
        // 보낸 판을 받기 표에 싣도록 한 번 더 받는다(올리기는 그 차례에)
        this.again = this.wantFull = true;
        return;
      }
      this.set(copy, got);
      void this.uploader.flush();
    } catch (e) {
      console.error('기록을 맞추다 예상 못 한 오류가 났다(다음에 다시)', e);
      this.set(copy, 'failed');
    }
  }

  /**
   * ② 못 보낸 레이스 판을 옛것부터 하나씩. 받으면(같은 판을 다시 받은 것 포함) 보냄, 결코 받지 않는 판(isPermanent)은 버리고 다음으로.
   * 그 밖의 실패면 남은 판은 다음에 — 한도·서버 오류는 올리기로 넘어가고, 닿지 못함·로그인 풀림은 멈춘다. 하나라도 보냈는지(any)도 낸다.
   * 보내는 사이 계정이 바뀌면 멈춘다(판에는 계정이 없다 — 다른 계정의 로그인으로 보내지 않게).
   * 알려진 한계: 판에 계정이 없어 쿠키가 다른 계정이면 그 계정으로 간다. 받기(①)가 먼저 답의 계정을 보지만, 이미 받은 사본의 결승(보내기만)과
   * 받기가 실패한(서버 오류) 차례에는 번호를 보지 않는다 — 결승 직후 기록 도전 올리기(Uploader.afterFinish)도 같다. 둘 다 다른 탭의 로그인을
   * 이 탭이 알기 전까지(보통 몇 ms)다. 그 탭의 로그인 기억 쓰기가 한도로 삼켜지면 새로 고칠 때까지 가므로, 그 탭이 옛 기억을 지워
   * (AccountState.write) 이 탭을 손님으로 떨군다 — 지우기마저 실패하면 남는다. 바로잡으려면 서버가 요청의 계정 번호를 본다 — 이번 범위 밖.
   * 어떤 판이 늘 server로 실패하면(서버 버그) 그 뒤 판은 그 판에서 멈춘다(Uploader와 같은 한계).
   */
  private async sendRaces(copy: SyncCopy): Promise<{ step: Step; any: boolean }> {
    let any = false;
    for (const r of copy.race.unsent()) {
      if (this.records.current !== copy) return { step: 'stop', any };
      const stamp = this.account.stamp();
      const res = await this.api.race(r);
      if (res.ok) {
        copy.race.markSent(r.id);
        any = true;
      } else if (isPermanent(res)) {
        console.warn('서버가 받지 않는 레이스 판을 버린다', res.detail, r);
        copy.race.discard(r.id);
      } else {
        return { step: this.afterFailure(res, stamp), any };
      }
    }
    return { step: 'go', any };
  }

  /**
   * ① 「내 기록」을 받아 두 사본에 합친다. 요청 표(beginFetch)는 요청 전에 받는다 — 받는 사이 보낸 판은 답에 들었는지 몰라 남기게(RaceStore).
   * 그사이 계정이 바뀌었으면 묻지 않고 멈춘다. 답의 계정이 기억과 다르면(쿠키가 다른 계정 — 다른 탭의 로그인 기억 쓰기가 한도로 삼켜졌다 등)
   * 요청 뒤 바뀐 것이 없을 때 계정 상태를 답의 계정으로 바로잡는다(setIf). 번호가 다르면 이 사본엔 합치지 않고 멈춘다 — 판을 보내지도 올리지도
   * 않는다(App이 사본이 바뀔 때마다 sync를 다시 불러 맞는 사본으로 다시 돈다). 답의 계정 꼴(번호·닉네임)이 틀리면 경고하고 멈춘다.
   * 사본이 꼴이 틀린 답을 받지 않으면 failed(받은 쪽은 합친다).
   * 알려진 한계: 이미 어긋나 있을 때 다른 탭이 로그아웃하면, 그 storage 이벤트가 오기 전 몇 ms 사이의 답으로 setIf가 로그인 키를 다시 쓸 수 있다
   * (모든 탭이 쿠키 없는 계정으로 로그인한 채로 보인다) — 다음 요청의 auth가 지워 저절로 풀린다.
   */
  private async receive(copy: SyncCopy): Promise<'ready' | 'failed' | 'stop'> {
    if (this.records.current !== copy) return 'stop';
    const ticket = copy.race.beginFetch();
    const stamp = this.account.stamp();
    const res = await this.api.myRecords();
    if (!res.ok) return this.afterFailure(res, stamp) === 'stop' ? 'stop' : 'failed';
    const who = asAccount(res.value);
    if (!who) {
      console.warn('받은 기록의 계정 꼴이 틀려 받지 않는다', res.value);
      return 'stop';
    }
    if (who.id !== copy.id || who.nickname !== this.account.nickname) {
      console.warn('받은 기록의 계정이 기억과 달라 답의 계정으로 바로잡는다', who, copy.id);
      if (!this.account.setIf(stamp, who) || who.id !== copy.id) return 'stop';
    }
    const ghosts = copy.ghosts.applyServer(res.value.challenge);
    const race = copy.race.applyServer(res.value.race, ticket);
    return ghosts && race ? 'ready' : 'failed';
  }

  /** 실패 답 뒤: 닿지 못함이면 멈춘다, 로그인 풀림이면 그때와 로그인이 같을 때만 계정을 지우고 멈춘다, 그 밖은 다음 단계로. */
  private afterFailure(res: Extract<ApiResult<unknown>, { ok: false }>, stamp: number): Step {
    if (res.error === 'auth') this.account.clearIf(stamp);
    return res.error === 'offline' || res.error === 'auth' ? 'stop' : 'go';
  }

  /** 그 사본의 상태를 남기고, 지금 계정 사본이면 알린다(그사이 계정이 바뀌었으면 남의 상태를 알리지 않는다). 받는 쪽이 던져도 이어 간다. */
  private set(copy: SyncCopy | undefined, status: SyncStatus): void {
    if (this.state.copy === copy && this.state.status === status) return;
    this.state = { copy, status };
    if (copy !== this.records.current) return;
    for (const fn of this.listeners) {
      try {
        fn(status);
      } catch (e) {
        console.error('동기화 상태를 받는 쪽이 던졌다', e);
      }
    }
  }
}
