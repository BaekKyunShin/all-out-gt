import type { PerspectiveCamera, SpotLight, WebGLRenderer } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { Conditions } from '../data/conditions';
import type { RenderPipeline } from '../render/core/pipeline';
import type { Environment } from '../render/env/environment';
import type { Track } from '../sim/track/track';
import type { Vehicle } from '../sim/vehicle/vehicle';
import { Game } from './Game';
import { parseLaunchParams } from './launchParams';
import type { Showtime } from './showtime';
import { STILL_COMFORT } from './speedFeel';

interface Inside {
  renderer: WebGLRenderer;
  camera: PerspectiveCamera;
  /** 추격 카메라: 흔들기 전의 자리와, 흔들림이 지금 어디쯤인가(time). */
  chase: { position: { x: number; y: number; z: number }; time: number };
  track: Track;
  pipeline: RenderPipeline;
  env: Environment;
  vehicle: Vehicle;
  headLights: SpotLight[];
  conditions: Conditions;
  autoDriver: unknown;
  show: Showtime;
  shake: number;
  finishFlash: number;
  sceneUp: boolean;
  snapCameras(): void;
  frame(time: number): void;
}

/** 실제 Game이 달리는 화면에서, 화면 밖의 것(컴퓨터의 설정 · 지금 차의 처지)을 따라 바뀌는 것들. 게임 전체를 한 번만 짓는다. */
describe('달리는 화면', () => {
  let g: Inside, ui: HTMLElement, still = false, now = 0;
  const heard: ((e: MediaQueryListEvent) => void)[] = [];
  /** 컴퓨터의 「움직임 줄이기」를 켜고 끈다. */
  const setStill = (on: boolean): void => {
    still = on;
    for (const f of heard) f({ matches: on } as MediaQueryListEvent);
  };
  /** 한 프레임 = 1/15초(물리가 한 프레임에 따라잡을 수 있는 가장 긴 걸음). GPU가 다 그릴 때까지 기다린다: 밀린 프레임이 쌓이면 끝날 때 몇 분을 붙잡힌다. */
  const frame = (): void => {
    g.frame((now += 1000 / 15));
    const gl = g.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  };

  beforeAll(async () => {
    await page.viewport(320, 180);
    vi.spyOn(window, 'matchMedia').mockImplementation((media) => ({
      media, get matches() { return still && media.includes('reduced-motion'); },
      addEventListener: (_: string, f: (e: MediaQueryListEvent) => void) => void heard.push(f), removeEventListener: () => undefined,
    }) as unknown as MediaQueryList);
    const canvas = document.createElement('canvas');
    ui = document.createElement('div');
    document.body.append(canvas, ui);
    // 맑은 밤: 비가 오면 번개가 제비뽑기로 쳐서 번쩍임을 견줄 수 없다
    g = new Game(canvas, ui, parseLaunchParams('?track=proving&autopilot=1&ai=0&laps=9&tod=night&weather=clear&quality=low&devmodel=1&cine=0')) as unknown as Inside;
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
  });

  it('컴퓨터에서 「움직임 줄이기」를 켜면 흔들림 · 번짐 · 번쩍임이 바로 크게 줄고, 끄면 되돌아온다', { timeout: 60_000 }, () => {
    /** 부딪혀 흔들리고 번쩍이는 채로 시속 216km로 1.2초. 그동안의 가장 센 흔들림(카메라가 제자리에서 벗어난 m) · 번짐 · 번쩍임. */
    const ride = () => {
      const most = { shake: 0, radial: 0, flash: 0 };
      // 직선의 같은 자리 · 같은 떨림에서 시작해야 셋을 견줄 수 있다
      g.vehicle.placeAt(g.track, 40, 0);
      g.snapCameras();
      g.chase.time = 0;
      for (let k = 0; k < 18; k++) {
        g.shake = 1;
        g.finishFlash = 0.16;
        g.vehicle.setSpeed(60);
        frame();
        const { x, y, z } = g.chase.position;
        most.shake = Math.max(most.shake, Math.hypot(g.camera.position.x - x, g.camera.position.y - y, g.camera.position.z - z));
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
    expect(full.radial).toBeGreaterThan(0.3);
    for (const key of ['shake', 'radial', 'flash'] as const) {
      expect.soft(soft[key] / full[key], key).toBeCloseTo(STILL_COMFORT, 1);
      expect.soft(again[key] / full[key], `${key} 되돌아옴`).toBeCloseTo(1, 1);
    }
  });

  it('벽을 코앞에 두면 전조등을 낮춰 벽과 차가 하얗게 타지 않고, 길을 보면 그 프레임에 되돌아온다', { timeout: 30_000 }, () => {
    /** 길 왼쪽 벽에서 gap(m) 떨어져 yaw(길에서 돈 각)로 선 차의 전조등 세기(그 밤의 세기에 견줘). */
    const lamps = (gap: number, yaw: number): number[] => {
      g.vehicle.placeAt(g.track, 40, 0);
      g.vehicle.placeAt(g.track, 40, g.vehicle.q.wallLeft - gap);
      g.vehicle.yaw += yaw;
      frame();
      return g.headLights.map((l) => l.intensity / g.conditions.headlightCd);
    };
    expect(lamps(8, 0)).toEqual([1, 1]);
    for (const k of lamps(2.6, Math.PI / 2)) {
      expect(k).toBeLessThan(0.02);
      expect(k).toBeGreaterThan(0);
    }
    expect(lamps(1.6, 0)).toEqual([1, 1]);
  });

  it('제자리에서 못 나가면 누를 키를, 거꾸로 달리면 WRONG WAY와 함께 보인다. 벗어나면 바로 걷힌다', { timeout: 60_000 }, () => {
    const key = (type: 'keydown' | 'keyup', code: string): boolean => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
    const run = (seconds: number, each?: () => void): void => {
      for (let k = 0; k < seconds * 15; k++) {
        each?.();
        frame();
      }
    };
    /** 조작 안내 판에 보이는 칸(판이 꺼져 있으면 없음)과 가운데 알림. */
    const hint = (): string[] => (ui.querySelector('.ctl-hint.is-on') ? [...ui.querySelectorAll<HTMLElement>('.ctl-hint .keys__item')].filter((i) => i.offsetParent).map((i) => i.textContent!) : []);
    const banner = (): string | null => {
      const el = ui.querySelector<HTMLElement>('.hud-banner')!;
      return el.hidden ? null : el.textContent;
    };
    g.vehicle.placeAt(g.track, 40, 0);
    g.show.t = 11; // 출발 뒤 10초 동안의 조작 안내가 지나간 때
    run(0.1);
    expect(hint()).toEqual([]);

    // 벽에 막힌 것처럼: ↑를 누르는데 제자리
    key('keydown', 'ArrowUp');
    run(3, () => g.vehicle.setSpeed(0));
    expect.soft(hint()).toEqual(['R트랙으로 복귀', '↓후진']);
    expect.soft(banner()).toBeNull();
    run(1);
    expect.soft(hint()).toEqual([]);

    // 돌아서서 달린다
    g.vehicle.yaw += Math.PI;
    g.vehicle.setSpeed(20);
    run(4);
    expect.soft(banner()).toBe('WRONG WAY');
    expect.soft(hint()).toEqual(['R트랙으로 복귀']);
    key('keydown', 'KeyR');
    run(0.1);
    key('keyup', 'KeyR');
    run(0.1);
    expect.soft(banner()).toBeNull();
    expect.soft(hint()).toEqual([]);
    key('keyup', 'ArrowUp');
  });
});
