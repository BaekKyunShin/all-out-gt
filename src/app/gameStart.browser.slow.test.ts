import type { Object3D, Scene, WebGLRenderer } from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { CameraTarget, ChaseCamera } from '../render/camera/chase';
import type { CarView } from '../render/car/carView';
import type { Vehicle } from '../sim/vehicle/vehicle';
import { Game } from './Game';
import { parseLaunchParams } from './launchParams';

interface Inside {
  scene: Scene;
  renderer: WebGLRenderer;
  frame(time: number): void;
  drawFrame(time: number): void;
  precompile(root: Object3D): Promise<void>;
}

const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

/**
 * Game.start: 다음 프레임(타이틀이 먼저 그려진다)에 장면 전체 셰이더를 뒤에서 컴파일하고(precompile), 다 되면 그리기 고리를 돌린다 — 첫 프레임이 셰이더 링크를
 * 동기로 기다리지 않고, 그사이 주 스레드는 차 모델 받기·풀기를 한다(2026-12-20 측정: 첫 프레임 긴 작업 251 → 100ms, 1×).
 * 바로 달리면 App이 첫 프레임 뒤에 로딩 화면을 걷는다 — 그래서 첫 프레임은 약속(firstFrame)으로 알린다.
 */
describe('Game.start — 첫 프레임 전 장면 미리 컴파일', () => {
  const games: Game[] = [];
  let game: Game;
  const make = (query = '?track=coast', quality = 'low'): Game => {
    const canvas = document.createElement('canvas');
    const ui = document.createElement('div');
    document.body.append(canvas, ui);
    const g = new Game(canvas, ui, parseLaunchParams(`${query}&quality=${quality}&devmodel=1`));
    games.push(g);
    return g;
  };
  beforeAll(async () => {
    await page.viewport(320, 180);
  });
  // 시험마다 만든 Game을 치운다: 그리기 고리와 GPU 컨텍스트가 남으면 같은 묶음(test:slow)의 다른 시험이 느려져 시간을 넘긴다.
  afterEach(() => {
    for (const g of games.splice(0)) {
      const r = (g as unknown as Inside).renderer;
      r.setAnimationLoop(null);
      r.dispose();
      r.forceContextLoss();
      r.domElement.remove();
    }
  });

  it('장면 컴파일이 끝나기 전에는 그리지 않고, 끝나면 그린 뒤 firstFrame이 풀린다', { timeout: 120_000 }, async () => {
    game = make();
    const g = game as unknown as Inside;
    game.showMenu();

    // 장면 컴파일만 붙잡는다(차 모델·반투명한 차의 미리 컴파일은 원래대로 — 모델이 한 프레임 안에 오면 끼어든다).
    const roots: Object3D[] = [];
    let finish!: () => void;
    const compiled = new Promise<void>((done) => (finish = done));
    const original = g.precompile.bind(g);
    g.precompile = (root) => {
      if (root !== g.scene) return original(root);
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
    // 컴파일은 다음 프레임에 시작한다(곧바로 시작하면 CPU 4배에서 타이틀이 늦게 섰다 — 측정).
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
  /** 렌더러의 compileAsync를 바꿔 넣고 시작해, 고리가 도는지(firstFrame) 본다. 안전장치(settleWithin — 실패·곧바로 던짐은 단위 시험)는 실제 Game.precompile 그대로. */
  async function startWith(compileAsync: () => Promise<unknown>): Promise<{ first: () => boolean; elapsed: () => number }> {
    const g = make();
    const inside = g as unknown as Inside;
    g.showMenu();
    inside.renderer.compileAsync = compileAsync as WebGLRenderer['compileAsync'];
    let first = false;
    const t0 = performance.now();
    let at = 0;
    void g.firstFrame.then(() => {
      first = true;
      at = performance.now() - t0;
    });
    g.start();
    return { first: () => first, elapsed: () => at };
  }

  it('알프스로 바로 달리면 땅과 산이 선 뒤에 첫 프레임을 그리고, 그 전에 누른 키는 출발 전 영상을 건너뛰지 않는다', { timeout: 120_000 }, async () => {
    const g = make('?track=alpine&cine=1&ai=0');
    const inside = g as unknown as Inside & { sceneUp: boolean; mode: string; show: { phase: string } };
    expect([inside.mode, inside.sceneUp, inside.show.phase]).toEqual(['race', false, 'intro']);
    let first = false;
    void g.firstFrame.then(() => (first = true));
    g.start();
    while (!inside.sceneUp) {
      expect(first).toBe(false);
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter' }));
      await new Promise((done) => setTimeout(done, 50));
    }
    await g.firstFrame;
    expect(inside.scene.getObjectByName('near')).toBeDefined();
    expect(inside.show.phase).toBe('intro');
    // 첫 프레임 뒤에는 건너뛸 수 있다.
    await nextFrame();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter' }));
    await vi.waitFor(() => expect(inside.show.phase).not.toBe('intro'), { timeout: 5000 });
  });

  it('차의 셰이더는 그리기 전에 지은 것을 끝까지 쓴다: 달리기 시작한 뒤에도, 서킷을 바꾼 뒤에도 새로 짓지 않는다', { timeout: 180_000 }, async () => {
    // 셰이더는 반사맵의 크기마다 따로다. 배경을 기다리는 동안 온 차를 장면 반사맵으로 지어 두면 프로브의 반사맵으로 바뀐 뒤
    // 그 차가 화면에 드는 순간 다시 짓느라 0.1~0.35초 멈춘다.
    const g = make('?track=proving&ai=0', 'medium');
    const inside = g as unknown as Inside & { probe: { ready: boolean } };
    const carShaders = (): string[] => (inside.renderer.info.programs as unknown as { cacheKey: string }[]).map((p) => p.cacheKey).filter((key) => key.endsWith('apex-car-parts')).sort();
    let before: string[] | undefined;
    const draw = inside.drawFrame.bind(g);
    inside.drawFrame = (t) => {
      before ??= carShaders();
      draw(t);
    };
    g.start();
    await g.firstFrame;
    // 프로브를 먼저 그리되, 그림자맵이 생긴 뒤에 그린다(빈 그림자맵을 읽으면 그 물체가 통째로 안 그려진다).
    expect(inside.renderer.getContext().getError()).toBe(0);
    expect(before!.length).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) await nextFrame();
    expect(inside.probe.ready).toBe(true);
    expect(carShaders()).toEqual(before);
    g.setTrack('coast');
    for (let i = 0; i < 4; i++) await nextFrame();
    expect(carShaders()).toEqual(before);
  });

  it('메뉴에 서 있던 상대 차들이 그대로 출발하고, 판마다 선 차례와 실력만 달라진다', { timeout: 120_000 }, () => {
    const g = make();
    const list = () => (g as unknown as { rivals: { list: { view: CarView; driver: { tag: string }; ai: { pace: number } }[] } }).rivals.list;
    const views = () => list().map((r) => r.view), who = () => list().map((r) => r.driver.tag), paces = () => list().map((r) => r.ai.pace);
    g.showMenu();
    const standing = new Set(views()), names = who(), races: string[] = [], grids: string[] = [];
    for (let i = 0; i < 4; i++) {
      g.restartRace();
      expect(views().every((v) => standing.has(v)), '새로 지은 차가 한 대라도 있으면 출발이 그만큼 멈칫한다').toBe(true);
      expect([...who()].sort()).toEqual([...names].sort());
      races.push(paces().join());
      grids.push(who().join());
    }
    expect(new Set(races).size).toBe(races.length);
    expect(new Set(grids).size).toBeGreaterThan(2);
    g.showMenu();
    expect(views().every((v) => standing.has(v)), '메뉴로 돌아가도 그 차들이다').toBe(true);
    expect([...who()].sort()).toEqual([...names].sort());
  });

  it('주소에 seed가 있으면 상대도 실력도 늘 같다', { timeout: 120_000 }, () => {
    const grid = (g: Game) => (g as unknown as { rivals: { list: { driver: { tag: string }; ai: { pace: number } }[] } }).rivals.list.map((r) => [r.driver.tag, r.ai.pace]);
    const a = make('?track=coast&seed=7'), first = grid(a);
    a.restartRace();
    expect(grid(a)).toEqual(first);
    expect(grid(make('?track=coast&seed=7'))).toEqual(first);
  });

  it('해상도 자동 조절에는 사파리가 흔들리게 적은 시각을 골라서 넣고, 크롬은 적힌 그대로 넣는다(framePace)', { timeout: 120_000 }, () => {
    const fed = (userAgent: string): number[] => {
      const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
      const g = make() as unknown as { drs: { sample(ms: number): boolean }; updateResolution(time: number): number };
      agent.mockRestore();
      const gaps: number[] = [];
      g.drs.sample = (ms) => (gaps.push(ms), false);
      for (const t of [1000, 1019, 1034, 1050]) g.updateResolution(t);
      return gaps;
    };
    expect(fed(navigator.userAgent)).toEqual([19, 15, 16]);
    const safari = fed('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15');
    expect(safari).toHaveLength(3);
    for (const ms of safari) expect(Math.abs(ms - 1000 / 60)).toBeLessThan(0.5);
  });

  it('해상도 자동 조절은 첫 화면을 여는 동안과 서킷을 바꾸는 동안은 보지 않고, 메뉴에서 뒤로 받는 동안은 받는 중으로 본다', { timeout: 120_000 }, () => {
    const g = make();
    const inside = g as unknown as { reveal?: unknown; mode: string; loading: boolean; trackPreview: { busy: boolean }; drs: { sample(ms: number, loading: boolean): boolean }; updateResolution(time: number): number };
    const seen: [ms: number, loading: boolean][] = [];
    inside.drs.sample = (ms, loading) => (seen.push([ms, loading]), false);
    let at = 1000;
    const frame = (): void => void inside.updateResolution((at += 90));
    g.showMenu();
    g.revealFirst();
    frame();
    frame();
    expect(seen).toEqual([]);

    inside.reveal = undefined;
    vi.spyOn(inside.trackPreview, 'busy', 'get').mockReturnValue(true);
    frame();
    expect(seen).toEqual([]);

    vi.spyOn(inside.trackPreview, 'busy', 'get').mockReturnValue(false);
    const loading = vi.spyOn(inside, 'loading', 'get').mockReturnValue(true);
    frame();
    loading.mockReturnValue(false);
    frame();
    // 달리는 중에는 늦게 온 것이 있어도 그대로 본다(정말로 느리면 바로 낮춰야 한다).
    loading.mockReturnValue(true);
    inside.mode = 'race';
    frame();
    expect(seen).toEqual([[90, true], [90, false], [90, false]]);
  });

  it('출발하려는 순간에 확실히 느린지 재 본다(drawsSlowly): 해상도를 맨 아래 단계로 낮춰 그려 보고 되돌린다. 그린 적이 없거나 서킷을 바꾸는 중이면 재지 않는다', { timeout: 120_000 }, () => {
    const g = make();
    const inside = g as unknown as { drawn: boolean; periodMs: number; trackPreview: { busy: boolean }; pipeline: { render(dt: number): void; renderLevel: number; ladder: readonly unknown[] } };
    const { pipeline } = inside, levels: number[] = [];
    let now = 0, frameMs = 50;
    pipeline.render = () => {
      levels.push(pipeline.renderLevel);
      now += frameMs;
    };
    inside.periodMs = 1000 / 60;
    expect(g.drawsSlowly()).toBe(false);
    inside.drawn = true;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const busy = vi.spyOn(inside.trackPreview, 'busy', 'get').mockReturnValue(true);
      expect(g.drawsSlowly()).toBe(false);
      expect(levels).toEqual([]);
      busy.mockRestore();
      expect(g.drawsSlowly()).toBe(true);
      expect([...new Set(levels)]).toEqual([pipeline.ladder.length - 1]);
      expect(pipeline.renderLevel).toBe(0);
      frameMs = 12;
      expect(g.drawsSlowly()).toBe(false);
    } finally {
      clock.mockRestore();
    }
  });

  it('해상도 자동 조절이 물을 때만 한 장 값을 잰다(GPU가 다 그릴 때까지 기다린다). 평소에는 기다리지 않는다', { timeout: 120_000 }, () => {
    const g = make();
    const inside = g as unknown as { drawScene(dt: number): void; renderer: WebGLRenderer; drs: { asking: boolean; cost(ms: number): void } };
    const waited = vi.spyOn(inside.renderer.getContext(), 'readPixels'), cost = vi.spyOn(inside.drs, 'cost');
    inside.drawScene(0);
    expect([waited.mock.calls.length, cost.mock.calls.length]).toEqual([0, 0]);
    vi.spyOn(inside.drs, 'asking', 'get').mockReturnValue(true);
    inside.drawScene(0);
    expect([waited.mock.calls.length, cost.mock.calls.length]).toEqual([1, 1]);
    expect(cost.mock.calls[0]![0]).toBeGreaterThan(0);
  });

  it('컴파일이 끝나지 않아도 시한(2초) 뒤에는 그린다', { timeout: 120_000 }, async () => {
    const r = await startWith(() => new Promise(() => {}));
    await new Promise((done) => setTimeout(done, 1200));
    expect(r.first()).toBe(false);
    await vi.waitFor(() => expect(r.first()).toBe(true), { timeout: 5000 });
    expect(r.elapsed()).toBeGreaterThanOrEqual(1900);
  });

  it('첫 프레임이 던져도 firstFrame은 풀린다(바로 달리면 로딩 화면이 남지 않게)', { timeout: 120_000 }, () => {
    const g = make();
    const inside = g as unknown as Inside;
    inside.drawFrame = () => {
      throw new Error('boom');
    };
    let first = false;
    void g.firstFrame.then(() => (first = true));
    expect(() => inside.frame(0)).toThrow('boom');
    return g.firstFrame.then(() => expect(first).toBe(true));
  });

  it('출발 자리보다 40m 높은 데서 다시 시작해도 카메라가 새 출발 자리의 차 뒤에 바로 선다(길 밑으로 꺼지거나 치솟지 않는다)', { timeout: 120_000 }, () => {
    const g = make() as unknown as {
      vehicle: Vehicle;
      prev: Parameters<CarView['update']>[1];
      carView: CarView;
      chase: ChaseCamera;
      savePrev(): void;
      cameraTarget(): CameraTarget;
      startRace(rivals: number, lineup: []): void;
    };
    // 언덕 서킷의 꼭대기 흉내: 산을 다 짓는 서킷은 이 묶음에 무겁다.
    g.vehicle.y += 40;
    g.savePrev();
    g.carView.update(g.vehicle, g.prev, 1);
    g.chase.snap(g.cameraTarget());
    g.startRace(0, []);
    for (let i = 0; i < 60; i++) {
      g.carView.update(g.vehicle, g.prev, 1);
      g.chase.update(1 / 60, g.cameraTarget());
      const above = g.chase.position.y - g.vehicle.y;
      expect(above, `${i}프레임`).toBeGreaterThan(1.4);
      expect(above, `${i}프레임`).toBeLessThan(2.2);
    }
  });
});
