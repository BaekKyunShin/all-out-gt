import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { page } from 'vitest/browser';
import { toBase64 } from '../core/base64';
import { CARS } from '../data/cars';
import { SURFACES, type Surface } from '../data/challenge';
import { isChallengeTrack, TRACKS } from '../data/tracks';
import { ACCOUNT_KEY } from '../online/account';
import type { CourseBest, CourseBestAnswer, MyChallengeRow, MyRecordsAnswer, RivalAnswer } from '../online/types';
import { GhostCar } from '../render/car/ghostCar';
import { accountKey } from '../save/accountKeys';
import { DeferredWriter } from '../save/deferredWriter';
import { GhostStore, needsRebuild, type CarBest, type ChallengeSlot, type GhostEntry } from '../save/ghostStore';
import { RaceStore } from '../save/raceStore';
import { bareFixtureEntry } from '../save/ghostTestKit';
import { encodeMarks, encodeMotion } from '../sim/race/ghostCodec';
import fixture from '../sim/race/lapFixture.json';
import type { AssistLevel } from '../sim/vehicle/assistLevels';
import { HOLD_NOTE, MY_BEST_LABEL } from '../ui/copy';
import type { RivalChoice } from '../ui/menu/types';
import { App } from './App';
import type { ChallengeSession } from './challengeSession';
import { GhostRebuild } from './ghostRebuild';
import { parseLaunchParams } from './launchParams';
import { MENU_BUDGET_MS, RebuildQueue, START_BUDGET_MS } from './rebuildQueue';
import { RECORDS_WAIT_MS } from './recordsWait';
import { RivalGhost } from './rivalGhost';

/**
 * 반투명한 차는 필요할 때만 되살린다(계획 Task 2.8)를 실제 게임으로 본다: 서버에서 받아 움직임 없는 칸 최고(고정본 — 해안·마름)가 있는 계정으로
 * 기록 도전을 열면 신호등을 붙잡고 그 코스 최고(조작 기록 — 「내 기록」은 랩만)를 받아 마저 되살린 뒤 그 기록과 겨루고, 메뉴에서는 쉬는 프레임마다 조금씩 되살린다.
 * 되살리지 못한 판(mismatch)은 같은 길에서 목표만 없다 — rebuildQueue.test.ts가 본다(browser-slow 파일들은 한 탭의 메인 스레드를 나눠 써 시험을 늘리면 다른 파일이 느려진다).
 * 랭킹에서 고른 상대(남의 기록 — RivalGhost)도 같은 길(출발 붙잡기 · 메뉴 쉬는 프레임)로 본다 — 못 받음 · 랩 다름은 rivalGhost.test.ts.
 * 게임 전체를 짓는 무거운 시험이라 browser-slow에서 돈다. 그리기 고리(start)를 돌리지 않고 프레임을 직접 넘긴다. /api만 가짜로 답한다.
 * 사본은 꽉 채운다(네 트랙 열두 칸 × 차 12대 = 조작 기록 있는 차 항목 144개 — 이 PC에서 달려 올린 판 + 움직임 있는 칸 최고 열둘 — 가장 무거운 사본):
 * 마무리 프레임의 사본 쓰기까지 잰다.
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
  closeIntro(): void;
  challenge?: ChallengeSession;
  session: { phase: string; clock: number };
  rebuilds: RebuildQueue;
  rival: RivalGhost;
  perfQuiet(): boolean;
  /** 미니맵 표식(플레이어 · 상대 차 markerBase개 뒤에 반투명한 차 고리를 붙였다 뗀다). */
  markers: readonly unknown[];
  markerBase: number;
  /** 반투명한 차 모델의 셰이더까지 준비됐는지. */
  ghostReady: boolean;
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
  const course: CourseBestAnswer = { best: BARE_COURSE };
  const real = window.fetch.bind(window);
  vi.spyOn(window, 'fetch').mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.startsWith('/api/')) return real(input, init);
    // 코스 최고(?track=&surface=)는 고정본 줄과 조작 기록, 그 밖은 빈 「내 기록」
    const body = url.pathname === '/api/records' && url.searchParams.has('track') ? course : answer;
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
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
  clockAt = 0;
  localStorage.clear();
});

const rowOf = (e: GhostEntry): MyChallengeRow => ({ sim: e.sim, trackId: e.trackId, surface: e.surface, carId: e.carId, assists: e.assists, lapMs: e.lapMs, date: e.date });
const WEATHER = { dry: 'clear', wet: 'rain', snow: 'snow' } as const;

/** 서버 「내 기록」에 새로 온 줄(랩만): 해안·마름 칸의 더 빠른 판(고정본 — 조작 기록을 받아 되살릴 움직임 없는 칸 최고가 된다). */
const BARE_ROW = rowOf(bareFixtureEntry());
/** 그 판의 코스 최고(GET /api/records?track=&surface= — 조작 기록까지). */
const BARE_COURSE: CourseBest = { ...BARE_ROW, inputs: fixture.inputs };

