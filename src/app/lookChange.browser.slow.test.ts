import type { Scene, Texture, WebGLRenderer } from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { loadCarTemplate } from '../render/car/modelCar';
import { SKY_PHOTO_UNIFORMS } from '../render/env/sky';
import { Game } from './Game';
import { parseLaunchParams } from './launchParams';
import type { Rivals } from './Rivals';

vi.mock('../render/car/modelCar', { spy: true });

/** 한 번 고른 것은 보이는 화면에서 한 번만 바뀐다: 시간대·날씨(하늘·눈·산의 빛이 한 프레임에), 상대 차(직접 만든 차를 거치지 않고), 출발(차가 다 온 뒤에). */
interface Inside {
  scene: Scene;
  renderer: WebGLRenderer;
  pipeline: { render(dt: number): void };
  rivals: Rivals;
  carSwap: { busy: boolean };
  mode: string;
  weather: string;
  sceneUp: boolean;
  trackPreview: { busy: boolean };
  frame(time: number): void;
  applyRace(setup: unknown): void;
  pendingRace?: unknown;
}

let game: Game;
let ui: HTMLElement;
beforeAll(async () => {
  await page.viewport(320, 180);
});
afterEach(() => {
  vi.mocked(loadCarTemplate).mockReset();
  const { renderer: r } = game as unknown as Inside;
  r.dispose();
  r.forceContextLoss();
  r.domElement.remove();
  ui.remove();
});

function menu(query: string): { g: Inside; frame(): Promise<void>; curtain(): string } {
  const canvas = document.createElement('canvas');
  ui = document.createElement('div');
  document.body.append(canvas, ui);
  game = new Game(canvas, ui, parseLaunchParams(`${query}&quality=low&devmodel=1`));
  const g = game as unknown as Inside;
  game.showMenu();
  return {
    g,
    async frame() {
      g.frame(performance.now());
      await new Promise((next) => setTimeout(next, 16));
    },
    curtain: () => ui.querySelector<HTMLElement>('.curtain')!.style.opacity,
  };
}

describe('시간대·날씨 바꾸기', () => {
  it('알프스에서 눈을 고르면 다 받을 때까지 그대로 있다가 하늘·눈·산이 한 프레임에 바뀌고, 뒤늦게 다시 바뀌지 않는다', { timeout: 120_000 }, async () => {
    const { g, frame } = menu('?track=alpine&tod=day&weather=clear');
    while (!g.sceneUp || g.carSwap.busy) await frame();
    await frame();
    const told = vi.fn();
    game.onLoading = told;
    /** 프레임마다의 모습: 날씨 · 하늘 사진(없으면 계산 하늘) · 반사맵(산의 빛이 뒤늦게 오면 다시 굽는다). */
    const seen: { weather: string; sky: Texture | null; baked: Texture | null }[] = [];
    const look = (): void => void seen.push({ weather: g.weather, sky: SKY_PHOTO_UNIFORMS.skyMap.value, baked: g.scene.environment });
    const draws: number[] = [];
    const render = g.pipeline.render.bind(g.pipeline);
    g.pipeline.render = (dt) => {
      draws.push(seen.length);
      render(dt);
    };
    look();
    game.previewConditions('day', 'snow');
    await frame();
    look();
    // 받는 동안은 친구 방에 「불러오는 중」이다(다 오기 전에 준비를 누르지 않게).
    expect(told.mock.lastCall).toEqual([true, undefined]);
    for (let k = 0; k < 3000 && g.weather !== 'snow'; k++) {
      await frame();
      look();
    }
    const changed = seen.length - 1;
    expect(changed).toBeGreaterThan(1);
    // 산의 빛은 받아서 끼우는 데 1초 안팎이다: 뒤늦게 오는 것이 있으면 이 안에 온다.
    for (const until = performance.now() + 4000; performance.now() < until; look()) await frame();
    expect(seen.slice(0, changed).every((s) => s.weather === 'clear' && s.sky === seen[0]!.sky && s.baked === seen[0]!.baked)).toBe(true);
    const after = seen[changed]!;
    expect(after.sky).not.toBeNull();
    expect(after.sky).not.toBe(seen[0]!.sky);
    expect(seen.slice(changed).every((s) => s.weather === 'snow' && s.sky === after.sky && s.baked === after.baked)).toBe(true);
    // 앞 프레임을 읽는 반사(차·젖은 길)까지 그 프레임에 맞도록 바뀐 프레임만 한 번 더 그린다.
    const perFrame = seen.slice(1).map((_, k) => draws.filter((d) => d === k + 1).length);
    expect(perFrame.map((n, k) => (n === 2 ? k + 1 : 0)).filter(Boolean)).toEqual([changed]);
  });

  it('서킷과 날씨를 잇따라 고르면 새 서킷이 처음부터 그 날씨로 열린다', { timeout: 120_000 }, async () => {
    const { g, frame, curtain } = menu('?track=coast&tod=day&weather=clear');
    while (!g.sceneUp) await frame();
    // 가림막 아래에서는 바뀐 프레임도 한 번만 그린다(느린 PC의 무거운 첫 프레임이 두 배로 걸리지 않게). 셰이더를 먼저 만드는 동안에는 한 번도 그리지 않는다.
    const drawn = vi.spyOn(g.pipeline, 'render');
    let most = 0;
    game.previewTrack('city');
    game.previewConditions('day', 'snow');
    const looks = new Set<string>();
    for (let k = 0; k < 3000 && (game.trackId !== 'city' || g.trackPreview.busy); k++) {
      drawn.mockClear();
      await frame();
      most = Math.max(most, drawn.mock.calls.length);
      if (curtain() !== '1') looks.add(`${game.trackId} ${g.weather}`);
    }
    expect(most).toBe(1);
    for (const until = performance.now() + 1500; performance.now() < until; ) await frame();
    looks.add(`${game.trackId} ${g.weather}`);
    expect([...looks]).toEqual(['coast clear', 'city snow']);
  });
});

