import { fromBase64 } from '../core/base64';
import type { GhostEntry, GhostStore } from '../save/ghostStore';
import { decodeInputs, inputsByteLength } from '../sim/race/ghostCodec';
import { checkInputLog } from '../sim/race/inputLogCheck';
import { SIM_VERSION } from '../sim/version';
import type { AccountState } from './account';
import type { Api } from './api';
import type { Submission } from './submission';
import type { RankState } from './types';

/** 올릴 판 하나: 결승한 기록(GhostEntry)이나 저장소의 올릴 차례 항목(PendingUpload) — 제출과 올림 표시에 드는 칸만. */
export type UploadRun = Pick<GhostEntry, 'trackId' | 'surface' | 'carId' | 'assists' | 'sim' | 'inputs' | 'lapMs'>;

/** Uploader가 쓰는 저장소(계정 사본)·계정(좁은 꼴 — 시험에서 가짜로 바꿔 끼운다). */
export type UploadStore = Pick<GhostStore, 'pending' | 'markUpload'>;
export type UploadAccount = Pick<AccountState, 'id' | 'nickname' | 'stamp' | 'clearIf'>;

/** 판을 짚는 칸(트랙·노면·차·시각) — 결승한 기록·올릴 차례 항목을 그대로 넘긴다. */
export type RunRef = Pick<GhostEntry, 'trackId' | 'surface' | 'carId' | 'lapMs'>;

/** 판 열쇠. Game이 결과 판의 판을 같은 함수로 짚어 onRank를 거른다. */
export const uploadKey = (r: RunRef): string => JSON.stringify([r.trackId, r.surface, r.carId, r.lapMs]);

/** 제출 모양(설계 3-3): 칸·보조·물리 버전·조작 기록 + 브라우저가 잰 랩(서버는 비교 로그에만 쓴다). */
export function submissionOf(r: UploadRun): Submission {
  return { trackId: r.trackId, surface: r.surface, carId: r.carId, assists: r.assists, sim: r.sim, inputs: r.inputs, clientLapMs: r.lapMs };
}

/**
 * 서버(server/verify.ts)와 같은 규칙으로 조작 기록을 먼저 본다: 풀리는지 · 뒤에 군더더기가 없는지 · checkInputLog.
 * 걸리는 기록은 서버도 같은 공용 코드로 거절하니 보내 봐야 한도만 쓴다 — 특히 몸통 상한(413 → server → failed)에 걸리는 기록이
 * flush 줄의 맨 앞을 영원히 막지 않게 한다(checkInputLog의 개수 상한이 몸통 상한 안에 맞춰져 있다).
 */
function passesLocalCheck(inputs: string): boolean {
  try {
    const bytes = fromBase64(inputs);
    const log = decodeInputs(bytes);
    return bytes.length === inputsByteLength(log) && checkInputLog(log) === undefined;
  } catch {
    return false;
  }
}

/** 판 하나의 끝난 상태를 받는 쪽: 판 열쇠(uploadKey) · 상태 · 그 판(트랙·노면·차·랩 — 랭킹 화면이 보고 있는 코스인지 본다). */
export type RankListener = (key: string, state: RankState, run: RunRef) => void;

/**
 * 기록 도전 기록을 온라인 기록판에 올린다(설계 2-2). 결승 직후에는 afterFinish가 그 판을, 로그인 직후·시작할 때는 flush가 못 올린 기록을 차례로.
 * 올릴 판은 지금 계정의 사본에서 고르고, 올림 상태는 그 판의 사본에 적는다 — 사본마다 따로라 다른 계정의 판을 그 계정으로 올리지 않는다
 * (올림·거절은 다시 올리지 않고, 그 밖의 실패는 올릴 차례로 남아 다음 flush가 다시 올린다).
 * 올린 판(이 기기 검사에서 걸린 판 포함)의 끝난 상태는 늘 onRank로도 알린다(보내지 않고 끝난 afterFinish의 failed는 그 답으로만). 같은 판은 동시에 두 번 보내지 않는다(한도를 쓰고, 두 번째 답은 이전 순위 = 순위라 오른 폭 연출을 잃는다).
 * 예외를 밖으로 내지 않는다(done·flush는 늘 이룬다 — 예상 못 한 예외는 console.error로 남기고 failed).
 */
export class Uploader {
  private readonly api: Pick<Api, 'submit'>;
  /** 지금 계정의 사본(없으면 undefined — 올릴 것이 없다). */
  private readonly store: () => UploadStore | undefined;
  private readonly account: UploadAccount;
  private readonly listeners = new Set<RankListener>();
  /** 날아가는 판: 판 열쇠 → 그 조작 기록과 답. 같은 판을 또 올리려 하면 이 답을 같이 쓴다. */
  private readonly inflight = new Map<string, { inputs: string; done: Promise<RankState> }>();
  /** 도는 flush. */
  private running: Promise<void> | undefined;
  /** 도는 동안 flush가 또 불렸다 — 멈춘 뒤 한 번 더 돈다. */
  private again = false;
  /** 다음 차례에 먼저 고를 판의 열쇠(결과 판의 판). */
  private first: string | undefined;
  /** onRank 구독자를 부르는 중 — 그 안에서 온 flush는 again을 세우지 않는다(늘 실패하는 판에서 알림 → flush → 다시 돌기가 끝없이 돌지 않게). */
  private notifying = false;

