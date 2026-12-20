import type { Object3D, Scene, WebGLRenderer } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { Game } from './Game';
import { parseLaunchParams } from './launchParams';

interface Inside {
  scene: Scene;
  renderer: WebGLRenderer;
  frame(time: number): void;
  precompile(root: Object3D): Promise<void>;
}

const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

/**
 * Game.start: 다음 프레임(타이틀이 먼저 그려진다)에 장면 전체 셰이더를 뒤에서 컴파일하고(precompile), 다 되면 그리기 고리를 돌린다 — 첫 프레임이 셰이더 링크를
 * 동기로 기다리지 않고, 그사이 주 스레드는 차 모델 받기·풀기를 한다(2026-12-20 측정: 첫 프레임 긴 작업 251 → 100ms, 1×).
 * 바로 달리면 App이 첫 프레임 뒤에 로딩 화면을 걷는다 — 그래서 첫 프레임은 약속(firstFrame)으로 알린다.
 */
describe('Game.start — 첫 프레임 전 장면 미리 컴파일', () => {
  let game: Game;
  beforeAll(async () => {
    await page.viewport(320, 180);
  });
  afterAll(() => {
    (game as unknown as Inside | undefined)?.renderer.setAnimationLoop(null);
  });

  it('장면 컴파일이 끝나기 전에는 그리지 않고, 끝나면 그린 뒤 firstFrame이 풀린다', { timeout: 120_000 }, async () => {
    const canvas = document.createElement('canvas');
    const ui = document.createElement('div');
    document.body.append(canvas, ui);
    game = new Game(canvas, ui, parseLaunchParams('?track=coast&quality=low&devmodel=1'));
    const g = game as unknown as Inside;
    game.showMenu();

    const roots: Object3D[] = [];
    let finish!: () => void;
    const compiled = new Promise<void>((done) => (finish = done));
    g.precompile = (root) => {
      roots.push(root);
      return compiled;
    };
    let frames = 0;
    const draw = g.frame.bind(g);
    g.frame = (t) => {
      frames++;
      draw(t);
    };
    let first = false;
    void game.firstFrame.then(() => (first = true));

    game.start();
    // 컴파일은 다음 프레임에 시작한다(타이틀이 먼저 그려진다).
    expect(roots).toEqual([]);
    await nextFrame();
    expect(roots).toEqual([g.scene]);
    for (let i = 0; i < 4; i++) await nextFrame();
    expect(frames).toBe(0);
    expect(first).toBe(false);

    finish();
    for (let i = 0; i < 4 && !first; i++) await nextFrame();
    expect(first).toBe(true);
    expect(frames).toBeGreaterThanOrEqual(1);
  });
});
