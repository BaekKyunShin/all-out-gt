import { afterEach, describe, expect, it, vi } from 'vitest';
import { CARS } from '../data/cars';
import type { Surface } from '../data/challenge';
import { trackById } from '../data/tracks';
import { PROVING_GROUND } from '../data/tracks/proving';
import type { ApiResult } from '../online/api';
import type { CourseBest, CourseBestAnswer, MyChallengeRow } from '../online/types';
import { needsInputs, needsRebuild, type GhostEntry, type GhostStore } from '../save/ghostStore';
import { bareFixtureEntry, testGhosts } from '../save/ghostTestKit';
import fixture from '../sim/race/lapFixture.json';
import { buildTrack } from '../sim/track/track';
import { calibrate } from '../sim/vehicle/calibrate';
import { Vehicle } from '../sim/vehicle/vehicle';
import { ChallengeSession } from './challengeSession';
import { GhostRebuild } from './ghostRebuild';
import { MENU_BUDGET_MS, RebuildQueue, START_BUDGET_MS, type FetchCourseBest } from './rebuildQueue';

const coast = buildTrack(trackById('coast')!.layout);
const proving = buildTrack(PROVING_GROUND.layout);

/** 서버 「내 기록」 줄(랩만 — 사본에 넣으면 조작 기록을 받아야 되살릴 칸 최고가 된다). */
const rowOf = (e: GhostEntry): MyChallengeRow => ({
  sim: e.sim,
  trackId: e.trackId,
  surface: e.surface,
  carId: e.carId,
  assists: e.assists,
  lapMs: e.lapMs,
  date: e.date,
});
/** 그 기록의 코스 최고(조작 기록까지 — 사본에 넣으면 되살릴 칸 최고가 된다). */
const courseOf = (e: GhostEntry): CourseBest => ({ ...rowOf(e), inputs: e.inputs });

/** 그 기록들의 코스 최고를 받은 메모리 사본(조작 기록이 있는 움직임 없는 칸 최고). */
function copyWith(...entries: GhostEntry[]): GhostStore {
  const store = testGhosts(null);
  for (const e of entries) expect(store.applyCourseBest(courseOf(e))).toBe(true);
  return store;
}

/** 그 기록들을 「내 기록」으로만 받은 메모리 사본(칸 최고는 조작 기록을 받아야 한다). */
function rowsOnly(...entries: GhostEntry[]): GhostStore {
  const store = testGhosts(null);
  expect(store.applyServer(entries.map(rowOf))).toBe(true);
  return store;
}

/** 부를 때마다 1ms 흐르는 가짜 시계. */
function tickingClock(): () => number {
  let ms = 0;
  return () => ++ms;
}

/** 해안 코스에 둔 대기열(가짜 시계). fetch = 코스 최고 받기(없으면 받을 수 없다). */
function coastQueue(fetch: FetchCourseBest = () => undefined): RebuildQueue {
  const q = new RebuildQueue(fetch, tickingClock());
  q.setTrack('coast', coast);
  return q;
}