  constructor(api: Pick<Api, 'submit'>, store: () => UploadStore | undefined, account: UploadAccount) {
    this.api = api;
    this.store = store;
    this.account = account;
  }

  /**
   * 결승 직후(copy.submit 바로 뒤 — copy = 판 묶음이 시작할 때 쥔 사본): 그 판이 그 사본의 올릴 차례(copy.pending — 지금 물리 버전으로 그 차의 내 최고이고
   * 조작 기록이 있는 판, 자동 주행 판 제외)에 있으면 올린다. 아니면 undefined(순위 줄 없음). 결과 판의 「신기록·이 차로는 가장 빠른 기록」(SubmitResult)으로
   * 정하지 않는다 — 그것은 옛 물리 기록과도 견주므로, 물리를 고친 뒤 옛 기록보다 느린 새 물리의 첫 판을 빼 버린다(설계 1절 「새 순위표로 시작」).
   * 그 사본이 지금 계정 사본이 아니거나 로그인 전이면(달리는 사이 로그아웃 · 다른 계정) 요청 없이 failed — 그 사본에 올릴 차례로 남아
   * 그 계정으로 다시 로그인하면 올린다. 순위로 끝나면 남은 못 올린 기록도 이어 올린다(flush).
   */
  afterFinish(entry: GhostEntry | undefined, copy: UploadStore): { state: RankState; done: Promise<RankState> } | undefined {
    if (!entry || !copy.pending(SIM_VERSION).some((p) => uploadKey(p) === uploadKey(entry) && p.inputs === entry.inputs)) return undefined;
    if (copy !== this.store() || this.account.nickname === undefined) return { state: { kind: 'failed' }, done: Promise.resolve({ kind: 'failed' }) };
    const done = this.upload(entry, copy).then((state) => {
      if (state.kind === 'rank') void this.flush();
      return state;
    });
    return { state: { kind: 'pending' }, done };
  }

  /**
   * 지금 사본의 못 올린 기록(store.pending — 지금 물리 버전)을 한 번에 하나씩 올린다. 로그인 전·사본이 없으면 아무것도 안 한다.
   * 순위·거절이면 다음으로, 그 밖(failed — 한도·로그인 풀림 포함 · version)이면 멈춘다. 매번 저장소를 다시 읽어(다른 탭이 그사이 올렸거나
   * 더 빠른 판이 들어왔을 수 있다) 이번에 아직 해 보지 않은 판을 고른다 — first(결과 판의 판)가 올릴 차례에 있으면 그 판을, 아니면 칸·차 순으로 첫 판.
   * 도중에 로그아웃하면 멈추고, 다른 계정으로 바뀌면 그 계정의 사본으로 이어 간다(날아가던 판의 답은 그 판의 사본에 적는다).
   * 이미 도는 중이면 같은 Promise — 그 대신 멈춘 뒤 한 번 더 돈다(그때 받은 first는 다음 차례부터 먼저). onRank 구독자 안에서 부르면
   * 다시 돌지 않는다(first만 반영). 던지지 않는다.
   * 알려진 한계: 어떤 판이 늘 server로 실패하면(서버 버그) 칸·차 순으로 그 뒤의 밀린 판은 그 판에서 멈춘다 — 새 결승은 afterFinish·first로 따로 간다.
   */
  flush(first?: RunRef): Promise<void> {
    if (this.account.nickname === undefined) return Promise.resolve();
    if (first) this.first = uploadKey(first);
    if (this.running) {
      if (!this.notifying) this.again = true;
      return this.running;
    }
    const done = this.drainAll().finally(() => {
      if (this.running === done) this.running = undefined;
    });
    this.running = done;
    return done;
  }

