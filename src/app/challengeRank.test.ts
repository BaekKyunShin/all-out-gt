import { afterEach, describe, expect, it, vi } from 'vitest';
import { CARS } from '../data/cars';
import { PROVING_GROUND } from '../data/tracks/proving';
import { AccountState } from '../online/account';
import type { Api } from '../online/api';
import type { RankState } from '../online/types';
import { Uploader, uploadKey } from '../online/uploader';
import type { GhostEntry, GhostStore, SubmitResult } from '../save/ghostStore';
import { testGhosts } from '../save/ghostTestKit';
import type { StorageLike } from '../save/store';
import { keyboardDriver } from '../sim/ai/keyboardDriver';
import { buildTrack } from '../sim/track/track';
import { calibrate } from '../sim/vehicle/calibrate';
import { emptyInput } from '../sim/vehicle/types';
import { Vehicle } from '../sim/vehicle/vehicle';
import { SIM_VERSION } from '../sim/version';
import type { OutcomeView } from './challengeOutcome';
import { ChallengeRank, type ChallengeUpload } from './challengeRank';
import { ChallengeSession, type ChallengeFinish, type ChallengeSetup } from './challengeSession';

/**
 * 결과 판 순위 상태 흐름(온라인 기록판 — 설계 2-2): 결승한 판을 올리기 시작하고, 첫 상태로 결과 판을 띄운 뒤
 * 같은 판의 끝난 상태(Uploader.onRank)가 오면 결과 판 상태만 바꾼다. Game 대신 접착부(ChallengeRank)를 가짜 결과 판·가짜 Uploader로 본다.
 */

class MemStorage implements StorageLike {
  map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

/** 결과 판(Hud 자리): 띄운 결과 판과 바뀐 순위 상태를 차례로 남긴다. */
function fakeBoard() {
  const log: { show?: OutcomeView; rank?: RankState }[] = [];
  return {
    log,
    showChallengeResult: (view: OutcomeView) => void log.push({ show: view }),
    setChallengeRank: (state: RankState) => void log.push({ rank: state }),
    /** 결과 판이 지나 온 순위 상태 종류(띄울 때의 첫 상태 → 바뀐 상태들, 순위 줄 없는 판은 '-'). */
    kinds: () => log.map((e) => (e.show ? (e.show.online?.kind ?? '-') : e.rank!.kind)),
  };
}

/** 손으로 쏘는 가짜 Uploader: afterFinish는 정한 첫 상태를 돌려주고, emit이 onRank 알림을 낸다. */
function fakeUploader(first: RankState | undefined) {
  const listeners = new Set<(key: string, state: RankState) => void>();
  const up = {
    afterFinish: vi.fn((entry: GhostEntry | undefined) =>
      entry && first ? { state: first, done: Promise.resolve(first) } : undefined,
    ),
    onRank: vi.fn((fn: (key: string, state: RankState) => void) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    }),
    emit: (key: string, state: RankState) => {
      for (const fn of listeners) fn(key, state);
    },
    get listening(): number {
      return listeners.size;
    },
  };
  return up;
}

const ENTRY: GhostEntry = {
  format: 1,
  sim: SIM_VERSION,
  trackId: 'coast',
  surface: 'dry',
  carId: 'mazda-rx7',
  paint: 0xff0000,
  timeOfDay: 'day',
  weather: 'clear',
  assists: 0,
  lapMs: 92410.25,
  date: '2026-12-12T00:00:00.000Z',
  motion: '',
  inputs: 'AAAA',
  marks: '',
};
const VIEW: OutcomeView = { kind: 'first', title: '첫 기록', rows: [{ k: '이번', v: '1:32.410' }] };
const RESULT: SubmitResult = { newBest: true, carBest: true, prevBestMs: undefined, prevCarBestMs: undefined };
const finishOf =
  (entry: GhostEntry | undefined = ENTRY, view: OutcomeView = VIEW): (() => ChallengeFinish) =>
  () => ({ result: RESULT, view, entry, saved: true });

const RANK: RankState = { kind: 'rank', rank: 12, prevRank: 30, total: 240, lapMs: 92410.25 };
/** 결과 판의 판(flush(first)에 넘길 칸만). */
const RUN = { trackId: ENTRY.trackId, surface: ENTRY.surface, carId: ENTRY.carId, lapMs: ENTRY.lapMs };
const KEY = uploadKey(ENTRY);
const OTHER = uploadKey({ ...ENTRY, lapMs: 95000 });

