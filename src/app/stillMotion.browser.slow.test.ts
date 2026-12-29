import type { PerspectiveCamera, WebGLRenderer } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { ChaseCamera } from '../render/camera/chase';
import type { RenderPipeline } from '../render/core/pipeline';
import type { Environment } from '../render/env/environment';
import type { Vehicle } from '../sim/vehicle/vehicle';
import { Game } from './Game';
import { parseLaunchParams } from './launchParams';
import { STILL_COMFORT } from './speedFeel';

interface Inside {
  renderer: WebGLRenderer;
  camera: PerspectiveCamera;
  chase: ChaseCamera;
  pipeline: RenderPipeline;
  env: Environment;
  vehicle: Vehicle;
  autoDriver: unknown;
  shake: number;
  finishFlash: number;
  sceneUp: boolean;
  frame(time: number): void;
}

/** 실제 Game이 달리는 화면에서, 화면 밖의 것(컴퓨터의 설정)을 따라 바뀌는 것. */
describe('달리는 화면', () => {
  let g: Inside, still = false, now = 0;
  const heard: ((e: MediaQueryListEvent) => void)[] = [];
  /** 컴퓨터의 「움직임 줄이기」를 켜고 끈다. */
  const setStill = (on: boolean): void => {
    still = on;
    for (const f of heard) f({ matches: on } as MediaQueryListEvent);
  };
  /** 한 프레임 = 1/15초(물리가 한 프레임에 따라잡을 수 있는 가장 긴 걸음). */
  const frame = (): void => g.frame((now += 1000 / 15));

  beforeAll(async () => {
    await page.viewport(320, 180);
    vi.spyOn(window, 'matchMedia').mockImplementation((media) => ({
      media, get matches() { return still && media.includes('reduced-motion'); },
      addEventListener: (_: string, f: (e: MediaQueryListEvent) => void) => void heard.push(f), removeEventListener: () => undefined,
    }) as unknown as MediaQueryList);
    const canvas = document.createElement('canvas'), ui = document.createElement('div');
    document.body.append(canvas, ui);
    g = new Game(canvas, ui, parseLaunchParams('?track=proving&autopilot=1&ai=0&laps=9&tod=night&weather=rain&quality=medium&devmodel=1&cine=0')) as unknown as Inside;
    now = performance.now();
    const breathe = () => new Promise<void>((done) => setTimeout(done, 20));
    while (!g.sceneUp) await breathe();
    for (let k = 0; k < 200 && document.documentElement.dataset.phase !== 'race'; k++) {
      frame();
      if (k % 20 === 0) await breathe();
    }
    expect(document.documentElement.dataset.phase).toBe('race');
    for (let k = 0; k < 33; k++) frame(); // 출발의 번쩍임과 킥(2초)이 지나가게
    g.autoDriver = undefined; // 이제부터 사람이 운전한다(AI가 부스트를 켜고 끄면 번짐이 달라진다)
  }, 170_000);

  afterAll(() => {
    g.renderer.setAnimationLoop(null);
    g.renderer.dispose();
    g.renderer.forceContextLoss();
    vi.restoreAllMocks();
  }, 90_000); // GPU가 바쁘면 밀린 프레임을 다 그린 뒤에야 놓아준다

  it('컴퓨터에서 「움직임 줄이기」를 켜면 흔들림 · 번짐 · 번쩍임이 바로 크게 줄고, 끄면 되돌아온다', { timeout: 60_000 }, () => {
    /** 부딪혀 흔들리고 번쩍이는 채로 시속 216km로 1.2초. 그동안의 가장 센 흔들림(카메라가 제자리에서 벗어난 m) · 번짐 · 번쩍임. */
    const ride = () => {
      const most = { shake: 0, blur: 0, radial: 0, flash: 0 };
      for (let k = 0; k < 18; k++) {
        g.shake = 1;
        g.finishFlash = 0.16;
        g.vehicle.setSpeed(60);
        frame();
        const { x, y, z } = g.chase.position;
        most.shake = Math.max(most.shake, Math.hypot(g.camera.position.x - x, g.camera.position.y - y, g.camera.position.z - z));
        most.blur = Math.max(most.blur, g.pipeline.motionBlur!.strength);
        most.radial = Math.max(most.radial, g.pipeline.speed!.uniforms.get('strength')!.value as number);
        most.flash = Math.max(most.flash, (g.pipeline.finish.uniforms.get('flash')!.value as { x: number }).x);
      }
      return most;
    };
    const full = ride();
    setStill(true);
    const soft = ride();
    expect.soft(g.env.lightning).toBe(STILL_COMFORT);
    setStill(false);
    const again = ride();
    expect.soft(g.env.lightning).toBe(1);

    expect(full.shake).toBeGreaterThan(0.03);
    expect(full.blur).toBeGreaterThan(0.5);
    for (const key of ['shake', 'blur', 'radial', 'flash'] as const) {
      expect.soft(soft[key] / full[key], key).toBeGreaterThan(STILL_COMFORT * 0.6);
      expect.soft(soft[key] / full[key], key).toBeLessThan(STILL_COMFORT * 1.4);
      expect.soft(again[key] / full[key], `${key} 되돌아옴`).toBeGreaterThan(0.7);
    }
  });
});