  /**
   * 판 하나의 끝난 상태를 받는다(판 열쇠는 uploadKey, 그 판도 함께). 돌려준 함수를 부르면 구독을 끊는다. 받는 쪽이 던져도 다른 쪽·올리기는 이어 간다.
   * 구독자 안에서 flush를 불러도 도는 flush가 다시 돌지는 않는다(first만 반영).
   */
  onRank(fn: RankListener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** 한 바퀴 돌고, 도는 동안 또 불렸으면 한 번 더(다시 도는 동안 또 불리면 또 한 번만). */
  private async drainAll(): Promise<void> {
    do {
      this.again = false;
      await this.drain();
    } while (this.again && this.account.nickname !== undefined);
    this.first = undefined;
  }

  private async drain(): Promise<void> {
    const tried = new Set<string>();
    try {
      for (;;) {
        const store = this.store();
        if (this.account.nickname === undefined || !store) return;
        const fresh = store.pending(SIM_VERSION).filter((p) => !tried.has(uploadKey(p)));
        const next = fresh.find((p) => uploadKey(p) === this.first) ?? fresh[0];
        if (!next) return;
        const key = uploadKey(next);
        if (key === this.first) this.first = undefined;
        tried.add(key);
        const state = await this.upload(next, store);
        if (state.kind !== 'rank' && state.kind !== 'rejected') return;
      }
    } catch (e) {
      console.error('못 올린 기록을 올리다 예상 못 한 오류가 나 멈춘다', e);
    }
  }

  /** 판 하나(store = 그 판의 사본)를 올리고 끝난 상태를 알린다. 같은 판(열쇠·조작 기록)이 날아가는 중이면 그 답을 같이 쓴다. */
  private upload(run: UploadRun, store: UploadStore): Promise<RankState> {
    const key = uploadKey(run);
    const flying = this.inflight.get(key);
    if (flying?.inputs === run.inputs) return flying.done;
    const done: Promise<RankState> = this.attempt(run, store)
      .catch((e: unknown): RankState => {
        console.error('기록을 올리다 예상 못 한 오류가 났다(다음에 다시)', e);
        return { kind: 'failed' };
      })
      .then((state) => {
        if (this.inflight.get(key)?.done === done) this.inflight.delete(key);
        this.notify(key, state, { trackId: run.trackId, surface: run.surface, carId: run.carId, lapMs: run.lapMs });
        return state;
      });
    this.inflight.set(key, { inputs: run.inputs, done });
    return done;
  }

  /** 이 기기 검사 → 보내기. 답에 따라 그 판의 사본에 올림·거절을 적는다. */
  private async attempt(run: UploadRun, store: UploadStore): Promise<RankState> {
    if (!passesLocalCheck(run.inputs)) {
      store.markUpload(run, 'rejected');
      return { kind: 'rejected' };
    }
    return this.send(run, store, false);
  }

  /**
   * 보낸다 — 지금 계정 번호를 싣고(부르는 쪽 afterFinish·drain·아래 다시 보내기가 그 판의 사본이 지금 계정 사본임을 막 보았다 — 그래서 그 사본의 번호다).
   * 서버는 쿠키의 계정과 다르면 account로 받지 않는다(다른 탭이 방금 다른 계정으로 로그인 — failed: 그 판의 사본에 올릴 차례로 남고,
   * 계정 바로잡기는 다음 「내 기록」 받기가 한다).
   * auth면 보낼 때와 로그인 상태가 같을 때만 계정을 지운다(로그인 풀림 — failed: 그 판의 사본에 올릴 차례로 남아 다시 로그인하면 올린다).
   * 그사이 바뀌었으면 옛 열쇠의 답이니 — 로그아웃했으면 failed, 같은 계정(그 판의 사본이 아직 지금 사본)으로 다시 로그인했으면 지금 열쇠로
   * 한 번만 더 보낸다(그래도 또 바뀌면 failed — 다음에 다시). 다른 계정이면 그 계정으로 보내지 않고 failed(그 판의 사본에 올릴 차례로 남는다).
   */
  private async send(run: UploadRun, store: UploadStore, retried: boolean): Promise<RankState> {
    const account = this.account.id;
    if (account === undefined) return { kind: 'failed' };
    const stamp = this.account.stamp();
    const r = await this.api.submit(submissionOf(run), account);
    if (r.ok) {
      store.markUpload(run, 'done');
      const { rank, prevRank, total, lapMs } = r.value;
      if (lapMs !== run.lapMs) {
        // 결정론 버그 신호(설계 4절) — 조작 기록은 크고 다시 만들 수 있으니 남기지 않는다
        const at = { trackId: run.trackId, surface: run.surface, carId: run.carId, clientLapMs: run.lapMs, serverLapMs: lapMs };
        console.warn('서버가 다시 달린 랩이 이 기기의 랩과 다르다(서버 값을 쓴다)', at);
      }
      return prevRank === undefined ? { kind: 'rank', rank, total, lapMs } : { kind: 'rank', rank, prevRank, total, lapMs };
    }
    switch (r.error) {
      case 'rejected':
        // 결정론이라 같은 조작은 다시 달려도 같은 결과 — 다시 올리지 않는다
        store.markUpload(run, 'rejected');
        return { kind: 'rejected' };
      case 'version':
        // 남긴다: 새로 고치면 SIM_VERSION이 달라 어차피 pending에서 빠진다
        return { kind: 'version' };
      case 'auth':
        if (this.account.clearIf(stamp) || this.account.nickname === undefined || retried || this.store() !== store) return { kind: 'failed' };
        return this.send(run, store, true);
      default:
        // offline · server · limited(Retry-After는 기다리지 않는다 — 다음 flush에서) · account(다른 탭의 로그인) · 그 밖: 올릴 차례로 남긴다
        return { kind: 'failed' };
    }
  }

  private notify(key: string, state: RankState, run: RunRef): void {
    const was = this.notifying;
    this.notifying = true;
    try {
      for (const fn of this.listeners) {
        try {
          fn(key, state, run);
        } catch (e) {
          console.error('순위 알림을 받는 쪽이 던졌다', e);
        }
      }
    } finally {
      this.notifying = was;
    }
  }
}
