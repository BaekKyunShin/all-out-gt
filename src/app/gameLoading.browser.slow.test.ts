import type { WebGLRenderer } from 'three';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { CARS } from '../data/cars';
import { buildCar } from '../render/car/buildCar';
import { loadModelCar } from '../render/car/modelCar';
import { Game } from './Game';
import { parseLaunchParams } from './launchParams';

vi.mock('../render/car/modelCar', { spy: true });

/** 화면에 세울 차나 트랙을 받는 중인지(Game.onLoading) — 친구 방의 「불러오는 중 62%」. 진짜 차 모델을 받는다. */
let game: Game;
beforeAll(async () => {
  await page.viewport(320, 180);
});
afterEach(() => {
  vi.mocked(loadModelCar).mockReset();
  const r = (game as unknown as { renderer: WebGLRenderer }).renderer;
  r.setAnimationLoop(null);
  r.dispose();
  r.forceContextLoss();
  r.domElement.remove();
});

function make(car: string): Game {
  const canvas = document.createElement('canvas');
  const ui = document.createElement('div');
  document.body.append(canvas, ui);
  return new Game(canvas, ui, parseLaunchParams(`?track=coast&car=${car}&quality=low`));
}

/** 받기를 시험이 몬다: 차마다 진행률을 알리고 끝낸다. */
function heldLoads(): Map<string, { progress: (done: number) => void; finish: () => void }> {
  const loads = new Map<string, { progress: (done: number) => void; finish: () => void }>();
  vi.mocked(loadModelCar).mockImplementation((spec, _fit, paint, onProgress) => new Promise((done) => {
    loads.set(spec.id, { progress: (d) => onProgress?.(d), finish: () => done(buildCar(spec, paint)) });
  }));
  return loads;
}

it('탭이 가려져 프레임이 멈춰 있어도, 받는 만큼과 다 받은 것을 바로 알린다', { timeout: 120_000 }, async () => {
  const loads = heldLoads();
  game = make('mazda-rx7');
  const told = vi.fn();
  game.onLoading = told;
  const { progress, finish } = loads.get('mazda-rx7')!;
  progress(0.4);
  expect(told.mock.lastCall).toEqual([true, 40]);
  finish();
  await vi.waitFor(() => expect(told.mock.lastCall).toEqual([false, undefined]), { timeout: 10_000 });
});

it('다른 차를 고르면 앞 차의 퍼센트를 버린다: 늦게 온 앞 차의 진행률도 듣지 않는다', { timeout: 120_000 }, () => {
  const loads = heldLoads();
  game = make('mazda-rx7');
  const { frame } = game as unknown as { frame(time: number): void };
  const told = vi.fn();
  game.onLoading = told;
  game.showMenu();
  loads.get('mazda-rx7')!.progress(0.8);
  expect(told.mock.lastCall).toEqual([true, 80]);

  const next = CARS.find((c) => c.id !== 'mazda-rx7')!.id;
  game.previewCar(next);
  frame.call(game, performance.now());
  expect(told.mock.lastCall).toEqual([true, undefined]);
  told.mockClear();
  loads.get('mazda-rx7')!.progress(0.9);
  expect(told).not.toHaveBeenCalled();
  loads.get(next)!.progress(0.1);
  expect(told.mock.lastCall).toEqual([true, 10]);
});

it('차를 받는 동안(퍼센트와 함께)과 트랙을 바꾸는 동안 받는 중이고, 다 받으면 아니다', { timeout: 120_000 }, async () => {
  game = make('mazda-rx7');
  let seen: [on: boolean, pct?: number][] = [];
  game.onLoading = (on, pct) => void seen.push(pct === undefined ? [on] : [on, pct]);
  const pcts = (): number[] => seen.flatMap(([, pct]) => pct ?? []);

  game.showMenu();
  game.start();
  await vi.waitFor(() => expect(pcts().length).toBeGreaterThan(0), { timeout: 60_000 });
  await vi.waitFor(() => expect(seen.at(-1)).toEqual([false]), { timeout: 60_000 });
  expect(pcts().at(-1)).toBe(100);
  expect(seen.filter(([on, pct]) => !on && pct !== undefined)).toEqual([]);

  seen = [];
  game.previewTrack('city');
  await vi.waitFor(() => expect(seen).toContainEqual([true]), { timeout: 60_000 });
});