/** 판 묶음이 쥔 사본(가짜 Uploader에는 넘겨 줄 뿐). */
const COPY = testGhosts(new MemStorage());

/** 결승 → 결과 판을 띄운다(Game.finishChallenge의 미룬 작업과 같은 차례). */
function finishAndShow(rank: ChallengeRank, finish = finishOf()): void {
  rank.show(rank.finish(finish, ENTRY.lapMs, COPY));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('결과 판 순위 상태 흐름', () => {
  it('올리는 판은 「확인 중」(pending)으로 띄우고, 같은 판의 순위가 오면 결과 판을 다시 그리지 않고 상태만 바꾼다', () => {
    const board = fakeBoard();
    const up = fakeUploader({ kind: 'pending' });
    const rank = new ChallengeRank(board);
    rank.connect(up);
    finishAndShow(rank);
    expect(up.afterFinish).toHaveBeenCalledTimes(1);
    expect(up.afterFinish).toHaveBeenCalledWith(ENTRY, COPY);
    // 결과 판의 다른 칸은 결과 내기 그대로
    expect(board.log[0]!.show).toEqual({ ...VIEW, online: { kind: 'pending' } });
    up.emit(KEY, RANK);
    expect(board.kinds()).toEqual(['pending', 'rank']);
    expect(board.log[1]!.rank).toEqual(RANK);
  });

  it('다른 판의 알림(flush가 올린 밀린 기록)은 결과 판에 붙지 않는다', () => {
    const board = fakeBoard();
    const up = fakeUploader({ kind: 'pending' });
    const rank = new ChallengeRank(board);
    rank.connect(up);
    finishAndShow(rank);
    up.emit(OTHER, RANK);
    expect(board.kinds()).toEqual(['pending']);
  });

  it('결과 판이 사라진 뒤(다시 시작·메뉴로) 늦게 온 답은 버린다 — 다음 판의 결과 판에도 붙지 않는다', () => {
    const board = fakeBoard();
    const up = fakeUploader({ kind: 'pending' });
    const rank = new ChallengeRank(board);
    rank.connect(up);
    finishAndShow(rank);
    rank.close();
    up.emit(KEY, RANK);
    expect(board.kinds()).toEqual(['pending']);
    // 다음 판(올리지 않는 판 — 최고가 아님)의 결과 판에도 옛 판의 답이 붙지 않는다
    const slower = fakeUploader(undefined);
    rank.connect(slower);
    finishAndShow(rank, finishOf(ENTRY, { kind: 'slower', rows: [] }));
    slower.emit(KEY, RANK);
    expect(board.kinds()).toEqual(['pending', '-']);
  });

  it('새 결과 판을 띄우면 앞 판의 늦은 답은 버리고 새 판의 답만 받는다', () => {
    const board = fakeBoard();
    const up = fakeUploader({ kind: 'pending' });
    const rank = new ChallengeRank(board);
    rank.connect(up);
    finishAndShow(rank);
    const next = { ...ENTRY, lapMs: 91000 };
    rank.show(rank.finish(finishOf(next), next.lapMs, COPY));
    up.emit(KEY, RANK);
    up.emit(uploadKey(next), { kind: 'failed' });
    expect(board.kinds()).toEqual(['pending', 'pending', 'failed']);
  });

  it('로그인 전에 결승한 판은 login으로 띄우고, 로그인 뒤 flush가 그 판을 올려 알린 순위로 바뀐다', () => {
    const board = fakeBoard();
    const up = fakeUploader({ kind: 'login' });
    const rank = new ChallengeRank(board);
    rank.connect(up);
    finishAndShow(rank);
    up.emit(KEY, RANK);
    expect(board.kinds()).toEqual(['login', 'rank']);
  });

  it('올리지 않는 판(afterFinish가 undefined — 최고가 아님·자동 주행·다른 물리 버전)은 순위 상태가 없고 알림도 받지 않는다', () => {
    const board = fakeBoard();
    const up = fakeUploader(undefined);
    const rank = new ChallengeRank(board);
    rank.connect(up);
    finishAndShow(rank);
    expect(board.log[0]!.show).toEqual(VIEW);
    expect('online' in board.log[0]!.show!).toBe(false);
    up.emit(KEY, RANK);
    expect(board.kinds()).toEqual(['-']);
  });

  it('결과 내기가 던지면 저장하지 못했다는 판(unsaved)을 띄우고 올리지 않는다', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const board = fakeBoard();
    const up = fakeUploader({ kind: 'pending' });
    const rank = new ChallengeRank(board);
    rank.connect(up);
    finishAndShow(rank, () => {
      throw new Error('부서진 기록');
    });
    expect(up.afterFinish).not.toHaveBeenCalled();
    expect(board.log[0]!.show).toEqual({ kind: 'unsaved', rows: [{ k: '이번', v: '1:32.410' }], note: '기록을 저장하지 못했습니다' });
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('올리기 시작이 던져도 결과 판은 순위 줄 없이 뜬다(결승 뒤 갇히지 않게)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const board = fakeBoard();
    const up = fakeUploader({ kind: 'pending' });
    up.afterFinish.mockImplementation(() => {
      throw new Error('올리기 버그');
    });
    const rank = new ChallengeRank(board);
    rank.connect(up);
    finishAndShow(rank);
    expect(board.log[0]!.show).toEqual(VIEW);
    up.emit(KEY, RANK);
    expect(board.kinds()).toEqual(['-']);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('Uploader가 없으면 온라인 없이 지금과 같다', () => {
    const board = fakeBoard();
    const rank = new ChallengeRank(board);
    finishAndShow(rank);
    expect(board.log).toEqual([{ show: VIEW }]);
  });

  it('알림은 한 번만 구독한다: 같은 것을 다시 이어도 그대로, 다른 것을 이으면 앞 구독을 끊고, undefined면 끊기만', () => {
    const rank = new ChallengeRank(fakeBoard());
    const a = fakeUploader(undefined);
    const b = fakeUploader(undefined);
    rank.connect(a);
    rank.connect(a);
    expect(a.onRank).toHaveBeenCalledTimes(1);
    expect(a.listening).toBe(1);
    rank.connect(b);
    expect(a.listening).toBe(0);
    expect(b.listening).toBe(1);
    rank.connect(undefined);
    expect(b.listening).toBe(0);
  });
});

describe('결과 판의 판 꺼내기(waiting)·로그인 직후(loggedIn) — 5단계 계정 화면이 쓴다', () => {
  /** 첫 상태 first로 결과 판을 띄운 접착부. */
  function shown(first: RankState | undefined) {
    const board = fakeBoard();
    const up = fakeUploader(first);
    const rank = new ChallengeRank(board);
    rank.connect(up);
    const finished = rank.finish(finishOf(), ENTRY.lapMs, COPY);
    rank.show(finished);
    return { board, up, rank, finished };
  }

  it('올리는 판의 결과 판은 그 판(트랙·노면·차·랩 — flush(first)에 넘길 칸만)을 들고, 열쇠는 그 판의 열쇠', () => {
    const { finished } = shown({ kind: 'pending' });
    expect(finished.run).toEqual(RUN);
    expect(finished.key).toBe(uploadKey(RUN));
    expect(shown(undefined).finished.run).toBeUndefined();
  });

  it('아직 올라가지 않은 판(login·failed·pending)이면 그 판을 꺼낸다', () => {
    for (const kind of ['login', 'pending'] as const) expect(shown({ kind }).rank.waiting(), kind).toEqual(RUN);
    const { up, rank } = shown({ kind: 'pending' });
    up.emit(KEY, { kind: 'failed' });
    expect(rank.waiting()).toEqual(RUN);
  });

  it('올라갔거나(rank) 다시 올려도 안 되는 판(rejected·version)이면 undefined', () => {
    for (const state of [RANK, { kind: 'rejected' }, { kind: 'version' }] as const) {
      const { up, rank } = shown({ kind: 'pending' });
      up.emit(KEY, state);
      expect(rank.waiting(), state.kind).toBeUndefined();
    }
  });

  it('올리지 않는 판·결과 판이 사라진 뒤·결과 판을 띄운 적이 없으면 undefined', () => {
    expect(new ChallengeRank(fakeBoard()).waiting()).toBeUndefined();
    expect(shown(undefined).rank.waiting()).toBeUndefined();
    const { rank } = shown({ kind: 'login' });
    rank.close();
    expect(rank.waiting()).toBeUndefined();
  });

  it('loggedIn: login이던 결과 판을 pending으로 바꿔 보이고(서버 답까지 「로그인하면…」이 남지 않게) 판은 그대로 꺼낼 수 있다', () => {
    const { board, up, rank } = shown({ kind: 'login' });
    rank.loggedIn();
    expect(board.kinds()).toEqual(['login', 'pending']);
    expect(rank.waiting()).toEqual(RUN);
    up.emit(KEY, RANK);
    expect(board.kinds()).toEqual(['login', 'pending', 'rank']);
    expect(rank.waiting()).toBeUndefined();
  });

  it('loggedIn: login이 아닌 결과 판·순위 줄 없는 판·사라진 결과 판은 그대로', () => {
    for (const kind of ['pending', 'failed'] as const) {
      const { board, up, rank } = shown({ kind: 'pending' });
      if (kind === 'failed') up.emit(KEY, { kind });
      const before = board.kinds();
      rank.loggedIn();
      expect(board.kinds(), kind).toEqual(before);
    }
    const none = shown(undefined);
    none.rank.loggedIn();
    expect(none.board.kinds()).toEqual(['-']);
    const gone = shown({ kind: 'login' });
    gone.rank.close();
    gone.rank.loggedIn();
    expect(gone.board.kinds()).toEqual(['login']);
  });
});

describe('결과 화면이 듣는 결과 판(result · onChange) — L 키(로그인 · 랭킹)', () => {
  function connected(first: RankState | undefined) {
    const up = fakeUploader(first);
    const rank = new ChallengeRank(fakeBoard());
    rank.connect(up);
    let changes = 0;
    const off = rank.onChange(() => changes++);
    return {
      up,
      rank,
      off,
      get changes() {
        return changes;
      },
    };
  }

  it('결과 판이 없으면 undefined, 띄우면 결과 종류와 지금 순위 상태, 사라지면 다시 undefined', () => {
    const f = connected({ kind: 'login' });
    expect(f.rank.result()).toBeUndefined();
    finishAndShow(f.rank);
    expect(f.rank.result()).toEqual({ outcome: 'first', state: { kind: 'login' } });
    f.rank.loggedIn();
    expect(f.rank.result()).toEqual({ outcome: 'first', state: { kind: 'pending' } });
    f.up.emit(KEY, RANK);
    expect(f.rank.result()).toEqual({ outcome: 'first', state: RANK });
    f.rank.close();
    expect(f.rank.result()).toBeUndefined();
  });

  it('올리지 않는 판도 결과 종류는 안다(로그인했으면 그 판에도 「L 랭킹」) — 순위 상태만 없다', () => {
    const f = connected(undefined);
    finishAndShow(f.rank, finishOf(ENTRY, { kind: 'slower', rows: [] }));
    expect(f.rank.result()).toEqual({ outcome: 'slower' });
  });

  it('띄울 때·순위 상태가 바뀔 때·사라질 때 알린다 — 다른 판의 답·바뀌지 않는 loggedIn·이미 사라진 뒤의 close는 알리지 않는다', () => {
    const f = connected({ kind: 'login' });
    f.rank.close();
    expect(f.changes).toBe(0);
    finishAndShow(f.rank);
    expect(f.changes).toBe(1);
    f.up.emit(OTHER, RANK);
    expect(f.changes).toBe(1);
    f.rank.loggedIn();
    expect(f.changes).toBe(2);
    f.rank.loggedIn();
    expect(f.changes).toBe(2);
    f.up.emit(KEY, RANK);
    expect(f.changes).toBe(3);
    f.rank.close();
    expect(f.changes).toBe(4);
    f.rank.close();
    expect(f.changes).toBe(4);
    f.off();
    finishAndShow(f.rank);
    expect(f.changes).toBe(4);
  });

  it('듣는 쪽이 던져도 결과 판은 뜬다(결승 뒤 갇히지 않게) — 오류는 남긴다', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const board = fakeBoard();
    const rank = new ChallengeRank(board);
    rank.connect(fakeUploader({ kind: 'pending' }));
    rank.onChange(() => {
      throw new Error('듣는 쪽 버그');
    });
    let after = 0;
    rank.onChange(() => after++);
    finishAndShow(rank);
    expect(board.kinds()).toEqual(['pending']);
    expect(after).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe('진짜 기록 도전 판 + 진짜 Uploader(가짜 서버)', () => {
  const track = buildTrack(PROVING_GROUND.layout);
  const CAR = CARS.find((c) => c.id === 'porsche-911-gt3-rs')!;
  const SETUP: ChallengeSetup = { carId: CAR.id, paint: 0x2366c4, trackId: 'proving', timeOfDay: 'day', weather: 'clear', assists: 0 };

  /** 계정(기본 로그인함) + 답을 손으로 주는 서버로 진짜 Uploader를 짓는다. */
  function online(store: GhostStore, loggedIn = true) {
    const answers: ((v: Awaited<ReturnType<Api['submit']>>) => void)[] = [];
    const submit = vi.fn<Api['submit']>(() => new Promise((answer) => answers.push(answer)));
    const account = new AccountState(new MemStorage());
    if (loggedIn) account.set({ id: 1, nickname: '달리는사람' });
    const uploader = new Uploader({ submit }, () => store, account);
    const narrow: ChallengeUpload = uploader;
    return { uploader: narrow, flush: uploader, account, submit, answers };
  }

  /** 키보드처럼 몰아 결승선까지 달린 판(keepInputs 거짓 = 자동 주행 판: 조작 기록 ''). */
  function finishedRun(store: GhostStore, keepInputs: boolean): ChallengeSession {
    const s = new ChallengeSession(store, SETUP, track, new Vehicle(calibrate(CAR)), { keepInputs });
    const drive = keyboardDriver(track, s.run.vehicle);
    const input = emptyInput();
    for (let t = 0; t < 120 * 150 && !s.run.finished; t++) {
      drive(t, input);
      s.tick(input);
    }
    expect(s.run.finished).toBe(true);
    return s;
  }

  it('자동 주행 판(조작 기록 없음)은 올리지 않는다: 순위 줄 없음, 서버에 보내지 않음', () => {
    const store = testGhosts(new MemStorage());
    const { uploader, submit } = online(store);
    const board = fakeBoard();
    const rank = new ChallengeRank(board);
    rank.connect(uploader);
    const s = finishedRun(store, false);
    rank.show(rank.finish(() => s.finish(), s.run.lapMs!, store));
    expect(board.log[0]!.show!.kind).toBe('first');
    expect(board.kinds()).toEqual(['-']);
    expect(submit).not.toHaveBeenCalled();
  });

  it('사람이 몬 첫 기록은 올린다: pending으로 띄우고 서버 답(순위)이 오면 rank로 바뀐다', async () => {
    const store = testGhosts(new MemStorage());
    const { uploader, submit, answers } = online(store);
    const board = fakeBoard();
    const rank = new ChallengeRank(board);
    rank.connect(uploader);
    const s = finishedRun(store, true);
    const lapMs = s.run.lapMs!;
    rank.show(rank.finish(() => s.finish(), lapMs, store));
    expect(board.kinds()).toEqual(['pending']);
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]![0]).toMatchObject({ trackId: 'proving', surface: 'dry', carId: CAR.id, clientLapMs: lapMs });
    answers[0]!({ ok: true, value: { lapMs, improved: true, rank: 3, total: 40 } });
    await vi.waitFor(() => expect(board.kinds()).toEqual(['pending', 'rank']));
    expect(board.log[1]!.rank).toEqual({ kind: 'rank', rank: 3, total: 40, lapMs });
  });

  it('로그인 전 결승 → login, 로그인 직후 loggedIn + flush(결과 판의 판) → pending → 서버 답(순위)으로 rank', async () => {
    const store = testGhosts(new MemStorage());
    const { uploader, flush, account, submit, answers } = online(store, false);
    const board = fakeBoard();
    const rank = new ChallengeRank(board);
    rank.connect(uploader);
    const s = finishedRun(store, true);
    const lapMs = s.run.lapMs!;
    rank.show(rank.finish(() => s.finish(), lapMs, store));
    expect(board.kinds()).toEqual(['login']);
    expect(submit).not.toHaveBeenCalled();
    // 계정 화면(5단계)이 할 차례: 로그인 → 결과 판 「확인 중」 → 결과 판의 판을 먼저 올린다
    account.set({ id: 1, nickname: '달리는사람' });
    rank.loggedIn();
    void flush.flush(rank.waiting());
    expect(board.kinds()).toEqual(['login', 'pending']);
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]![0]).toMatchObject({ trackId: 'proving', carId: CAR.id, clientLapMs: lapMs });
    answers[0]!({ ok: true, value: { lapMs, improved: true, rank: 7, total: 41 } });
    await vi.waitFor(() => expect(board.kinds()).toEqual(['login', 'pending', 'rank']));
    expect(rank.waiting()).toBeUndefined();
  });
});
