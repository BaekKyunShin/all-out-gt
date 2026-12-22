import type { WebGLRenderer } from 'three';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { Game } from './Game';
import { parseLaunchParams } from './launchParams';

/** 화면에 세울 차나 트랙을 받는 중인지(Game.onLoading) — 친구 방의 「불러오는 중 62%」. 진짜 차 모델을 받는다. */
let game: Game;
beforeAll(async () => {
  await page.viewport(320, 180);
});
afterEach(() => {
  const r = (game as unknown as { renderer: WebGLRenderer }).renderer;
  r.setAnimationLoop(null);
  r.dispose();
  r.forceContextLoss();
  r.domElement.remove();
});

it('차를 받는 동안(퍼센트와 함께)과 트랙을 바꾸는 동안 받는 중이고, 다 받으면 아니다', { timeout: 120_000 }, async () => {
  const canvas = document.createElement('canvas');
  const ui = document.createElement('div');
  document.body.append(canvas, ui);
  game = new Game(canvas, ui, parseLaunchParams('?track=coast&car=mazda-rx7&quality=low'));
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
