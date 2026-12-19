import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { toBase64 } from '../core/base64';
import { CARS } from '../data/cars';
import { SURFACES, type Surface } from '../data/challenge';
import { ACCOUNT_KEY } from '../online/account';
import type { MyChallengeRow, MyRecordsAnswer } from '../online/types';
import { accountKey } from '../save/accountKeys';
import { DeferredWriter } from '../save/deferredWriter';
import { GhostStore, needsRebuild, type GhostEntry } from '../save/ghostStore';
import { bareFixtureEntry } from '../save/ghostTestKit';
import { encodeMarks, encodeMotion } from '../sim/race/ghostCodec';
import fixture from '../sim/race/lapFixture.json';
import { App } from './App';
import type { ChallengeSession } from './challengeSession';
import { GhostRebuild } from './ghostRebuild';
import { parseLaunchParams } from './launchParams';
import { MENU_BUDGET_MS, RebuildQueue, START_BUDGET_MS } from './rebuildQueue';

/**
 * 반투명한 차는 필요할 때만 되살린다(계획 Task 2.8)를 실제 게임으로 본다: 서버에서 받아 움직임 없는 칸 최고(고정본 — 해안·마름)가 있는 계정으로
 * 기록 도전을 열면 신호등을 붙잡고 마저 되살린 뒤 그 기록과 겨루고, 메뉴에서는 쉬는 프레임마다 조금씩 되살린다.
 * 되살리지 못한 판(mismatch)은 같은 길에서 목표만 없다 — rebuildQueue.test.ts가 본다(browser-slow 파일들은 한 탭의 메인 스레드를 나눠 써 시험을 늘리면 다른 파일이 느려진다).
 * 게임 전체를 짓는 무거운 시험이라 browser-slow에서 돈다. 그리기 고리(start)를 돌리지 않고 프레임을 직접 넘긴다. /api만 가짜로 답한다.
 * 사본은 꽉 채운다(두 트랙 여섯 칸 × 차 12대 = 조작 기록 있는 차 항목 72개 + 움직임 있는 칸 최고 여섯): 마무리 프레임의 사본 쓰기까지 잰다.
 * 잰 값은 이 파일만 따로 돌려 본다(다른 슬로 파일과 같이 돌면 한 탭의 메인 스레드를 나눠 써 부풀어 보인다).
 */

const ME = { id: 9, nickname: '되살리는사람' };
const KEY = accountKey(ME.id, 'ghosts');
const COND = `track=${fixture.trackId}&tod=day&weather=clear&quality=low&devmodel=1&perfcheck=0`;
/** 플레이어 차 = 기록의 차(게임이 이미 보정해 되살리기 판 짓기가 가볍다). */
const SAME_CAR = `car=${fixture.carId}`;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

interface Inside {
  frame(time: number): void;
  targetHold: boolean;
  introHold: boolean;
  challenge?: ChallengeSession;
  session: { phase: string; clock: number };
  rebuilds: RebuildQueue;
  perfQuiet(): boolean;
}

/** 되살리기를 돈 프레임의 종류: 판 짓기 · 조각 · 마무리(인코딩 + 사본에 채우기). */
type Kind = 'setup' | 'slice' | 'finish';

let app: App | undefined;
/** advance 한 번마다 예산. */
let budgets: number[];
/** advance를 부른 대기열 프레임(menuFrame·hold) 한 번마다 [종류, 그 프레임에서 되살리기에 든 ms]. */
let frameCosts: [Kind, number][];
/**
 * 움직임 있는 칸 최고의 움직임·표지: 고정본 한 바퀴만큼의 프레임(30Hz)·해안 한 바퀴만큼의 10m 표지 — 크기만 실제와 같다
 * (여기서 고정본을 되살려 만들면 그 차 보정이 캐시돼 게임의 판 짓기 프레임이 가벼워 보인다).
 */
const filled = {
  motion: toBase64(
    encodeMotion(
      Array.from({ length: Math.ceil((fixture.lapMs / 1000) * 30) }, (_, k) => ({
        x: k,
        y: 0,
        z: -k,
        yaw: 0.001 * k,
        nx: 0,
        nz: 0,
        bodyPitch: 0,
        bodyRoll: 0,
        steer: 0,
        speed: 50,
        brake: false,
        reverse: false,
      })),
    ),
  ),
  marks: toBase64(encodeMarks(Array.from({ length: 420 }, (_, k) => k * 178))),
};