/**
 * 꽉 찬 계정 사본을 넣어 둔다: 고를 수 있는 모든 트랙의 열두 칸 × 차 12대의 차 항목(이 PC에서 달려 올린 판 — 조작 기록 있음, 144개)과 열두 칸 모두 움직임 있는 칸 최고.
 * 해안·마름 칸 최고는 고정본보다 느리다(BARE_ROW가 오면 밀려난다). 서버 답을 이미 받은 사본이다(레이스 사본도 받음 — 출발 전 「내 기록」 기다림이 없다).
 */
function seedFull(): void {
  const race = new RaceStore(localStorage, accountKey(ME.id, 'race'), new DeferredWriter(() => false));
  expect(race.applyServer([], race.beginFetch())).toBe(true);
  const courses = TRACKS.filter(isChallengeTrack).flatMap(({ id }) => SURFACES.map((surface): [string, Surface] => [id, surface]));
  expect(courses).toHaveLength(12);
  const slots: Record<string, ChallengeSlot> = {};
  for (const [trackId, surface] of courses) {
    const lapMs = trackId === fixture.trackId && surface === fixture.surface ? fixture.lapMs + 500 : fixture.lapMs;
    const best: GhostEntry = { ...bareFixtureEntry({ trackId, surface, weather: WEATHER[surface], lapMs }), ...filled };
    const cars = Object.fromEntries(
      CARS.map((car, k): [string, CarBest] => [car.id, { lapMs: fixture.lapMs + 1000 + k, sim: fixture.sim, assists: 0, inputs: fixture.inputs, upload: 'done' }]),
    );
    cars[best.carId] = { lapMs, sim: fixture.sim, assists: 0, inputs: best.inputs, upload: 'done' };
    slots[`${trackId}:${surface}`] = { best, cars };
  }
  localStorage.setItem(KEY, JSON.stringify({ version: 3, slots }));
  const store = new GhostStore(localStorage, KEY, new DeferredWriter(() => false));
  for (const [trackId, surface] of courses) {
    const slot = store.slot(trackId, surface)!;
    expect(Object.keys(slot.cars)).toHaveLength(12);
    expect(needsRebuild(slot.best!)).toBe(false);
  }
  expect(store.pending(fixture.sim)).toEqual([]);
  expect(store.dropped).toBe(false);
}

/** 저장소 원문의 글자 수. */
const storedSize = (): number => localStorage.getItem(KEY)!.length;

/** 코스 최고를 물은 주소들의 조건(?track=&surface=). */
const courseAsks = (): string[] =>
  vi
    .mocked(window.fetch)
    .mock.calls.map(([input]) => new URL(input instanceof Request ? input.url : String(input), location.href))
    .filter((u) => u.pathname === '/api/records' && u.searchParams.has('track'))
    .map((u) => u.search);

/** 이 게임 UI의 타워 글(「첫 기록」 메모가 있나)과 신호등 자리 한 줄(「내 기록을 불러오는 중」) — 앞 시험의 게임 UI도 문서에 남아 있다. */
const tower = (ui: HTMLElement): string => ui.querySelector('.hud-tower')?.textContent ?? '';
const holdNote = (ui: HTMLElement): HTMLElement => ui.querySelector<HTMLElement>('.hud > .hud-hold')!;
/** 타워 아래 줄(「목표」 또는 상대 닉네임 + 시각)이 숨었나 — 견줄 시각이 없으면 줄째 숨는다. */
const targetHidden = (ui: HTMLElement): boolean => ui.querySelector<HTMLElement>('.hud-lap__splits')!.hidden === true;

function open(search: string): { a: App; g: Inside; ui: HTMLElement } {
  const canvas = document.createElement('canvas');
  const ui = document.createElement('div');
  document.body.append(canvas, ui);
  app = new App(canvas, ui, parseLaunchParams(search), search);
  return { a: app, g: app.game as unknown as Inside, ui };
}

/**
 * 프레임 시각(ms): 가짜 시계 — 한 프레임 0.1초씩, 시험마다 처음부터 이어진다(frames를 여러 번 불러도). 실제로 걸린 시간과 상관없다 —
 * 첫 프레임들은 셰이더 동기 컴파일로 한 장에 몇 초씩 걸려, 실제 시계면 출발 전 「내 기록」 기다림(RECORDS_WAIT_MS — 프레임 시각으로 잰다)이 저절로 넘친다.
 */
let clockAt = 0;

