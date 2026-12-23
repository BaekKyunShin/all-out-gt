import type { Scene, WebGLRenderer } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { Game } from './Game';
import { parseLaunchParams } from './launchParams';

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

interface Inside {
  scene: Scene;
  renderer: WebGLRenderer;
  env: { releaseSkies(): void };
  frame(time: number): void;
}

/**
 * 한 프레임씩 직접 그리며 GPU 자원 수가 1초 동안 그대로일 때까지 기다린다(텍스처가 늦게 올라오는 것까지).
 * 그리기 고리(start)를 돌리지 않는다: 같이 도는 다른 브라우저 시험을 느리게 하지 않게 필요한 프레임만 그린다.
 */
async function settle(g: Inside): Promise<{ geometries: number; textures: number }> {
  const r = g.renderer;
  let last = '';
  let still = 0;
  for (let k = 0; k < 60 && still < 4; k++) {
    g.frame(performance.now());
    await wait(250);
    const now = `${r.info.memory.geometries}/${r.info.memory.textures}`;
    still = now === last ? still + 1 : 0;
    last = now;
  }
  return { geometries: r.info.memory.geometries, textures: r.info.memory.textures };
}

describe('Game.setTrack — 실행 중 트랙 바꾸기', () => {
  // 게임 전체를 짓고 그리는 무거운 시험: 작은 화면·낮은 품질로(같이 도는 다른 브라우저 시험이 CPU 렌더러를 나눠 쓴다).
  // 반사 프로브(중간 품질 이상)의 버리기는 reflectionProbe.browser.test.ts가 따로 본다.
  beforeAll(async () => {
    await page.viewport(320, 180);
  });

  it('도심 → 해안 → 도심: 트랙·장면이 바뀌고, 두 번 왕복해도 GPU 자원이 늘지 않는다', { timeout: 300_000 }, async () => {
    const canvas = document.createElement('canvas');
    const ui = document.createElement('div');
    document.body.append(canvas, ui);
    // 차는 직접 만든 모델로(실사 모델을 받는 동안 자원 수가 흔들리지 않게: 개발 모델 경로는 워크트리에 없어 바로 실패한다).
    const game = new Game(canvas, ui, parseLaunchParams('?track=city&quality=low&devmodel=1'));
    const g = game as unknown as Inside;
    game.showMenu();
    // 메뉴는 레이스 설정에서 넘겨 볼 다른 하늘 사진을 뒤에서 조금씩 올린다: 자원 수가 계속 늘어 누수와 섞이므로 멈춘다(낮은 품질은 원래 안 한다).
    g.env.releaseSkies();
    expect(game.trackId).toBe('city');
    expect(document.documentElement.dataset.track).toBe('city');
    const base = await settle(g);

    const swaps: number[] = [];
    for (const id of ['coast', 'city', 'coast', 'city']) {
      const t0 = performance.now();
      game.setTrack(id);
      swaps.push(performance.now() - t0);
      expect(game.trackId).toBe(id);
      expect(document.documentElement.dataset.track).toBe(id);
      expect(g.scene.getObjectByName(`track:${id}`)).toBeDefined();
      expect(g.scene.getObjectByName(`track:${id === 'city' ? 'coast' : 'city'}`)).toBeUndefined();
      await settle(g);
    }
    console.log('[trackswap] ms', swaps.map((t) => Math.round(t)).join(' '));

    const after = await settle(g);
    console.log('[trackswap] memory', base, after);
    expect(after.geometries).toBeGreaterThanOrEqual(base.geometries * 0.95);
    expect(after.geometries).toBeLessThanOrEqual(base.geometries * 1.05);
    expect(after.textures).toBeGreaterThanOrEqual(base.textures * 0.95);
    expect(after.textures).toBeLessThanOrEqual(base.textures * 1.05);
  });

  it('해안 → 알프스 → 해안: 늦게 오는 땅·산까지 붙고, 두 번 왕복해도 GPU 자원이 늘지 않는다', { timeout: 300_000 }, async () => {
    const canvas = document.createElement('canvas');
    const ui = document.createElement('div');
    document.body.append(canvas, ui);
    const game = new Game(canvas, ui, parseLaunchParams('?track=coast&quality=low&devmodel=1'));
    const g = game as unknown as Inside & { sceneReady: Promise<void> };
    game.showMenu();
    g.env.releaseSkies();
    const visit = async (id: string): Promise<{ geometries: number; textures: number }> => {
      game.setTrack(id);
      await g.sceneReady;
      if (id === 'alpine') expect(g.scene.getObjectByName('alpine')!.children.length).toBeGreaterThan(20);
      return settle(g);
    };
    await visit('alpine');
    const coast = await visit('coast');
    const alpine = await visit('alpine');
    for (const [id, base] of [['coast', coast], ['alpine', alpine]] as const) {
      const after = await visit(id);
      console.log('[trackswap] memory', id, base, after);
      expect(Math.abs(after.geometries / base.geometries - 1)).toBeLessThan(0.05);
      expect(Math.abs(after.textures / base.textures - 1)).toBeLessThan(0.05);
    }
  });

  it('같은 트랙·없는 트랙이면 아무것도 하지 않는다', { timeout: 60_000 }, () => {
    const canvas = document.createElement('canvas');
    const ui = document.createElement('div');
    document.body.append(canvas, ui);
    const game = new Game(canvas, ui, parseLaunchParams('?track=coast&quality=low&devmodel=1'));
    const { scene } = game as unknown as Inside;
    game.showMenu();
    const group = scene.getObjectByName('track:coast');
    expect(group).toBeDefined();
    game.setTrack('coast');
    game.setTrack('nowhere');
    expect(game.trackId).toBe('coast');
    expect(scene.getObjectByName('track:coast')).toBe(group);
  });
});