beforeAll(async () => {
  await page.viewport(320, 180);
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(ME));
  const answer: MyRecordsAnswer = { ...ME, challenge: [], race: [] };
  const real = window.fetch.bind(window);
  vi.spyOn(window, 'fetch').mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.startsWith('/api/')) return real(input, init);
    return Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } }));
  });
  budgets = [];
  frameCosts = [];
  const advance = GhostRebuild.prototype.advance;
  const started = new WeakSet<GhostRebuild>();
  let kind: Kind | undefined;
  vi.spyOn(GhostRebuild.prototype, 'advance').mockImplementation(function (this: GhostRebuild, budgetMs, now) {
    const first = !started.has(this);
    started.add(this);
    const done = advance.call(this, budgetMs, now);
    budgets.push(budgetMs);
    kind = first ? 'setup' : done ? 'finish' : 'slice';
    return done;
  });
  // 그 프레임에서 되살리기에 든 시간 전체: 고르기 · advance · 마무리 프레임의 restoreBest(사본 읽기 · 풀어 보기 · 쓰기).
  const timed = <A extends unknown[], R>(original: (this: RebuildQueue, ...args: A) => R) =>
    function (this: RebuildQueue, ...args: A): R {
      kind = undefined;
      const t = performance.now();
      const out = original.apply(this, args);
      if (kind) frameCosts.push([kind, performance.now() - t]);
      return out;
    };
  const { menuFrame, hold } = RebuildQueue.prototype;
  vi.spyOn(RebuildQueue.prototype, 'menuFrame').mockImplementation(timed(menuFrame));
  vi.spyOn(RebuildQueue.prototype, 'hold').mockImplementation(timed(hold));
});

afterEach(() => {
  vi.restoreAllMocks();
  app = undefined;
  localStorage.clear();
});

const rowOf = (e: GhostEntry): MyChallengeRow => ({ sim: e.sim, trackId: e.trackId, surface: e.surface, carId: e.carId, assists: e.assists, lapMs: e.lapMs, date: e.date, inputs: e.inputs });
const WEATHER = { dry: 'clear', wet: 'rain', snow: 'snow' } as const;

/** 서버 「내 기록」에 새로 온 줄: 해안·마름 칸의 더 빠른 판(고정본 — 움직임 없는 칸 최고가 되어 되살릴 것). */
const BARE_ROW = rowOf(bareFixtureEntry());

/**
 * 꽉 찬 계정 사본을 넣어 둔다: 해안·도심 여섯 칸 × 차 12대의 서버 줄(조작 기록 있음 — 차 항목 72개)과 여섯 칸 모두 움직임 있는 칸 최고.
 * 해안·마름 칸 최고는 고정본보다 느리다(BARE_ROW가 오면 밀려난다).
 */
function seedFull(): void {
  const store = new GhostStore(localStorage, KEY, new DeferredWriter(() => false));
  const slots = ['coast', 'city'].flatMap((trackId) => SURFACES.map((surface): [string, Surface] => [trackId, surface]));
  for (const [trackId, surface] of slots) {
    const lapMs = trackId === fixture.trackId && surface === fixture.surface ? fixture.lapMs + 500 : fixture.lapMs;
    store.submit({ ...bareFixtureEntry({ trackId, surface, weather: WEATHER[surface], lapMs }), ...filled });
  }
  const rows = slots.flatMap(([trackId, surface]) => CARS.map((car, k) => rowOf(bareFixtureEntry({ trackId, surface, carId: car.id, lapMs: fixture.lapMs + 1000 + k }))));
  expect(rows).toHaveLength(72);
  expect(store.applyServer(rows)).toBe(true);
  for (const [trackId, surface] of slots) {
    const slot = store.slot(trackId, surface)!;
    expect(Object.keys(slot.cars)).toHaveLength(12);
    expect(needsRebuild(slot.best!)).toBe(false);
  }
}

/** 저장소 원문의 글자 수. */
const storedSize = (): number => localStorage.getItem(KEY)!.length;

function open(search: string): { a: App; g: Inside } {
  const canvas = document.createElement('canvas');
  const ui = document.createElement('div');
  document.body.append(canvas, ui);
  app = new App(canvas, ui, parseLaunchParams(search), search);
  return { a: app, g: app.game as unknown as Inside };
}