/** 프레임을 넘긴다(한 프레임 0.1초 — 가짜 시계). each는 프레임마다, until이 참이 되면 멈춘다. 프레임 사이 gap ms 쉰다(받기 등이 끝나게). 넘긴 프레임 수. */
async function frames(g: Inside, until: () => boolean, max: number, each = (): void => {}, gap = 0): Promise<number> {
  clockAt ||= performance.now();
  let k = 0;
  for (; k < max && !until(); k++) {
    clockAt += 100;
    g.frame(clockAt);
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
    // 첫 화면이 열린 뒤 서버 「내 기록」이 움직임 없는 칸 최고(랩만)를 들인다 — 쉬는 프레임에 그 코스 최고(조작 기록)를 받아 되살린다.
    expect(copy.applyServer([BARE_ROW])).toBe(true);
    expect(needsRebuild(copy.slot('coast', 'dry')!.best!)).toBe(true);
    const size = storedSize();
    let sampledBusy = 0;
    const n = await frames(g, () => !needsRebuild(copy.slot('coast', 'dry')!.best!), 600, () => {
      if (g.rebuilds.busy && g.perfQuiet()) sampledBusy++;
    });
    expect(courseAsks(), '그 코스 최고를 한 번 받았다').toEqual(['?track=coast&surface=dry']);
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

  it('출발할 때 그 칸이 아직이면 신호등을 붙잡고 그 코스 최고를 받아(예산 8ms) 되살린 뒤 그 기록과 겨룬다 — 사본 쓰기는 주행 중이라 미룬다', { timeout: 300_000 }, async () => {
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
    expect(courseAsks()).toEqual(['?track=coast&surface=dry']);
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
  /**
   * 「내 기록」 받기만 붙잡아 둔(release까지 — 답은 해안·마름 칸 최고 하나, 고정본의 움직임 없는 기록) 다른 PC에서 주소로 바로 기록 도전을 열고,
   * 받기를 잇는다. 주소로 바로 연 판: 받기는 첫 프레임 뒤에 잇는다(App.start) — 아직 받지 않은 사본이라 그 전(idle) 첫 프레임부터 붙잡는다.
   */
  async function heldStart(): Promise<{ a: App; g: Inside; ui: HTMLElement; release: () => void }> {
    let release!: () => void;
    const answered = new Promise<void>((done) => (release = done));
    const answer: MyRecordsAnswer = { ...ME, challenge: [BARE_ROW], race: [] };
    const base = vi.mocked(window.fetch).getMockImplementation()!;
    vi.mocked(window.fetch).mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname !== '/api/records' || url.searchParams.has('track') || (init?.method ?? 'GET') !== 'GET') return base(input, init);
      await answered;
      return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const { a, g, ui } = open(`?mode=challenge&${SAME_CAR}&${COND}&cine=0`);
    expect(g.targetHold).toBe(false);
    await frames(g, () => false, 1);
    expect(a.sync.status).toBe('idle');
    expect(g.targetHold, '받기가 아직 시작되지 않았어도 첫 프레임부터 붙잡는다').toBe(true);
    expect(ui.querySelector('.hud-tower')?.textContent, '그 사이 「첫 기록」이 비치지 않는다').not.toContain('첫 기록');
    void a.sync.sync();
    await wait(0);
    await frames(g, () => false, 1, undefined, 5);
    expect(g.targetHold, '받기가 시작돼도 그대로 붙잡는다').toBe(true);
    return { a, g, ui, release };
  }

  it('받는 중에 출발하면 답이 올 때까지 신호등을 붙잡고(시계 멈춤 · 「첫 기록」 없음 · 1초 넘으면 「내 기록을 불러오는 중」), 답의 칸 최고(움직임 없는 기록)를 이어서 되살려 그 기록과 겨룬다 — 주행 중이라 사본은 쓰지 않는다', { timeout: 300_000 }, async () => {
    const { a, g, ui, release } = await heldStart();
    const clock = g.session.clock;
    // 1초(가짜 시계 — 열 프레임) 전에는 한 줄이 없고, 넘으면 신호등 자리에 보인다
    await frames(g, () => false, 5, undefined, 5);
    expect(holdNote(ui).hidden, '1초 전에는 없다').toBe(true);
    await frames(g, () => false, 6, undefined, 5);
    expect(holdNote(ui).hidden, '1초 넘게 붙잡으면 보인다').toBe(false);
    expect(holdNote(ui).textContent).toBe('내 기록을 불러오는 중');
    expect(g.session.clock, '붙잡은 동안 신호등 시계가 돌지 않았다').toBe(clock);
    expect(g.challenge?.opponent).toBeUndefined();
    expect(tower(ui), '붙잡은 동안 「첫 기록」을 띄우지 않는다').not.toContain('첫 기록');

    release();
    let clockRan = false;
    const held = await frames(g, () => !g.targetHold, 300, () => {
      if (g.targetHold && g.session.clock !== clock) clockRan = true;
    }, 5);
    expect(g.targetHold, `프레임 ${held}개 안에 답을 받고 되살려 풀었다`).toBe(false);
    expect(courseAsks(), '「내 기록」 다음에 그 코스 최고를 한 번 받았다').toEqual(['?track=coast&surface=dry']);
    expect(clockRan).toBe(false);
    expect(holdNote(ui).hidden, '풀리면 한 줄이 사라진다').toBe(true);
    const best = a.records.current!.ghosts.slot('coast', 'dry')!.best!;
    expect(needsRebuild(best)).toBe(false);
    expect(g.challenge?.opponent?.lapMs).toBe(fixture.lapMs);
    expect(g.challenge?.opponentEntry).toBe(best);
    expect(g.challenge?.targetUnknown).toBe(false);
    // 반투명한 차가 처음 나온 판: 안내 카드가 신호등을 이어 붙잡는다
    expect(g.introHold).toBe(true);
    expect(localStorage.getItem(KEY), '주행 중에는 사본을 쓰지 않는다').toBeNull();
  });

  it(`「내 기록」은 왔는데 코스 최고(조작 기록)가 합쳐 ${RECORDS_WAIT_MS}ms 안에 오지 않으면 반투명한 차 없이 출발 — 칸 최고 랩은 알아 목표를 모르는 판이 아니고 「첫 기록」 메모도 없다, 답이 늦게 오면 사본에 남는다`, { timeout: 300_000 }, async () => {
    let release!: () => void;
    const answered = new Promise<void>((done) => (release = done));
    const records: MyRecordsAnswer = { ...ME, challenge: [BARE_ROW], race: [] };
    const base = vi.mocked(window.fetch).getMockImplementation()!;
    vi.mocked(window.fetch).mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname !== '/api/records' || (init?.method ?? 'GET') !== 'GET') return base(input, init);
      if (!url.searchParams.has('track')) return new Response(JSON.stringify(records), { status: 200, headers: { 'content-type': 'application/json' } });
      await answered;
      return base(input, init);
    });
    const { a, g, ui } = open(`?mode=challenge&${SAME_CAR}&${COND}&cine=0`);
    await frames(g, () => false, 1);
    void a.sync.sync();
    await frames(g, () => false, 15, undefined, 5);
    expect(courseAsks(), '「내 기록」 다음에 코스 최고를 물었다').toEqual(['?track=coast&surface=dry']);
    expect(g.targetHold, '코스 최고를 기다린다').toBe(true);
    expect(holdNote(ui).hidden, '1초 넘게 붙잡으면 한 줄').toBe(false);
    const n = await frames(g, () => !g.targetHold, RECORDS_WAIT_MS / 100, undefined, 5);
    expect(g.targetHold, `프레임 ${n + 16}개(가짜 시계) 뒤 풀었다`).toBe(false);
    expect((n + 16) * 100).toBeGreaterThanOrEqual(RECORDS_WAIT_MS - 300);
    expect(holdNote(ui).hidden).toBe(true);
    expect(g.challenge?.opponent).toBeUndefined();
    expect(g.challenge?.targetUnknown, '「내 기록」은 받았다').toBe(false);
    expect(g.challenge?.firstRun, '칸 최고가 있다').toBe(false);
    await frames(g, () => (g.challenge?.run.ticks ?? 0) > 0, 200);
    expect(g.challenge!.run.ticks).toBeGreaterThan(0);
    expect(tower(ui)).not.toContain('첫 기록');
    // 주행 중에 늦게 온 답은 사본에 남는다(다음 판부터 — 이 판은 그대로)
    release();
    await vi.waitFor(() => expect(a.records.current!.ghosts.slot('coast', 'dry')!.best!.inputs).toBe(fixture.inputs));
    await frames(g, () => false, 5, undefined, 5);
    expect(g.challenge?.opponent).toBeUndefined();
    expect(tower(ui)).not.toContain('첫 기록');
    expect(courseAsks()).toHaveLength(1);
  });

  it(`답이 ${RECORDS_WAIT_MS}ms(가짜 시계) 안에 오지 않으면 풀고 목표 없이 출발 — 목표를 모르는 판이라 「첫 기록」 메모가 없고, 주행 중에 답이 와도 그대로`, { timeout: 300_000 }, async () => {
    const { a, g, ui, release } = await heldStart();
    const n = await frames(g, () => !g.targetHold, RECORDS_WAIT_MS / 100 + 5, undefined, 5);
    expect(g.targetHold, `프레임 ${n}개(가짜 시계 ${n * 100}ms) 뒤 풀었다`).toBe(false);
    expect(n * 100).toBeGreaterThanOrEqual(RECORDS_WAIT_MS - 300);
    expect(holdNote(ui).hidden, '풀리면 한 줄이 사라진다').toBe(true);
    expect(g.challenge?.opponent).toBeUndefined();
    expect(g.challenge?.targetUnknown).toBe(true);
    // 신호등이 돌아 출발한다(목표 없이) — 타워에 「첫 기록」이 없다
    await frames(g, () => (g.challenge?.run.ticks ?? 0) > 0, 200);
    expect(g.challenge!.run.ticks).toBeGreaterThan(0);
    expect(tower(ui)).not.toContain('첫 기록');
    // 주행 중에 답이 와 사본에 칸 최고가 생겨도 이 판은 그대로(목표도 메모도 바뀌지 않는다)
    release();
    await vi.waitFor(() => expect(a.records.current!.ghosts.slot('coast', 'dry')?.best).toBeDefined());
    await frames(g, () => false, 5, undefined, 5);
    expect(g.challenge?.opponent).toBeUndefined();
    expect(g.challenge?.targetUnknown).toBe(true);
    expect(tower(ui)).not.toContain('첫 기록');

    // 메뉴로 → 쉬는 프레임에 받은 칸 최고를 되살린다 → 같은 차·트랙·날씨로 다시 출발: 묶음은 다시 쓰지만(reset) 새 칸 최고와 겨룬다
    const bundle = g.challenge;
    const copy = a.records.current!.ghosts;
    a.game.showMenu();
    const rebuilt = await frames(g, () => !needsRebuild(copy.slot('coast', 'dry')!.best!), 600, undefined, 5);
    expect(needsRebuild(copy.slot('coast', 'dry')!.best!), `메뉴 프레임 ${rebuilt}개 안에 되살렸다`).toBe(false);
    a.game.beginRace({ ...a.game.setup, kind: 'challenge' });
    await frames(g, () => false, 3, undefined, 5);
    expect(g.challenge, '같은 설정이라 묶음을 다시 쓴다').toBe(bundle);
    expect(g.targetHold, '이미 받았고 되살려 붙잡지 않는다').toBe(false);
    expect(g.challenge?.opponent?.lapMs).toBe(fixture.lapMs);
    expect(g.challenge?.targetUnknown).toBe(false);
    expect(tower(ui)).not.toContain('첫 기록');
  });
});

