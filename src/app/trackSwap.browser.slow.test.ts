import type { Object3D, Scene, WebGLRenderer } from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { Game } from './Game';
import { parseLaunchParams } from './launchParams';

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

interface Inside {
  scene: Scene;
  renderer: WebGLRenderer;
  env: { releaseSkies(): void };
  frame(time: number): void;
}

/** 화면마다 살아 있는 GPU 버퍼 수. three는 InstancedMesh의 자리·색 버퍼를 지오메트리로 세지 않아 info로는 남는 것이 보이지 않는다. */
const buffers = new WeakMap<WebGL2RenderingContext, number>();

interface Held {
  geometries: number;
  textures: number;
  buffers: number;
}

/**
 * 한 프레임씩 직접 그리며 GPU 자원 수가 1초 동안 그대로일 때까지 기다린다(텍스처가 늦게 올라오는 것까지).
 * 그리기 고리(start)를 돌리지 않는다: 같이 도는 다른 브라우저 시험을 느리게 하지 않게 필요한 프레임만 그린다.
 */
async function settle(g: Inside): Promise<Held> {
  const r = g.renderer;
  const held = (): Held => ({ geometries: r.info.memory.geometries, textures: r.info.memory.textures, buffers: buffers.get(r.getContext() as WebGL2RenderingContext) ?? 0 });
  let last = '';
  let still = 0;
  for (let k = 0; k < 60 && still < 4; k++) {
    g.frame(performance.now());
    await wait(250);
    const now = Object.values(held()).join('/');
    still = now === last ? still + 1 : 0;
    last = now;
  }
  return held();
}