/** 프레임을 넘긴다(한 프레임 0.1초). each는 프레임마다, until이 참이 되면 멈춘다. 프레임 사이 gap ms 쉰다(받기 등이 끝나게). 넘긴 프레임 수. */
async function frames(g: Inside, until: () => boolean, max: number, each = (): void => {}, gap = 0): Promise<number> {
  let time = performance.now();
  let k = 0;
  for (; k < max && !until(); k++) {
    time += 100;
    g.frame(time);
    each();
    await wait(gap);
  }
  return k;
}

/** 종류별 프레임 수 · 가장 긴 한 번(ms). */
function costs(): Record<Kind, { n: number; max: number }> {
  const of = (k: Kind): number[] => frameCosts.filter(([kind]) => kind === k).map(([, ms]) => ms);
  const sum = (k: Kind) => ({ n: of(k).length, max: Math.max(...of(k)) });
  return { setup: sum('setup'), slice: sum('slice'), finish: sum('finish') };
}

const summary = (c: Record<Kind, { n: number; max: number }>, size: number): string =>
  `사본 ${(size / 1e6).toFixed(2)}M자 · 판 짓기 ${c.setup.max.toFixed(1)}ms · 조각 ${c.slice.n}프레임 가장 긴 ${c.slice.max.toFixed(2)}ms · 마무리 ${c.finish.max.toFixed(2)}ms`;

describe('기록 도전 — 움직임 없는 칸 최고는 필요할 때 되살린다', () => {
  it('메뉴: 쉬는 프레임마다 advance 한 번(메뉴 예산)으로 되살린다 — 꽉 찬 사본에서도 판 짓기·조각·마무리(사본 쓰기) 모두 50ms를 넘지 않고, 메뉴가 조용해진 뒤 「내 기록」이 와도 되살리는 동안 성능 표본을 재지 않는다(이 페이지 첫 되살리기 · 다른 차라 판 짓기가 기록의 차를 보정한다)', { timeout: 300_000 }, async () => {
    seedFull();
    const { a, g } = open(`?ai=0&laps=1&car=mazda-rx7&${COND}`);
    a.game.showMenu();
    const copy = a.records.current!.ghosts;
    const settled = await frames(g, () => g.perfQuiet(), 300, undefined, 20);
    expect(g.perfQuiet(), `메뉴 프레임 ${settled}개 안에 조용해졌다`).toBe(true);
    expect(budgets).toEqual([]);
    // 첫 화면이 열린 뒤 서버 「내 기록」이 움직임 없는 칸 최고를 들인다.
    expect(copy.applyServer([BARE_ROW])).toBe(true);
    expect(needsRebuild(copy.slot('coast', 'dry')!.best!)).toBe(true);
    const size = storedSize();
    let sampledBusy = 0;
    const n = await frames(g, () => !needsRebuild(copy.slot('coast', 'dry')!.best!), 600, () => {
      if (g.rebuilds.busy && g.perfQuiet()) sampledBusy++;
    });
    expect(needsRebuild(copy.slot('coast', 'dry')!.best!), `메뉴 프레임 ${n}개 안에 되살렸다`).toBe(false);
    expect(budgets.every((budget) => budget === MENU_BUDGET_MS)).toBe(true);
    expect(sampledBusy, '되살리는 동안 메뉴 성능 표본을 재지 않는다').toBe(0);
    const c = costs();
    console.log(`[되살리기 · 메뉴] 프레임 ${n}개 · ${summary(c, size)}`);
    expect([c.setup.n, c.finish.n]).toEqual([1, 1]);
    expect(Math.max(c.setup.max, c.slice.max, c.finish.max)).toBeLessThan(50);
    // 메뉴에서는 사본을 바로 쓴다.
    const stored = JSON.parse(localStorage.getItem(KEY)!) as { slots: Record<string, { best: GhostEntry }> };
    expect(stored.slots['coast:dry']!.best.motion).not.toBe('');
  });

  it('출발할 때 그 칸이 아직이면 신호등을 붙잡고(예산 8ms) 되살린 뒤 그 기록과 겨룬다 — 사본 쓰기는 주행 중이라 미룬다', { timeout: 300_000 }, async () => {
    seedFull();
    expect(new GhostStore(localStorage, KEY, new DeferredWriter(() => false)).applyServer([BARE_ROW])).toBe(true);
    const size = storedSize();
    const { a, g } = open(`?mode=challenge&${SAME_CAR}&${COND}`);
    expect(a.game.raceKind).toBe('challenge');
    expect(g.targetHold, '출발 전에 붙잡았다').toBe(true);
    expect(g.challenge?.opponent).toBeUndefined();

    let clockRan = false;
    const held = await frames(g, () => !g.targetHold, 200, () => {
      if (g.targetHold && g.session.clock > 0) clockRan = true;
    });
    expect(g.targetHold, '되살리기가 끝나 풀었다').toBe(false);
    expect(held).toBeGreaterThan(1);
    expect(clockRan, '붙잡은 동안 신호등 시계가 돌지 않았다').toBe(false);
    expect(budgets.every((budget) => budget === START_BUDGET_MS)).toBe(true);
    const c = costs();
    console.log(`[되살리기 · 출발 붙잡기] 프레임 ${held}개 · ${summary(c, size)}`);
    expect([c.setup.n, c.finish.n]).toEqual([1, 1]);
    expect(Math.max(c.setup.max, c.slice.max, c.finish.max)).toBeLessThan(50);

    const best = a.records.current!.ghosts.slot('coast', 'dry')!.best!;
    expect(needsRebuild(best)).toBe(false);
    expect(g.challenge?.opponent?.lapMs).toBe(fixture.lapMs);
    expect(g.challenge?.opponentEntry).toBe(best);
    // 반투명한 차가 처음 나온 판: 안내 카드가 신호등을 이어 붙잡는다(본 적 없는 저장).
    expect(g.introHold).toBe(true);
    const stored = JSON.parse(localStorage.getItem(KEY)!) as { slots: Record<string, { best: GhostEntry }> };
    expect(stored.slots['coast:dry']!.best.motion, '주행 중에는 사본을 쓰지 않는다').toBe('');
  });
});

