import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { ACCOUNT_KEY } from '../online/account';
import type { MyChallengeRow, MyRecordsAnswer } from '../online/types';
import { accountKey } from '../save/accountKeys';
import { DeferredWriter } from '../save/deferredWriter';
import { GhostStore, needsRebuild, type GhostEntry } from '../save/ghostStore';
import { bareFixtureEntry } from '../save/ghostTestKit';
import fixture from '../sim/race/lapFixture.json';
import { App } from './App';
import type { ChallengeSession } from './challengeSession';
import { GhostRebuild } from './ghostRebuild';
import { parseLaunchParams } from './launchParams';
import { MENU_BUDGET_MS, START_BUDGET_MS } from './rebuildQueue';

/**
 * 반투명한 차는 필요할 때만 되살린다(계획 Task 2.8)를 실제 게임으로 본다: 서버에서 받아 움직임 없는 칸 최고(고정본 — 해안·마름)가 있는 계정으로
 * 기록 도전을 열면 신호등을 붙잡고 마저 되살린 뒤 그 기록과 겨루고, 메뉴에서는 쉬는 프레임마다 조금씩 되살린다.
 * 되살리지 못한 판(mismatch)은 같은 길에서 목표만 없다 — rebuildQueue.test.ts가 본다(browser-slow 파일들은 한 탭의 메인 스레드를 나눠 써 시험을 늘리면 다른 파일이 느려진다).
 * 게임 전체를 짓는 무거운 시험이라 browser-slow에서 돈다. 그리기 고리(start)를 돌리지 않고 프레임을 직접 넘긴다. /api만 가짜로 답한다.
 */

const ME = { id: 9, nickname: '되살리는사람' };
const KEY = accountKey(ME.id, 'ghosts');
const COND = `track=${fixture.trackId}&tod=day&weather=clear&quality=low&devmodel=1&perfcheck=0`;
/** 플레이어 차 = 기록의 차(게임이 이미 보정해 되살리기 판 짓기가 가볍다). */
const SAME_CAR = `car=${fixture.carId}`;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

interface Inside {
  frame(time: number): void;
  rebuildHold: boolean;
  introHold: boolean;
  challenge?: ChallengeSession;
  session: { phase: string; clock: number };
}

let app: App | undefined;
/** advance 한 번마다 [예산, 걸린 ms]. */
let advances: [number, number][];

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
  advances = [];
  const advance = GhostRebuild.prototype.advance;
  vi.spyOn(GhostRebuild.prototype, 'advance').mockImplementation(function (this: GhostRebuild, budgetMs, now) {
    const t = performance.now();
    const done = advance.call(this, budgetMs, now);
    advances.push([budgetMs, performance.now() - t]);
    return done;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  app = undefined;
  localStorage.clear();
});

/** 계정 사본에 서버 줄로 받은 기록(움직임 없는 칸 최고)을 넣어 둔다. */
function seed(e: GhostEntry): void {
  const row: MyChallengeRow = { sim: e.sim, trackId: e.trackId, surface: e.surface, carId: e.carId, assists: e.assists, lapMs: e.lapMs, date: e.date, inputs: e.inputs };
  expect(new GhostStore(localStorage, KEY, new DeferredWriter(() => false)).applyServer([row])).toBe(true);
}

function open(search: string): { a: App; g: Inside } {
  const canvas = document.createElement('canvas');
  const ui = document.createElement('div');
  document.body.append(canvas, ui);
  app = new App(canvas, ui, parseLaunchParams(search), search);
  return { a: app, g: app.game as unknown as Inside };
}

/** 프레임을 넘긴다(한 프레임 0.1초). each는 프레임마다, until이 참이 되면 멈춘다. 넘긴 프레임 수. */
async function frames(g: Inside, until: () => boolean, max: number, each = (): void => {}): Promise<number> {
  let time = performance.now();
  let k = 0;
  for (; k < max && !until(); k++) {
    time += 100;
    g.frame(time);
    each();
    await wait(0);
  }
  return k;
}

const summary = (list: [number, number][]): string => {
  const [setup, ...rest] = list.map(([, ms]) => ms);
  return `판 짓기 ${setup!.toFixed(1)}ms · 그 뒤 advance ${rest.length}번 가장 긴 한 번 ${Math.max(...rest).toFixed(2)}ms · 합 ${rest.reduce((s, x) => s + x, 0).toFixed(1)}ms`;
};

describe('기록 도전 — 움직임 없는 칸 최고는 필요할 때 되살린다', () => {
  it('메뉴: 쉬는 프레임마다 advance 한 번(예산 3.5ms)으로 되살린다 — 판 짓기도 그 뒤도 50ms 넘는 일이 없다(이 페이지 첫 되살리기 · 다른 차라 판 짓기가 기록의 차를 보정한다)', { timeout: 300_000 }, async () => {
    seed(bareFixtureEntry());
    const { a, g } = open(`?ai=0&laps=1&car=mazda-rx7&${COND}`);
    a.game.showMenu();
    const copy = a.records.current!.ghosts;
    const n = await frames(g, () => !needsRebuild(copy.slot('coast', 'dry')!.best!), 600);
    expect(needsRebuild(copy.slot('coast', 'dry')!.best!), `메뉴 프레임 ${n}개 안에 되살렸다`).toBe(false);
    expect(advances.every(([budget]) => budget === MENU_BUDGET_MS)).toBe(true);
    console.log(`[되살리기 · 메뉴] 프레임 ${n}개 · ${summary(advances)}`);
    const [setup, ...rest] = advances.map(([, ms]) => ms);
    expect(setup).toBeLessThan(50);
    expect(Math.max(...rest)).toBeLessThan(50);
  });

  it('출발할 때 그 칸이 아직이면 신호등을 붙잡고(예산 8ms) 되살린 뒤 그 기록과 겨룬다 — 사본 쓰기는 주행 중이라 미룬다', { timeout: 300_000 }, async () => {
    seed(bareFixtureEntry());
    const { a, g } = open(`?mode=challenge&${SAME_CAR}&${COND}`);
    expect(a.game.raceKind).toBe('challenge');
    expect(g.rebuildHold, '출발 전에 붙잡았다').toBe(true);
    expect(g.challenge?.opponent).toBeUndefined();

    let clockRan = false;
    const held = await frames(g, () => !g.rebuildHold, 200, () => {
      if (g.rebuildHold && g.session.clock > 0) clockRan = true;
    });
    expect(g.rebuildHold, '되살리기가 끝나 풀었다').toBe(false);
    expect(held).toBeGreaterThan(1);
    expect(clockRan, '붙잡은 동안 신호등 시계가 돌지 않았다').toBe(false);
    expect(advances.every(([budget]) => budget === START_BUDGET_MS)).toBe(true);
    console.log(`[되살리기 · 출발 붙잡기] 프레임 ${held}개 · ${summary(advances)}`);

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