describe('Game.setTrack — 실행 중 트랙 바꾸기', () => {
  // 게임 전체를 짓고 그리는 무거운 시험: 작은 화면·낮은 품질로(같이 도는 다른 브라우저 시험이 CPU 렌더러를 나눠 쓴다).
  // 반사 프로브(중간 품질 이상)의 버리기는 reflectionProbe.browser.test.ts가 따로 본다.
  beforeAll(async () => {
    await page.viewport(320, 180);
    const gl = WebGL2RenderingContext.prototype;
    const { createBuffer, deleteBuffer } = gl;
    gl.createBuffer = function () {
      buffers.set(this, (buffers.get(this) ?? 0) + 1);
      return createBuffer.call(this);
    };
    gl.deleteBuffer = function (b) {
      if (b) buffers.set(this, (buffers.get(this) ?? 0) - 1);
      deleteBuffer.call(this, b);
    };
    return () => Object.assign(gl, { createBuffer, deleteBuffer });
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
    // 버퍼는 하나도 남지 않는다(가로등·관중·나무의 자리 버퍼까지).
    expect(after.buffers).toBeLessThanOrEqual(base.buffers);
  });

  it.each([['알프스', 'alpine'], ['협곡', 'canyon']])('해안 → %s → 해안: 늦게 오는 땅·산까지 붙고, 두 번 왕복해도 GPU 자원이 늘지 않는다', { timeout: 300_000 }, async (_, land) => {
    const canvas = document.createElement('canvas');
    const ui = document.createElement('div');
    document.body.append(canvas, ui);
    const game = new Game(canvas, ui, parseLaunchParams('?track=coast&quality=low&devmodel=1'));
    const g = game as unknown as Inside & { sceneUp: boolean };
    game.showMenu();
    g.env.releaseSkies();
    const visit = async (id: string): Promise<Held> => {
      game.setTrack(id);
      await vi.waitFor(() => expect(g.sceneUp).toBe(true), { timeout: 60_000, interval: 50 });
      if (id === land) expect(g.scene.getObjectByName(land)!.children.length).toBeGreaterThan(20);
      return settle(g);
    };
    await visit(land);
    const coast = await visit('coast');
    const there = await visit(land);
    for (const [id, base] of [['coast', coast], [land, there]] as const) {
      const after = await visit(id);
      console.log('[trackswap] memory', id, base, after);
      expect(Math.abs(after.geometries / base.geometries - 1)).toBeLessThan(0.05);
      expect(Math.abs(after.textures / base.textures - 1)).toBeLessThan(0.05);
      expect(after.buffers).toBeLessThanOrEqual(base.buffers);
    }
    // 받는 도중에 돌아가도 버린 장면에 늦게 붙거나 남는 것이 없다.
    await visit('coast');
    for (const delay of [0, 300]) {
      game.setTrack(land);
      await wait(delay);
      const after = await visit('coast');
      await wait(1000);
      expect(Math.abs(after.geometries / coast.geometries - 1), `${delay}ms`).toBeLessThan(0.05);
      expect(Math.abs((await settle(g)).textures / coast.textures - 1), `${delay}ms`).toBeLessThan(0.05);
    }
  });

  it('협곡의 자료는 장면을 짓기 전에 받기 시작한다: 처음 열 때도, 다른 서킷에서 바꿀 때도(짓는 동안 워커가 먼저 푼다)', { timeout: 120_000 }, () => {
    const real = globalThis.fetch;
    /** 협곡 자료를 물은 때마다: 아직 짓기 전인가. */
    const early: boolean[] = [];
    let before = (): boolean => true;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if (/assets\/canyon\//.test(String(input))) early.push(before());
      return real(input, init);
    });
    try {
      const open = (track: string, ui: HTMLElement): Game => {
        const canvas = document.createElement('canvas');
        document.body.append(canvas, ui);
        return new Game(canvas, ui, parseLaunchParams(`?track=${track}&quality=low&devmodel=1`));
      };
      // 처음: 가림막 같은 화면 부품을 만들기도 전이다(그 뒤에 장면을 짓는다).
      const first = document.createElement('div');
      before = () => first.childElementCount === 0;
      open('canyon', first).showMenu();
      expect(early.length).toBeGreaterThan(5);
      expect(early).not.toContain(false);
      // 바꿀 때: 앞 서킷의 장면을 아직 버리지 않았다.
      const game = open('coast', document.createElement('div'));
      game.showMenu();
      const { scene } = game as unknown as Inside;
      early.length = 0;
      before = () => scene.getObjectByName('track:coast') !== undefined;
      game.setTrack('canyon');
      expect(early.length).toBeGreaterThan(5);
      expect(early).not.toContain(false);
      game.setTrack('coast');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('메뉴에서 협곡을 고르면 가림막이 덮이기 시작할 때 받기 시작하고, 바꾸기 전에 마음을 바꾸면 끊는다', { timeout: 60_000 }, async () => {
    const { game, g, frame } = menuGame('?track=coast');
    const files = () => (g as unknown as { ahead?: { files?: { cut: AbortController } } }).ahead?.files;
    const cover = async () => {
      game.previewTrack('canyon');
      expect(files(), '넘겨 보는 중일 수 있다').toBeUndefined();
      for (let k = 0; k < 600 && !files(); k++) await frame();
      expect(game.trackId).toBe('coast');
      return files()!;
    };
    const dropped = await cover();
    expect(dropped.cut.signal.aborted).toBe(false);
    game.previewTrack('coast');
    await frame();
    expect([dropped.cut.signal.aborted, files()]).toEqual([true, undefined]);
    // 그대로 두면 받던 것을 장면이 넘겨받는다.
    const kept = await cover();
    while (game.trackId !== 'canyon') await frame();
    expect([kept.cut.signal.aborted, files()]).toEqual([false, undefined]);
    game.setTrack('coast');
    expect(kept.cut.signal.aborted).toBe(true);
  });

  /** 늦게 받는 장면을 기다리는 규칙을 보는 게임: 메뉴 배경, 프레임은 시험이 돌린다. */
  function menuGame(query: string): { game: Game; g: Late; frame(): Promise<void>; curtain(): string } {
    const canvas = document.createElement('canvas');
    const ui = document.createElement('div');
    document.body.append(canvas, ui);
    const game = new Game(canvas, ui, parseLaunchParams(`${query}&quality=low&devmodel=1`));
    const g = game as unknown as Late;
    game.showMenu();
    g.env.releaseSkies();
    return {
      game,
      g,
      async frame() {
        g.frame(performance.now());
        await wait(16);
      },
      curtain: () => ui.querySelector<HTMLElement>('.curtain')!.style.opacity,
    };
  }
  type Late = Inside & { sceneUp: boolean; trackScene: object; mode: string; switchTrack(def: unknown): void; trackPreview: { busy: boolean } };
  const RACE = { carId: 'porsche-911-gt3-rs', timeOfDay: 'day', weather: 'clear', laps: 1, opponents: 0 } as const;

  it('메뉴에서 알프스를 고르면 땅과 산이 다 설 때까지 가림막이 걷히지 않고, 선 뒤에 걷힌다', { timeout: 120_000 }, async () => {
    const { game, g, frame, curtain } = menuGame('?track=coast');
    game.previewTrack('alpine');
    let covered = 0;
    for (let k = 0; k < 3000 && (game.trackId !== 'alpine' || g.trackPreview.busy); k++) {
      await frame();
      if (game.trackId !== 'alpine' || g.sceneUp) continue;
      covered++;
      expect(curtain()).toBe('1');
    }
    expect(covered).toBeGreaterThan(5);
    expect(g.scene.getObjectByName('near')).toBeDefined();
    expect(curtain()).toBe('0');
  });

  it('고르자마자 출발하면 다 선 뒤에 레이스를 시작한다(덮인 채로 시네마틱이 흐르지 않는다). 받는 중에 같은 트랙으로 출발해도 같다', { timeout: 120_000 }, async () => {
    const { game, g, frame, curtain } = menuGame('?track=coast');
    game.beginRace({ ...RACE, trackId: 'alpine' });
    const launch = async (): Promise<number> => {
      let waited = 0;
      for (let k = 0; k < 3000 && g.mode === 'menu'; k++) {
        await frame();
        if (g.mode !== 'menu') break;
        waited++;
        expect(curtain()).toBe('1');
      }
      expect([g.mode, g.sceneUp, game.trackId]).toEqual(['race', true, 'alpine']);
      return waited;
    };
    expect(await launch()).toBeGreaterThan(5);
    expect(document.documentElement.dataset.phase).toBe('intro');
    // 메뉴로 돌아와 시간대만 바꿔 바로 출발: 산의 빛이 올 때까지 기다린다.
    game.showMenu();
    await frame();
    game.beginRace({ ...RACE, trackId: 'alpine', timeOfDay: 'night' });
    expect(g.mode).toBe('menu');
    expect(await launch()).toBeGreaterThan(0);
    // 이미 다 섰으면 기다리지 않는다.
    game.showMenu();
    game.beginRace({ ...RACE, trackId: 'alpine', timeOfDay: 'night' });
    expect(g.mode).toBe('race');
  });

  describe('바꾼 서킷의 셰이더는 덮인 채로 먼저 다 만든다: 그리면 한 벌씩 만들며 기다려, 처음 여는 윈도우 PC는 3초 넘게 굳는다', () => {
    /** 장면 전체를 미리 컴파일하는 것만 붙잡는다. */
    function holdCompile(g: Late): { asked: () => number; finish: () => void; drawn: () => number } {
      const inside = g as unknown as { precompile(root: Object3D, ms?: number): Promise<void>; pipeline: { render(dt: number): void } };
      const real = inside.precompile.bind(inside), held: (() => void)[] = [];
      let asked = 0;
      inside.precompile = (root, ms) => {
        if (root !== g.scene) return real(root, ms);
        asked++;
        return new Promise((done) => held.push(done));
      };
      const render = vi.spyOn(inside.pipeline, 'render');
      return { asked: () => asked, finish: () => held.splice(0).forEach((done) => done()), drawn: () => render.mock.calls.splice(0).length };
    }

    it('다 만들 때까지 그리지 않고 가림막도 걷지 않는다. 다 되면 그린 뒤 걷는다', { timeout: 120_000 }, async () => {
      const { game, g, frame, curtain } = menuGame('?track=coast');
      const shaders = holdCompile(g);
      game.previewTrack('city');
      while (game.trackId !== 'city') await frame();
      expect(shaders.asked()).toBe(1);
      while (!g.sceneUp) await frame();
      shaders.drawn();
      for (let k = 0; k < 70; k++) await frame(); // 가림막이 저절로 걷히는 1초보다 길게
      expect([shaders.drawn(), curtain(), g.trackPreview.busy]).toEqual([0, '1', true]);
      shaders.finish();
      for (let k = 0; k < 600 && g.trackPreview.busy; k++) await frame();
      expect(shaders.drawn()).toBeGreaterThan(2);
      expect(curtain()).toBe('0');
    });

    it('고르자마자 출발해도 다 만든 뒤에 레이스가 시작된다', { timeout: 120_000 }, async () => {
      const { game, g, frame } = menuGame('?track=coast');
      const shaders = holdCompile(g);
      game.beginRace({ ...RACE, trackId: 'city' });
      while (game.trackId !== 'city' || !g.sceneUp) await frame();
      for (let k = 0; k < 20; k++) await frame();
      expect(g.mode).toBe('menu');
      shaders.finish();
      await frame();
      await frame();
      expect(g.mode).toBe('race');
    });

    it('만드는 중에 판이 시작되면(친구 방은 기다려 주지 않는다) 아직 다 덮여 있을 때 그린다 — 가림막이 걷히다 말고 굳지 않게', { timeout: 120_000 }, async () => {
      const { game, g, frame, curtain } = menuGame('?track=coast');
      const shaders = holdCompile(g);
      game.previewTrack('city');
      while (game.trackId !== 'city') await frame();
      shaders.drawn();
      await frame();
      expect([shaders.asked(), shaders.drawn(), curtain()]).toEqual([1, 0, '1']);
      (g as unknown as { launch(setup: object): void }).launch({ ...RACE, trackId: 'city' });
      await frame();
      expect([g.mode, shaders.drawn() > 0, curtain()]).toEqual(['race', true, '1']);
    });

    it('덮이지 않은 채 바꾸거나 다 만들기 전에 걷히면 기다리지 않고 바로 그린다(멈춘 그림이 보이지 않게)', { timeout: 120_000 }, async () => {
      const { game, g, frame } = menuGame('?track=coast');
      const shaders = holdCompile(g);
      await frame();
      game.setTrack('city');
      shaders.drawn();
      await frame();
      expect(shaders.asked()).toBe(0);
      expect(shaders.drawn()).toBeGreaterThan(0);
      game.previewTrack('coast');
      while (game.trackId !== 'coast') await frame();
      expect(shaders.asked()).toBe(1);
      (g.trackPreview as unknown as { cancel(): void }).cancel();
      shaders.drawn();
      await frame();
      expect(shaders.drawn()).toBeGreaterThan(0);
    });
  });

  it('자료가 끝내 오지 않아도 17초를 기다린 뒤에는 대신 까는 땅으로 연다', { timeout: 120_000 }, async () => {
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => (/assets\/alps\//.test(String(input)) ? new Promise(() => {}) : real(input, init)));
    try {
      const { game, g, frame, curtain } = menuGame('?track=coast');
      // 기다림은 장면을 짓는 때 시작한다 → 그때부터 잰다(시험은 미리 컴파일하지 않아 앞뒤 첫 프레임이 몇 초씩 걸린다).
      let t0 = Infinity;
      const swap = g.switchTrack.bind(g);
      g.switchTrack = (def) => {
        t0 = performance.now();
        swap(def);
      };
      game.beginRace({ ...RACE, trackId: 'alpine' });
      while (game.trackId !== 'alpine') await frame();
      while (g.mode === 'menu' && performance.now() - t0 < 40_000) await frame();
      const took = performance.now() - t0;
      expect(took).toBeGreaterThan(17_000);
      expect(took).toBeLessThan(26_000);
      expect(g.scene.getObjectByName('spare')).toBeDefined();
      for (let k = 0; k < 90; k++) await frame();
      expect(curtain()).toBe('0');
    } finally {
      vi.unstubAllGlobals();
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

  // GPU 자원을 버려도, 누가 장면을 붙들고 있으면 배열로 100MB쯤이 페이지를 닫을 때까지 남는다(2026-12-27: loadTrack 안에서 만든 상대 차 준비 함수가 맨 처음 장면을).
  it('옛 서킷의 장면은 하나도 붙들려 있지 않다(맨 처음 것도)', { timeout: 120_000 }, async () => {
    const { game, g, frame } = menuGame('?track=city');
    const old: WeakRef<object>[] = [];
    for (const id of ['coast', 'city', 'coast']) {
      while (!g.sceneUp) await frame();
      old.push(new WeakRef(g.trackScene));
      game.setTrack(id);
    }
    while (!g.sceneUp) await frame();
    for (let k = 0; k < 10; k++) await frame();
    await (cdp() as unknown as { send(method: string): Promise<unknown> }).send('HeapProfiler.collectGarbage');
    expect(old.map((ref) => ref.deref() === undefined)).toEqual([true, true, true]);
  });
});