describe('기록 도전 — 출발 때 「내 기록」 받기를 기다린다(다른 PC에서 처음 로그인 — 이 PC에 사본이 없다)', () => {
  it('받는 중에 출발하면 답이 올 때까지 신호등을 붙잡고(시계 멈춤 · 「첫 기록」 없음), 답의 칸 최고(움직임 없는 기록)를 이어서 되살려 그 기록과 겨룬다 — 주행 중이라 사본은 쓰지 않는다', { timeout: 300_000 }, async () => {
    // 「내 기록」 받기만 붙잡아 둔다(release까지) — 답은 해안·마름 칸 최고 하나(고정본, 움직임 없는 기록)
    let release!: () => void;
    const answered = new Promise<void>((done) => (release = done));
    const answer: MyRecordsAnswer = { ...ME, challenge: [BARE_ROW], race: [] };
    const base = vi.mocked(window.fetch).getMockImplementation()!;
    vi.mocked(window.fetch).mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname !== '/api/records' || (init?.method ?? 'GET') !== 'GET') return base(input, init);
      await answered;
      return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const { a, g } = open(`?mode=challenge&${SAME_CAR}&${COND}&cine=0`);
    const note = (): string => document.querySelector('.hud')?.textContent ?? '';
    // 주소로 바로 연 판: 받기는 첫 프레임 뒤에 잇는다(App.start) — 그 전에는 붙잡을 것이 없다
    expect(g.targetHold).toBe(false);
    await frames(g, () => false, 1);
    void a.sync.sync();
    await wait(0);
    await frames(g, () => g.targetHold, 3, undefined, 5);
    expect(g.targetHold, '받기가 시작되자 출발 전이라 붙잡았다').toBe(true);
    const clock = g.session.clock;
    await frames(g, () => false, 10, undefined, 5);
    expect(g.session.clock, '붙잡은 동안 신호등 시계가 돌지 않았다').toBe(clock);
    expect(g.challenge?.opponent).toBeUndefined();
    expect(note(), '붙잡은 동안 「첫 기록」을 띄우지 않는다').not.toContain('첫 기록');

    release();
    let clockRan = false;
    const held = await frames(g, () => !g.targetHold, 300, () => {
      if (g.targetHold && g.session.clock !== clock) clockRan = true;
    }, 5);
    expect(g.targetHold, `프레임 ${held}개 안에 답을 받고 되살려 풀었다`).toBe(false);
    expect(clockRan).toBe(false);
    const best = a.records.current!.ghosts.slot('coast', 'dry')!.best!;
    expect(needsRebuild(best)).toBe(false);
    expect(g.challenge?.opponent?.lapMs).toBe(fixture.lapMs);
    expect(g.challenge?.opponentEntry).toBe(best);
    // 반투명한 차가 처음 나온 판: 안내 카드가 신호등을 이어 붙잡는다
    expect(g.introHold).toBe(true);
    expect(localStorage.getItem(KEY), '주행 중에는 사본을 쓰지 않는다').toBeNull();
  });
});