describe('기록 도전 — 랭킹에서 고른 상대(남의 기록)와 겨룬다', () => {
  /** 랭킹에서 고른 줄: 고정본을 올린 rivalA(해안 마름 — 그 사람의 차는 고정본의 911, 플레이어는 RX-7). */
  const CHOICE: RivalChoice = { trackId: fixture.trackId, surface: fixture.surface as Surface, nickname: 'rivalA', lapMs: fixture.lapMs };
  const ANSWER: RivalAnswer = {
    rival: { rank: 1, nickname: 'rivalA', carId: fixture.carId, assists: fixture.assists as AssistLevel, lapMs: fixture.lapMs, inputs: fixture.inputs },
  };
  const OTHER_CAR = `car=mazda-rx7&${COND}&cine=0`;
  const COURSE = { trackId: CHOICE.trackId, surface: CHOICE.surface };

  /** 상대 받기(GET /api/board?rival=)는 release까지, 코스 최고 받기(내 칸 최고의 조작 기록)는 hangCourse면 releaseCourse까지 붙잡는다. */
  function heldRival(hangCourse = false): { release: () => void; releaseCourse: () => void; asks: () => number } {
    let release!: () => void;
    const answered = new Promise<void>((done) => (release = done));
    let releaseCourse!: () => void;
    const courseAnswered = new Promise<void>((done) => (releaseCourse = done));
    let asks = 0;
    const base = vi.mocked(window.fetch).getMockImplementation()!;
    vi.mocked(window.fetch).mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (hangCourse && url.pathname === '/api/records' && url.searchParams.has('track')) await courseAnswered;
      if (url.pathname !== '/api/board' || !url.searchParams.has('rival')) return base(input, init);
      asks++;
      await answered;
      return new Response(JSON.stringify(ANSWER), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    return { release, releaseCourse, asks: () => asks };
  }
  const ghostLabel = (ui: HTMLElement): string => ui.querySelector('.hud-ghost')?.textContent ?? '';
  const targetLabel = (ui: HTMLElement): string => ui.querySelector('.hud-lap__split.is-best .hud-k')?.textContent ?? '';
  /** 반투명한 차로 보이려 한 차 id들(GhostCar.show 차례 — 다른 차면 그 모델을 받는다). */
  let ghostShow: MockInstance<GhostCar['show']>;
  beforeEach(() => {
    ghostShow = vi.spyOn(GhostCar.prototype, 'show');
  });
  const ghostCars = (): string[] => ghostShow.mock.calls.map(([spec]) => spec.id);

  it('출발할 때 상대가 아직이면 신호등을 붙잡고(내 칸 최고 되살리기는 기다리지 않는다 · 타워 목표는 빈 채 · 1초 넘으면 「상대 기록을 불러오는 중」) 받아 되살리면 풀어 그 상대와 겨룬다 — 안내 카드 없이(본 것으로 적지도 않는다) 이름표·타워는 닉네임, 계정이 바뀌면 상대를 지운다', { timeout: 300_000 }, async () => {
    // 내 해안·마름 칸 최고는 아직 움직임 없는 기록이고 그 조작 기록은 오지 않는다 — 상대 판은 그것을 기다리지 않는다.
    seedFull();
    expect(new GhostStore(localStorage, KEY, new DeferredWriter(() => false)).applyServer([BARE_ROW])).toBe(true);
    const r = heldRival(true);
    const { a, g, ui } = open(`?mode=challenge&${OTHER_CAR}`);
    g.rival.choose(CHOICE);
    expect(r.asks()).toBe(1);
    ghostShow.mockClear(); // 주소로 연 첫 판(상대를 고르기 전)의 반투명한 차는 세지 않는다
    a.game.beginRace({ ...a.game.setup, kind: 'challenge' });
    expect(g.targetHold, '상대를 받는 중이라 붙잡았다').toBe(true);
    const clock = g.session.clock;
    // 1초(가짜 시계 — 열 프레임) 넘게 붙잡으면 신호등 자리에 「상대 기록을 불러오는 중」
    await frames(g, () => false, 11, undefined, 5);
    expect(g.targetHold).toBe(true);
    expect(g.session.clock, '붙잡은 동안 신호등 시계가 돌지 않았다').toBe(clock);
    expect(g.challenge?.opponentName).toBeUndefined();
    expect(holdNote(ui).hidden, '1초 넘게 붙잡으면 보인다').toBe(false);
    expect(holdNote(ui).textContent, '기다리는 것은 상대 기록').toBe(HOLD_NOTE.rival);
    expect(targetHidden(ui), '받는 동안 타워 아래 줄은 비어 있다').toBe(true);

    r.release();
    const held = await frames(g, () => !g.targetHold, 100, undefined, 5);
    expect(g.targetHold, `프레임 ${held}개 안에 받고 되살려 풀었다`).toBe(false);
    expect(holdNote(ui).hidden, '풀리면 한 줄이 사라진다').toBe(true);
    expect(held * 100, '내 칸 최고의 조작 기록(오지 않는다)을 기다리지 않았다').toBeLessThan(RECORDS_WAIT_MS / 4);
    expect(g.rival.view()?.state).toBe('ready');
    expect(budgets.length, '출발 붙잡기 예산으로 되살렸다').toBeGreaterThan(0);
    expect(budgets.every((budget) => budget === START_BUDGET_MS)).toBe(true);
    const c = g.challenge!;
    expect(c.opponentName).toBe('rivalA');
    expect(c.opponentEntry).toBe(g.rival.ready(COURSE)!.entry);
    expect(c.opponentEntry?.carId, '반투명한 차는 그 사람의 차').toBe(fixture.carId);
    expect(c.opponent?.lapMs).toBe(fixture.lapMs);
    expect(needsRebuild(a.records.current!.ghosts.slot('coast', 'dry')!.best!), '내 칸 최고는 아직(기다리지 않았다)').toBe(true);
    expect(g.introHold, '상대 판에는 안내 카드가 없다').toBe(false);
    expect(a.game.introSeen).toBe(false);
    expect(a.save.data.seen.challengeIntro).toBe(false);
    await frames(g, () => false, 2, undefined, 5);
    expect(g.session.clock, '풀리면 신호등 시계가 돈다').toBeGreaterThan(clock);
    expect(ghostLabel(ui)).toBe('rivalA');
    expect(targetLabel(ui)).toBe('rivalA');
    expect(targetHidden(ui), '풀리면 타워 아래 줄에 상대 시각').toBe(false);
    expect(ghostCars(), '반투명한 차는 상대의 차 하나만 받았다').toEqual([fixture.carId]);

    // 로그아웃(계정이 바뀜): 고른 상대를 지운다 — 다음 판은 내 최고 기록과(이름표 · 타워도 돌아온다)
    a.account.clear();
    expect(g.rival.view()).toBeUndefined();
  });

  it(`상대 받기가 붙잡기를 시작한 때부터 ${RECORDS_WAIT_MS}ms(가짜 시계) 안에 끝나지 않으면 내 최고 기록과 출발하고(반투명한 차 · 타워 목표 · 안내 카드는 붙잡는 동안 미뤘다가 풀 때), 받기는 이어져 다음 판(다시 시작)부터 상대`, { timeout: 300_000 }, async () => {
    // 내 칸 최고는 움직임이 있다(seedFull) — 안내 카드를 본 적 없는 저장이라 내 최고 기록과 겨루는 판이면 카드가 뜬다.
    seedFull();
    const r = heldRival();
    const { a, g, ui } = open(`?mode=challenge&${OTHER_CAR}`);
    expect(a.game.introSeen).toBe(false);
    // 주소로 연 첫 판의 내 최고 기록 반투명한 차가 준비된 뒤에 상대를 고른다 — 받는 동안 그 차의 이름표 · 미니맵 고리가 새지 않는지 보려고
    const prepared = await frames(g, () => g.ghostReady, 300, undefined, 10);
    expect(g.ghostReady, `프레임 ${prepared}개 안에 내 최고 기록의 반투명한 차를 준비했다`).toBe(true);
    g.rival.choose(CHOICE);
    ghostShow.mockClear(); // 주소로 연 첫 판(상대를 고르기 전)의 반투명한 차는 세지 않는다
    a.game.beginRace({ ...a.game.setup, kind: 'challenge' });
    expect(g.targetHold).toBe(true);
    expect(g.challenge?.opponent, '받는 동안 판 묶음은 내 최고 기록과 겨루는 상태').toBeDefined();
    // 그래도 화면에는 내 최고 기록을 세우지 않는다: 반투명한 차(모델도 받지 않는다) · 타워 아래 줄 · 일시정지 줄 목표가 비어 있다
    let introShown = 0;
    let shownGhost = 0;
    let shownTag = 0;
    let shownTarget = 0;
    const notes = new Set<string>();
    const n = await frames(g, () => !g.targetHold, RECORDS_WAIT_MS / 100 + 5, () => {
      if (!g.targetHold) return;
      if (g.introHold) introShown++;
      if (ghostShow.mock.calls.length > 0) shownGhost++;
      if (!ui.querySelector<HTMLElement>('.hud-ghost')!.hidden || g.markers.length > g.markerBase) shownTag++;
      if (!targetHidden(ui) || a.game.raceSnapshot()?.targetMs !== undefined) shownTarget++;
      if (!holdNote(ui).hidden) notes.add(holdNote(ui).textContent ?? '');
    }, 5);
    expect(g.targetHold, `프레임 ${n}개(가짜 시계 ${n * 100}ms) 뒤 풀었다`).toBe(false);
    expect(n * 100).toBeGreaterThanOrEqual(RECORDS_WAIT_MS - 300);
    expect(introShown, '상대를 받는 동안은 안내 카드를 미룬다').toBe(0);
    expect(shownGhost, '상대를 받는 동안 내 최고 기록의 반투명한 차를 받지 않는다').toBe(0);
    expect(shownTag, '상대를 받는 동안 이름표 · 미니맵 고리도 없다').toBe(0);
    expect(shownTarget, '상대를 받는 동안 목표 시각을 보이지 않는다').toBe(0);
    expect([...notes], '1초 넘게 붙잡은 동안 「상대 기록을 불러오는 중」만').toEqual([HOLD_NOTE.rival]);
    const mine = a.records.current!.ghosts.slot('coast', 'dry')!.best!;
    expect(g.challenge?.opponentName, '상대 없이').toBeUndefined();
    expect(g.challenge?.opponentEntry).toBe(mine);
    expect(g.introHold, '내 최고 기록과 겨루는 판이라 풀 때 안내 카드').toBe(true);
    g.closeIntro();
    expect(g.introHold).toBe(false);
    expect(a.game.introSeen).toBe(true);
    await frames(g, () => false, 2, undefined, 5);
    expect(ghostLabel(ui)).toBe(MY_BEST_LABEL);
    expect(targetLabel(ui)).toBe('목표');
    expect(targetHidden(ui), '풀리면 내 최고 기록이 목표').toBe(false);
    expect(ghostCars(), '풀 때 내 최고 기록의 차를 받았다').toEqual([mine.carId]);

    // 늦게 온 답은 그 선택에 남는다(이 판은 그대로) → 다시 시작: 곧 되살려 그 상대와
    r.release();
    await vi.waitFor(() => expect(g.rival.view()?.lapMs).toBe(fixture.lapMs));
    await frames(g, () => false, 3, undefined, 5);
    expect(g.challenge?.opponentName).toBeUndefined();
    a.game.restartRace();
    const again = await frames(g, () => !g.targetHold, 100, undefined, 5);
    expect(g.targetHold, `다시 시작한 판은 프레임 ${again}개 안에 상대를 되살려 풀었다`).toBe(false);
    expect(g.challenge?.opponentName).toBe('rivalA');
    expect(g.introHold).toBe(false);
    expect(r.asks(), '같은 선택이라 다시 묻지 않았다').toBe(1);
  });

  it('받는 중에 계정이 바뀌면 앞 계정으로 보낸 요청을 이어받지 않는다 — 같은 상대를 다시 고르면 새로 묻는다', { timeout: 300_000 }, () => {
    const r = heldRival();
    const { a, g } = open(`?mode=challenge&${OTHER_CAR}`);
    g.rival.choose(CHOICE);
    expect(r.asks()).toBe(1);
    a.account.clear();
    expect(g.rival.view()).toBeUndefined();
    a.account.set(ME);
    g.rival.choose(CHOICE);
    expect(r.asks()).toBe(2);
  });

  it('상대를 포기한 뒤 내 칸 최고를 마저 되살리는 동안에도 안내는 「상대 기록을 불러오는 중」 그대로다가 출발한다(글자가 잠깐 바뀌지 않게)', { timeout: 300_000 }, async () => {
    // 내 칸 최고의 조작 기록이 상한 직전에 온다 → 상대를 포기한 때 내 되살리기가 아직이라 조금 더 붙잡는다.
    seedFull();
    expect(new GhostStore(localStorage, KEY, new DeferredWriter(() => false)).applyServer([BARE_ROW])).toBe(true);
    const r = heldRival(true);
    const { a, g, ui } = open(`?mode=challenge&${OTHER_CAR}`);
    g.rival.choose(CHOICE);
    a.game.beginRace({ ...a.game.setup, kind: 'challenge' });
    const notes: string[] = [];
    // 붙잡은 시간(가짜 시계 — 첫 프레임이 0ms)
    let waited = -100;
    let afterGiveUp = 0;
    const n = await frames(g, () => !g.targetHold, RECORDS_WAIT_MS / 100 + 100, () => {
      waited += 100;
      if (waited === RECORDS_WAIT_MS - 200) r.releaseCourse();
      if (!g.targetHold) return;
      if (waited >= RECORDS_WAIT_MS) afterGiveUp++;
      if (!holdNote(ui).hidden && notes.at(-1) !== holdNote(ui).textContent) notes.push(holdNote(ui).textContent ?? '');
    }, 5);
    expect(g.targetHold, `프레임 ${n}개 뒤 풀었다`).toBe(false);
    expect(afterGiveUp, '상대를 포기한 뒤에도 내 되살리기로 더 붙잡았다').toBeGreaterThan(0);
    expect(notes).toEqual([HOLD_NOTE.rival]);
    expect(holdNote(ui).hidden, '풀리면 한 줄이 사라진다').toBe(true);
    expect(g.challenge?.opponentName, '상대 없이').toBeUndefined();
    expect(g.challenge?.opponentEntry, '내 최고 기록과').toBe(a.records.current!.ghosts.slot('coast', 'dry')!.best);
  });

  it('메뉴: 고른 상대는 쉬는 프레임마다 메뉴 예산으로 되살리고 그 프레임엔 내 되살리기를 쉰다 — 되살리는 동안 성능 표본을 재지 않는다', { timeout: 300_000 }, async () => {
    seedFull();
    const r = heldRival();
    r.release();
    const { a, g } = open(`?ai=0&laps=1&${OTHER_CAR}`);
    a.game.showMenu();
    const copy = a.records.current!.ghosts;
    await frames(g, () => g.perfQuiet(), 300, undefined, 20);
    expect(g.perfQuiet()).toBe(true);
    // 내 칸 최고도 되살릴 것이 생긴다 — 상대가 먼저, 한 프레임에 되살리기 하나
    expect(copy.applyServer([BARE_ROW])).toBe(true);
    const rivalFrame = vi.spyOn(RivalGhost.prototype, 'frame');
    g.rival.choose(CHOICE);
    let sampledBusy = 0;
    let both = 0;
    let rivalWorked = 0;
    let advanced = budgets.length;
    let asked = 0;
    const n = await frames(g, () => g.rival.view()?.state === 'ready' && !needsRebuild(copy.slot('coast', 'dry')!.best!), 600, () => {
      // 이 프레임의 되살리기 걸음 수(상대 · 내 것 모두 GhostRebuild.advance)와 상대가 일했는지
      if (budgets.length - advanced > 1) both++;
      advanced = budgets.length;
      if (rivalFrame.mock.results.slice(asked).some((x) => x.value === true)) rivalWorked++;
      asked = rivalFrame.mock.results.length;
      if (g.rival.busy && g.perfQuiet()) sampledBusy++;
    }, 5);
    expect(g.rival.view()?.state, `메뉴 프레임 ${n}개 안에 상대를 되살렸다`).toBe('ready');
    expect(needsRebuild(copy.slot('coast', 'dry')!.best!), '내 칸 최고도').toBe(false);
    expect(rivalWorked, '상대는 쉬는 프레임마다 한 걸음').toBeGreaterThan(1);
    expect(budgets.every((budget) => budget === MENU_BUDGET_MS)).toBe(true);
    expect(both, '한 프레임에 되살리기는 하나(상대가 일한 프레임엔 내 것을 쉰다)').toBe(0);
    expect(sampledBusy, '되살리는 동안 메뉴 성능 표본을 재지 않는다').toBe(0);
  });
});