describe('실사 모델이 늦게 오는 상대 차', () => {
  const RACE = { carId: 'porsche-911-gt3-rs', trackId: 'coast', timeOfDay: 'day', weather: 'clear', laps: 1, opponents: 3 } as const;

  it('메뉴에서는 받는 동안 세우지 않다가 다 정해지면 함께 세우고, 서둘러 출발하면 덮은 채로 기다렸다 출발한다', { timeout: 120_000 }, async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fail: (() => void)[] = [];
    vi.mocked(loadCarTemplate).mockImplementation(() => new Promise((_, no) => fail.push(() => no(new Error('망 오류')))));
    const { g, frame, curtain } = menu('?track=coast&car=porsche-911-gt3-rs&tod=day&weather=clear');
    game.setMenuStage('setup');
    while (!g.sceneUp) await frame();
    await vi.waitFor(() => expect(fail.length).toBeGreaterThan(0));
    await frame();
    const shown = (): number => g.rivals.list.filter((r) => r.view.model.root.visible).length;
    expect([g.rivals.arriving, shown()]).toEqual([true, 0]);

    game.beginRace(RACE);
    for (let k = 0; k < 20; k++) await frame();
    expect([g.mode, curtain()]).toEqual(['menu', '1']);
    // 받지 못하기로 정해지면(그 뒤 다시 물은 것까지) 직접 만든 차로 출발한다.
    for (let k = 0; k < 400 && g.mode === 'menu'; k++) {
      fail.splice(0).forEach((no) => no());
      await frame();
    }
    expect([g.mode, g.rivals.arriving, shown()]).toEqual(['race', false, 3]);
    warn.mockRestore();
  });

  it('기다리는 사이 메뉴로 돌아가거나 다른 판이 시작되면 미뤄 둔 출발은 버린다: 그 판 도중에 끼어들지 않는다', { timeout: 120_000 }, async () => {
    vi.mocked(loadCarTemplate).mockImplementation(() => new Promise(() => undefined));
    const { g, frame } = menu('?track=coast&car=porsche-911-gt3-rs&tod=day&weather=clear');
    while (!g.sceneUp || g.carSwap.busy) await frame();
    game.beginRace(RACE);
    expect([g.mode, g.pendingRace]).toEqual(['menu', RACE]);
    game.showMenu();
    expect(g.pendingRace).toBeUndefined();
    game.beginRace(RACE);
    g.applyRace({ ...RACE, opponents: 0 });
    expect([g.mode, g.pendingRace]).toEqual(['race', undefined]);
  });

  it('기록 도전은 혼자 달린다: 메뉴의 상대 차를 아직 받는 중이어도 기다리지 않고 출발한다', { timeout: 120_000 }, async () => {
    vi.mocked(loadCarTemplate).mockImplementation(() => new Promise(() => undefined));
    const { g, frame } = menu('?track=coast&car=porsche-911-gt3-rs&tod=day&weather=clear');
    while (!g.sceneUp || g.carSwap.busy) await frame();
    expect(g.rivals.arriving).toBe(true);
    // 판을 여는 데까지만 본다(기록 사본은 App이 넣는다).
    const start = vi.spyOn(g, 'applyRace').mockImplementation(() => undefined);
    game.beginRace({ ...RACE, kind: 'challenge' });
    expect(start).toHaveBeenCalledOnce();
    // 상대가 있는 레이스는 기다린다.
    game.beginRace(RACE);
    expect(start).toHaveBeenCalledOnce();
  });
});