/** 손으로 답하는 코스 최고 받기: 부른 사본·코스를 남기고, answer로 마지막 요청에 답한다. */
function manualFetch() {
  const calls: { store: GhostStore; course: { trackId: string; surface: Surface } }[] = [];
  let reply: ((r: ApiResult<CourseBestAnswer>) => void) | undefined;
  let fail: ((e: unknown) => void) | undefined;
  const fetch = vi.fn<FetchCourseBest>((store, course) => {
    calls.push({ store, course });
    return new Promise<ApiResult<CourseBestAnswer>>((resolve, reject) => {
      reply = resolve;
      fail = reject;
    });
  });
  /** 마지막 요청에 답하고 그 답의 뒤처리(then)까지 돈다. */
  const answer = async (r: ApiResult<CourseBestAnswer>): Promise<void> => {
    reply!(r);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const reject = async (e: unknown): Promise<void> => {
    fail!(e);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { fetch, calls, answer, reject };
}

const bareAt = (store: GhostStore, surface: Surface = 'dry'): boolean => needsRebuild(store.slot('coast', surface)!.best!);

/** 깨진 조작 기록(첫 advance에서 끝난다 — 고르는 순서만 볼 때). */
const broken = (over: Partial<GhostEntry>): GhostEntry => bareFixtureEntry({ inputs: 'SRV', ...over });

afterEach(() => vi.restoreAllMocks());

describe('RebuildQueue — 반투명한 차는 필요할 때만 되살린다', () => {
  it('지금 트랙의 칸만 고른다 — 먼저 할 노면부터, 나머지는 노면 순', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = copyWith(
      broken({ surface: 'dry' }),
      broken({ surface: 'wet' }),
      broken({ surface: 'snow' }),
      broken({ trackId: 'city', surface: 'wet' }),
    );
    const q = coastQueue();
    for (let k = 0; k < 6; k++) q.menuFrame(true, store, 'wet');
    const tried = warn.mock.calls.map((c) => c[1] as { trackId: string; surface: Surface });
    expect(tried.map((t) => `${t.trackId}:${t.surface}`)).toEqual(['coast:wet', 'coast:dry', 'coast:snow']);
  });

  it('메뉴가 바쁜 프레임(화면 전환·조건 미리보기)에는 돌지 않는다', () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const store = copyWith(bareFixtureEntry());
    const q = coastQueue();
    for (let k = 0; k < 20; k++) q.menuFrame(false, store, 'dry');
    expect(advance).not.toHaveBeenCalled();
    expect(bareAt(store)).toBe(true);
  });

  it('쉬는 프레임마다 advance 한 번(예산 3.5ms) — 끝나면 그 사본에 움직임을 채우고 더 돌지 않는다', () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const store = copyWith(bareFixtureEntry());
    const q = coastQueue();
    let frames = 0;
    while (bareAt(store) && frames < 1000) {
      q.menuFrame(true, store, 'dry');
      frames++;
      expect(advance).toHaveBeenCalledTimes(frames);
    }
    expect(advance.mock.calls.every(([budget]) => budget === MENU_BUDGET_MS)).toBe(true);
    // 판 짓기 한 번 + 조각 셋(가짜 시계로 조각 하나 1ms)씩 + 마무리 한 번
    expect(frames).toBeGreaterThan(10);
    const best = store.slot('coast', 'dry')!.best!;
    expect(best.lapMs).toBe(fixture.lapMs);
    expect(best.motion).not.toBe('');
    expect(best.marks).not.toBe('');
    for (let k = 0; k < 5; k++) q.menuFrame(true, store, 'dry');
    expect(advance).toHaveBeenCalledTimes(frames);
  });

  it('계정 사본이 바뀌면 하던 되살리기를 버린다 — 다른 사본에 채우지 않고, 돌아오면 처음부터', () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const mine = copyWith(bareFixtureEntry());
    const other = testGhosts(null);
    const q = coastQueue();
    for (let k = 0; k < 3; k++) q.menuFrame(true, mine, 'dry');
    const first = advance.mock.contexts[0];
    expect(new Set(advance.mock.contexts)).toEqual(new Set([first]));
    for (let k = 0; k < 100; k++) q.menuFrame(true, other, 'dry');
    expect(advance).toHaveBeenCalledTimes(3);
    expect(bareAt(mine)).toBe(true);
    q.menuFrame(true, mine, 'dry');
    expect(advance.mock.contexts[3]).not.toBe(first);
  });

  it('두 사본에 같은 기록이 있어도 사본이 바뀌면 그 사본 것으로 새로 되살린다 — 앞 사본에는 채우지 않는다', () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const a = copyWith(bareFixtureEntry());
    const b = copyWith(bareFixtureEntry());
    const q = coastQueue();
    for (let k = 0; k < 3; k++) q.menuFrame(true, a, 'dry');
    for (let k = 0; k < 1000 && bareAt(b); k++) q.menuFrame(true, b, 'dry');
    expect(advance.mock.contexts[3]).not.toBe(advance.mock.contexts[0]);
    expect(bareAt(b)).toBe(false);
    expect(bareAt(a)).toBe(true);
  });

  it('되살리지 못한 기록(mismatch)은 그 페이지 동안 다시 달리지 않는다 — 같은 칸에 다른 기록이 오면 그것은 되살린다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const store = copyWith(bareFixtureEntry({ lapMs: fixture.lapMs + 1 }));
    const q = coastQueue();
    for (let k = 0; k < 1000 && warn.mock.calls.length === 0; k++) q.menuFrame(true, store, 'dry');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('결정론');
    const calls = advance.mock.calls.length;
    // 버리지 않았다(다음 서버 답이 어차피 다시 넣는다) — 그래도 다시 달리지 않는다.
    expect(bareAt(store)).toBe(true);
    for (let k = 0; k < 100; k++) q.menuFrame(true, store, 'dry');
    expect(advance).toHaveBeenCalledTimes(calls);
    expect(q.waiting(store, 'dry')).toBe(false);
    // 서버가 같은 칸에 더 빠른 다른 판을 주면 그 판은 되살린다.
    store.applyCourseBest(courseOf(bareFixtureEntry()));
    expect(q.waiting(store, 'dry')).toBe(true);
    for (let k = 0; k < 1000 && bareAt(store); k++) q.menuFrame(true, store, 'dry');
    expect(store.slot('coast', 'dry')!.best!.lapMs).toBe(fixture.lapMs);
    expect(bareAt(store)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('하는 일이 있는 동안 busy — 판 짓기 프레임부터 마무리까지(품질 안내 메뉴 표본에서 뺀다)', () => {
    const store = copyWith(bareFixtureEntry());
    const q = coastQueue();
    expect(q.busy).toBe(false);
    q.menuFrame(false, store, 'dry');
    expect(q.busy).toBe(false);
    q.menuFrame(true, store, 'dry');
    expect(q.busy).toBe(true);
    // 바쁜 프레임에 쉬어도 하던 일은 남는다.
    q.menuFrame(false, store, 'dry');
    expect(q.busy).toBe(true);
    for (let k = 0; k < 1000 && bareAt(store); k++) {
      expect(q.busy).toBe(true);
      q.menuFrame(true, store, 'dry');
    }
    expect(bareAt(store)).toBe(false);
    expect(q.busy).toBe(false);
  });

  it('트랙이 바뀌면 하던 일을 바로 놓는다 — 그 트랙의 칸을 새로 고르고, 돌아와도 처음부터', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const store = copyWith(bareFixtureEntry(), broken({ trackId: 'proving' }));
    const q = coastQueue();
    for (let k = 0; k < 3; k++) q.menuFrame(true, store, 'dry');
    const first = advance.mock.contexts[0];
    q.setTrack('proving', proving);
    expect(q.busy).toBe(false);
    q.menuFrame(true, store, 'dry');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![1]).toMatchObject({ trackId: 'proving' });
    // 다녀오는 사이 프레임이 없어도 해안 일은 처음부터(판 짓기).
    q.setTrack('coast', coast);
    q.setTrack('proving', proving);
    q.setTrack('coast', coast);
    q.menuFrame(true, store, 'dry');
    expect(advance.mock.contexts[4]).not.toBe(first);
    expect(new Set(advance.mock.contexts.slice(0, 3))).toEqual(new Set([first]));
    for (let k = 0; k < 1000 && bareAt(store); k++) q.menuFrame(true, store, 'dry');
    expect(bareAt(store)).toBe(false);
  });

  it('칸 최고가 더 빠른 다른 판으로 바뀌면 하던 일을 버리고 그 판을 되살린다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const store = copyWith(bareFixtureEntry());
    const q = coastQueue();
    for (let k = 0; k < 3; k++) q.menuFrame(true, store, 'dry');
    const first = advance.mock.contexts[0];
    store.applyCourseBest(courseOf(broken({ lapMs: fixture.lapMs - 1 })));
    q.menuFrame(true, store, 'dry');
    expect(advance.mock.contexts[3]).not.toBe(first);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![1]).toMatchObject({ lapMs: fixture.lapMs - 1 });
    // 새 칸 최고는 건너뛰고, 밀려난 판은 칸 최고가 아니니 할 일이 없다.
    for (let k = 0; k < 20; k++) q.menuFrame(true, store, 'dry');
    expect(advance).toHaveBeenCalledTimes(4);
    expect(q.busy).toBe(false);
  });

  it.each([
    ['다른 차', { carId: 'mazda-rx7' }],
    ['다른 보조 단계', { assists: 2 }],
  ] as const)('칸 최고가 시각·조작 기록이 같은 %s 판으로 바뀌면 그 판으로 새로 되살린다 — 앞 판으로 달린 움직임을 채우지 않는다', (_, over) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const store = copyWith(bareFixtureEntry());
    const q = coastQueue();
    for (let k = 0; k < 3; k++) q.menuFrame(true, store, 'dry');
    const first = advance.mock.contexts[0];
    // 먼저 세운(날짜가 앞선) 같은 시각의 판이 칸 최고가 된다.
    store.applyCourseBest(courseOf(bareFixtureEntry({ ...over, date: '2026-12-13T00:00:00.000Z' })));
    expect(store.slot('coast', 'dry')!.best).toMatchObject(over);
    for (let k = 0; k < 1000 && q.waiting(store, 'dry'); k++) q.menuFrame(true, store, 'dry');
    expect(advance.mock.contexts[3]).not.toBe(first);
    // 그 조건으로 다시 달리면 그 랩이 나오지 않는다(mismatch) — 앞 판의 움직임을 채우지 않았다.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(bareAt(store)).toBe(true);
    expect(store.slot('coast', 'dry')!.best).toMatchObject(over);
  });

  it('사본이 채우기를 거절하면(restoreBest) 그 페이지 동안 다시 달리지 않는다', () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const store = copyWith(bareFixtureEntry());
    const restore = vi.spyOn(store, 'restoreBest').mockReturnValue(false);
    const q = coastQueue();
    for (let k = 0; k < 1000 && restore.mock.calls.length === 0; k++) q.menuFrame(true, store, 'dry');
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore.mock.calls[0]![0]).toMatchObject({ carId: fixture.carId, assists: fixture.assists, lapMs: fixture.lapMs });
    const calls = advance.mock.calls.length;
    expect(bareAt(store)).toBe(true);
    expect(q.waiting(store, 'dry')).toBe(false);
    expect(q.hold(store, 'dry')).toBe(false);
    for (let k = 0; k < 100; k++) q.menuFrame(true, store, 'dry');
    expect(advance).toHaveBeenCalledTimes(calls);
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['되살리기', (store: GhostStore) => vi.spyOn(GhostRebuild.prototype, 'advance').mockImplementation(() => {
      void store;
      throw new Error('터짐');
    })],
    ['채우기', (store: GhostStore) => vi.spyOn(store, 'restoreBest').mockImplementation(() => {
      throw new Error('터짐');
    })],
  ] as const)('%s가 던져도 경고만 하고 그 페이지 동안 건너뛴다 — 신호등을 영영 붙잡거나 프레임마다 던지지 않는다', (_, explode) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = copyWith(bareFixtureEntry());
    explode(store);
    const q = coastQueue();
    let held = 0;
    expect(() => {
      while (q.hold(store, 'dry') && held < 1000) held++;
    }).not.toThrow();
    expect(held).toBeLessThan(1000);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(q.busy).toBe(false);
    expect(q.waiting(store, 'dry')).toBe(false);
    expect(() => {
      for (let k = 0; k < 20; k++) q.menuFrame(true, store, 'dry');
    }).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  describe('기록 도전 출발 — 그 칸이 아직이면 신호등을 붙잡고 마저 되살린다', () => {
    const spec = CARS.find((c) => c.id === fixture.carId)!;
    const setup = { carId: spec.id, paint: 0, trackId: 'coast', timeOfDay: 'day', weather: 'clear', assists: 0 } as const;

    it('프레임마다 예산 8ms로 돌며 기다리고, 끝나면 놓는다 — 판 묶음은 되살린 기록을 목표로 삼는다', () => {
      const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
      const store = copyWith(bareFixtureEntry());
      const q = coastQueue();
      // 메뉴에서 몇 프레임 돌다 출발했다(하던 것을 이어 간다).
      for (let k = 0; k < 3; k++) q.menuFrame(true, store, 'dry');
      const session = new ChallengeSession(store, setup, coast, new Vehicle(calibrate(spec)));
      expect(session.opponent).toBeUndefined();
      expect(q.waiting(store, 'dry')).toBe(true);
      let held = 0;
      while (q.hold(store, 'dry')) held++;
      expect(held).toBeGreaterThan(1);
      expect(advance.mock.calls.slice(3).every(([budget]) => budget === START_BUDGET_MS)).toBe(true);
      expect(new Set(advance.mock.contexts).size).toBe(1);
      expect(q.hold(store, 'dry')).toBe(false);
      session.retarget();
      expect(session.opponent?.lapMs).toBe(fixture.lapMs);
      expect(session.opponentEntry?.motion).not.toBe('');
    });

    it('mismatch면 기다림을 풀고 목표 없이 달린다(첫 판처럼)', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const store = copyWith(bareFixtureEntry({ lapMs: fixture.lapMs + 1 }));
      const q = coastQueue();
      const session = new ChallengeSession(store, setup, coast, new Vehicle(calibrate(spec)));
      let held = 0;
      while (q.hold(store, 'dry') && held < 1000) held++;
      expect(held).toBeGreaterThan(1);
      expect(q.hold(store, 'dry')).toBe(false);
      session.retarget();
      expect(session.opponent).toBeUndefined();
    });

    it('그 칸이 되살릴 기록이 아니면 붙잡지 않고 다른 칸도 돌리지 않는다', () => {
      const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
      const store = copyWith(bareFixtureEntry({ surface: 'wet' }));
      const q = coastQueue();
      expect(q.waiting(store, 'dry')).toBe(false);
      expect(q.hold(store, 'dry')).toBe(false);
      expect(advance).not.toHaveBeenCalled();
    });
  });
});

