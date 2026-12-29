import { type HemisphereLight, PerspectiveCamera, Scene, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { resolveConditions } from '../../data/conditions';
import { ALPINE_CIRCUIT } from '../../data/tracks/alpine';
import { GLOBAL_UNIFORMS } from '../core/materialPatch';
import { RenderPipeline } from '../core/pipeline';
import { qualitySettings } from '../core/quality';
import { Environment } from './environment';

it('시간대와 날씨를 바꾸면 스스로 빛나는 것(속도선 · 뒤 램프)도 그 조건의 밝기가 된다', () => {
  const scene = new Scene(), low = qualitySettings('low');
  const p = new RenderPipeline(document.createElement('canvas'), scene, new PerspectiveCamera(), low), env = new Environment(scene, p.renderer, low);
  const look = ALPINE_CIRCUIT.look;
  for (const c of [resolveConditions('night', 'rain', look), resolveConditions('day', 'clear', look)]) {
    env.apply(c, p);
    expect(p.speed!.uniforms.get('lineLight')!.value).toBe(c.speedLines);
    expect(GLOBAL_UNIFORMS.uTailLight.value).toEqual(c.tailLight);
  }
  p.dispose();
}, 60_000);

it('번개의 세기를 낮추면 하늘 · 장면 · 화면의 번쩍임이 함께 약해지고, 치는 때는 같다', () => {
  const scene = new Scene(), low = qualitySettings('low'), camera = new PerspectiveCamera();
  const p = new RenderPipeline(document.createElement('canvas'), scene, camera, low), env = new Environment(scene, p.renderer, low);
  const c = resolveConditions('night', 'rain'), focus = new Vector3();
  env.apply(c, p);
  const hemi = scene.children.find((o) => (o as HemisphereLight).isHemisphereLight) as HemisphereLight;
  /** 40초 동안 가장 밝은 번쩍임(화면 · 장면의 빛)과 친 횟수. */
  const storm = (lightning: number) => {
    env.lightning = lightning;
    // 세 번 다 같은 번개가 치게: 치는 때와 잔 깜빡임이 제비뽑기다
    let seed = 7;
    vi.spyOn(Math, 'random').mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
    Object.assign(env, { lightningTimer: 3, flashLevel: 0 });
    let [flash, light, bolts, was] = [0, 0, 0, 0];
    for (let k = 0; k < 2400; k++) {
      env.update(1 / 60, focus, camera);
      if (env.flash > was) bolts++;
      was = env.flash;
      flash = Math.max(flash, env.flash);
      light = Math.max(light, hemi.intensity / c.hemiIntensity - 1);
    }
    return { flash, light, bolts };
  };
  const [full, soft, none] = [storm(1), storm(0.3), storm(0)];
  expect(full.flash).toBeGreaterThan(0.8);
  expect(full.bolts).toBeGreaterThanOrEqual(2);
  expect(soft.bolts).toBe(full.bolts);
  expect(soft.flash / full.flash).toBeCloseTo(0.3, 5);
  expect(soft.light / full.light).toBeCloseTo(0.3, 5);
  expect(none).toEqual({ flash: 0, light: 0, bolts: 0 });
  vi.restoreAllMocks();
  p.dispose();
}, 60_000);