describe('RebuildQueue — 조작 기록이 없는 칸 최고는 그 코스 최고부터 받는다(「내 기록」은 랩만)', () => {
  const COAST_DRY = { trackId: 'coast', surface: 'dry' };
  const ok = (best?: CourseBest): ApiResult<CourseBestAnswer> => ({ ok: true, value: best ? { best } : {} });

  it('쉬는 프레임에 한 번만 보내고 받는 동안 프레임을 막지 않는다 — 답이 오면 사본에 채우고(그 PC에서는 다시 받지 않는다) 되살린다', async () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const store = rowsOnly(bareFixtureEntry());
    expect(needsInputs(store.slot('coast', 'dry')!.best!)).toBe(true);
    const f = manualFetch();
    const q = coastQueue(f.fetch);
    q.menuFrame(false, store, 'dry');
    expect(f.fetch).not.toHaveBeenCalled();
    for (let k = 0; k < 10; k++) q.menuFrame(true, store, 'dry');
    expect(f.calls).toEqual([{ store, course: COAST_DRY }]);
    expect(advance).not.toHaveBeenCalled();
    expect(q.busy).toBe(false); // 받는 동안은 CPU 일이 없다(품질 안내 표본에서 빼지 않는다)
    expect(q.waiting(store, 'dry')).toBe(true);
    expect(q.awaitsInputs(store, 'dry')).toBe(true);
    await f.answer(ok(courseOf(bareFixtureEntry())));
    expect(store.slot('coast', 'dry')!.best!.inputs).toBe(fixture.inputs);
    expect(q.awaitsInputs(store, 'dry')).toBe(false);
    for (let k = 0; k < 1000 && bareAt(store); k++) q.menuFrame(true, store, 'dry');
    expect(bareAt(store)).toBe(false);
    expect(store.slot('coast', 'dry')!.best!.motion).not.toBe('');
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });

  it('한 번에 하나 — 받는 동안 다른 칸은 보내지 않고, 답이 오면 다음 칸을 보낸다', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = rowsOnly(broken({ surface: 'dry' }), broken({ surface: 'wet' }));
    const f = manualFetch();
    const q = coastQueue(f.fetch);
    q.menuFrame(true, store, 'dry');
    q.menuFrame(true, store, 'wet');
    expect(f.calls.map((c) => c.course.surface)).toEqual(['dry']);
    await f.answer(ok());
    q.menuFrame(true, store, 'dry');
    expect(f.calls.map((c) => c.course.surface)).toEqual(['dry', 'wet']);
  });

  it.each([
    ['서버에 없음', ok()],
    ['끊김', { ok: false, error: 'offline' } as const],
    ['한도', { ok: false, error: 'limited', retryAfterSec: 3600 } as const],
    ['계정 다름', { ok: false, error: 'account' } as const],
  ] as const)('%s이면 그 페이지 동안 그 칸을 건너뛴다(경고 한 번) — 다시 묻지 않고, 붙잡기도 풀린다', async (_, reply) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = rowsOnly(bareFixtureEntry());
    const f = manualFetch();
    const q = coastQueue(f.fetch);
    expect(q.hold(store, 'dry')).toBe(true);
    await f.answer(reply);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('반투명한 차 되살리기');
    expect(q.waiting(store, 'dry')).toBe(false);
    expect(q.hold(store, 'dry')).toBe(false);
    for (let k = 0; k < 20; k++) q.menuFrame(true, store, 'dry');
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(needsInputs(store.slot('coast', 'dry')!.best!)).toBe(true);
    // 같은 칸에 다른 판이 오면(다음 「내 기록」) 그 판은 다시 받는다.
    store.applyServer([rowOf(bareFixtureEntry({ lapMs: fixture.lapMs - 1 }))]);
    q.menuFrame(true, store, 'dry');
    expect(f.fetch).toHaveBeenCalledTimes(2);
  });

  it('받기가 거절되면(던짐) 그 페이지 동안 건너뛴다(경고 한 번)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = rowsOnly(bareFixtureEntry());
    const f = manualFetch();
    const q = coastQueue(f.fetch);
    q.menuFrame(true, store, 'dry');
    await f.reject(new Error('터짐'));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(q.waiting(store, 'dry')).toBe(false);
    for (let k = 0; k < 5; k++) q.menuFrame(true, store, 'dry');
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });

  it('그 사본으로는 받을 수 없으면(undefined — 출발 붙잡기 중 다른 탭 로그아웃 등으로 판 묶음 사본이 지금 계정 사본이 아님) 붙잡기만 풀고 건너뛰지 않는다 — 같은 계정으로 다시 로그인하면 다시 묻는다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = rowsOnly(bareFixtureEntry());
    let current = false;
    const asked: string[] = [];
    const q = coastQueue((_store, course) => {
      if (!current) return undefined;
      asked.push(course.surface);
      return new Promise<ApiResult<CourseBestAnswer>>(() => {});
    });
    expect(q.hold(store, 'dry'), '붙잡기를 푼다').toBe(false);
    expect(q.hold(store, 'dry')).toBe(false);
    // 건너뛰기 열쇠에 넣지 않았다 — 다음 판 준비(waiting)도, 다시 로그인한 뒤의 쉬는 프레임도 다시 본다
    expect(q.waiting(store, 'dry')).toBe(true);
    expect(warn).not.toHaveBeenCalled();
    current = true; // 같은 계정으로 다시 로그인(AccountRecords는 같은 사본을 돌려준다)
    q.menuFrame(true, store, 'dry');
    expect(asked).toEqual(['dry']);
    expect(q.hold(store, 'dry'), '받는 중이면 다시 붙잡는다').toBe(true);
    expect(asked).toHaveLength(1);
  });

  it('받는 사이 서버에 더 빠른 판이 올라왔으면(답이 다른 판) 그 판을 칸 최고로 되살린다', async () => {
    const slow = bareFixtureEntry({ carId: 'mazda-rx7', lapMs: fixture.lapMs + 1000 });
    const store = rowsOnly(slow);
    const f = manualFetch();
    const q = coastQueue(f.fetch);
    q.menuFrame(true, store, 'dry');
    await f.answer(ok(courseOf(bareFixtureEntry())));
    expect(store.slot('coast', 'dry')!.best).toMatchObject({ carId: fixture.carId, lapMs: fixture.lapMs, inputs: fixture.inputs });
    for (let k = 0; k < 1000 && bareAt(store); k++) q.menuFrame(true, store, 'dry');
    expect(store.slot('coast', 'dry')!.best!.motion).not.toBe('');
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });

  it('답이 와도 칸 최고가 여전히 조작 기록을 기다리면(다른 판인데 더 느림) 그 페이지 동안 건너뛴다 — 다시 묻지 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = rowsOnly(bareFixtureEntry());
    const f = manualFetch();
    const q = coastQueue(f.fetch);
    q.menuFrame(true, store, 'dry');
    await f.answer(ok(courseOf(bareFixtureEntry({ carId: 'mazda-rx7', lapMs: fixture.lapMs + 1000 }))));
    expect(needsInputs(store.slot('coast', 'dry')!.best!)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    for (let k = 0; k < 20; k++) q.menuFrame(true, store, 'dry');
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(q.waiting(store, 'dry')).toBe(false);
  });

  it('답은 받기를 시작한 그 사본에 채운다 — 그사이 계정 사본이 바뀌어도 다른 사본에 섞지 않는다', async () => {
    const mine = rowsOnly(bareFixtureEntry());
    const other = rowsOnly(bareFixtureEntry());
    const f = manualFetch();
    const q = coastQueue(f.fetch);
    q.menuFrame(true, mine, 'dry');
    q.menuFrame(true, other, 'dry'); // 한 번에 하나 — 아직 보내지 않는다
    await f.answer(ok(courseOf(bareFixtureEntry())));
    expect(mine.slot('coast', 'dry')!.best!.inputs).toBe(fixture.inputs);
    expect(needsInputs(other.slot('coast', 'dry')!.best!)).toBe(true);
    q.menuFrame(true, other, 'dry');
    expect(f.calls.map((c) => c.store)).toEqual([mine, other]);
  });

  it('출발 붙잡기: 받는 동안 기다리고(awaitsInputs — Game이 시간 상한을 잰다), 답이 오면 마저 되살려 판 묶음의 목표가 된다', async () => {
    const spec = CARS.find((c) => c.id === fixture.carId)!;
    const setup = { carId: spec.id, paint: 0, trackId: 'coast', timeOfDay: 'day', weather: 'clear', assists: 0 } as const;
    const store = rowsOnly(bareFixtureEntry());
    const f = manualFetch();
    const q = coastQueue(f.fetch);
    const session = new ChallengeSession(store, setup, coast, new Vehicle(calibrate(spec)));
    expect(session.opponent).toBeUndefined();
    for (let k = 0; k < 5; k++) expect(q.hold(store, 'dry')).toBe(true);
    expect(q.awaitsInputs(store, 'dry')).toBe(true);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    await f.answer(ok(courseOf(bareFixtureEntry())));
    expect(q.awaitsInputs(store, 'dry')).toBe(false);
    let held = 0;
    while (q.hold(store, 'dry') && held < 1000) held++;
    expect(held).toBeGreaterThan(1);
    session.retarget();
    expect(session.opponent?.lapMs).toBe(fixture.lapMs);
  });
});
