import { type Color, type InstancedBufferGeometry, type Mesh, Object3D, Scene, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { resolveConditions, type TimeOfDay, type Weather } from '../../data/conditions';
import { ALPINE_CIRCUIT } from '../../data/tracks/alpine';
import { CANYON_CIRCUIT } from '../../data/tracks/canyon';
import { calibrate } from '../../sim/vehicle/calibrate';
import { Vehicle } from '../../sim/vehicle/vehicle';
import type { CarModel } from '../car/buildCar';
import { CarFx } from './carFx';
import { SPARKS_MOST } from './sparks';

/** 오르막(앞으로 1m에 slope만큼 오른다)을 +Z로 달리는 차 한 대와 그 이펙트. */
function drive(slope = 0) {
  const scene = new Scene(), fx = new CarFx(scene, 600), v = new Vehicle(calibrate(CARS[0]!));
  const len = Math.hypot(slope, 1);
  v.x = 0;
  v.z = 0;
  v.yaw = 0;
  v.vx = 0;
  v.vz = 40;
  Object.assign(v.q, { nx: 0, ny: 1 / len, nz: -slope / len });
  const model = { root: new Object3D(), wheels: Array.from({ length: 4 }, () => ({ x: 0, y: 0, z: 0, radius: 0.34, width: 0.3 })), exhausts: [] } as unknown as CarModel;
  // 연기·불길 입자 층과는 자리 수로 가른다
  const mesh = (scene.children as Mesh<InstancedBufferGeometry>[]).find((o) => o.geometry?.getAttribute('iPos')?.count === SPARKS_MOST)!;
  return { fx, v, model, mesh, lit: () => mesh.geometry.instanceCount };
}
const hit = { impulse: 7700, slide: 0, x: 0.8, z: 2.2, nx: 0, nz: 1 };

describe('CarFx 불꽃', () => {
  it('부딪힌 프레임에 바로 보이고, 닿지 않으면 뿌리지 않으며, 레이스가 멈춘 뒤에도 끝까지 탄다', () => {
    const { fx, v, model, lit } = drive();
    fx.update(1 / 60, v, model, null, 0);
    expect(lit()).toBe(0);
    fx.update(1 / 60, v, model, hit, 0);
    expect(lit()).toBeGreaterThan(90);
    for (let k = 0; k < 6; k++) fx.settle(1 / 60);
    expect(lit()).toBeGreaterThan(20);
    for (let k = 0; k < 80; k++) fx.settle(1 / 60);
    expect(lit()).toBe(0);
  });

  it('오르막에서도 노면을 따라 튄다', () => {
    const { fx, v, model, mesh, lit } = drive(0.1);
    fx.update(1 / 60, v, model, hit, 0);
    expect(lit()).toBeGreaterThan(90);
    for (let k = 1; k < 25; k++) {
      v.z = (40 * k) / 60;
      fx.update(1 / 60, v, model, null, v.z * 0.1);
      const p = mesh.geometry.getAttribute('iPos').array;
      for (let i = 0; i < lit(); i++) expect(p[i * 4 + 1]!).toBeGreaterThanOrEqual(p[i * 4 + 2]! * 0.1 - 1e-2);
    }
  });
});

describe('CarFx 흙먼지', () => {
  /** 네 바퀴를 한 노면에 올리고 4초(먼지가 다 피어오를 때까지) 달린 뒤, 떠 있는 먼지의 색과 크기. */
  function dusty(surface: 'dirt' | 'asphalt', lateral: number, dust?: Parameters<CarFx['setDust']>[0]) {
    const { fx, v, model } = drive();
    if (dust) fx.setDust(dust);
    for (const w of v.wheels) {
      w.surface = surface;
      w.skid = 0;
    }
    Object.assign(v.q, { lateral, halfWidth: 7 });
    v.speed = 40;
    for (let k = 0; k < 240; k++) fx.update(1 / 60, v, model, null, 0);
    const soft = (fx as unknown as { renderer: { soft: Mesh<InstancedBufferGeometry> } }).renderer.soft.geometry;
    const [col, pos] = [soft.getAttribute('iCol').array, soft.getAttribute('iPos').array];
    return Array.from({ length: soft.instanceCount }, (_, k) => ({ r: col[k * 4]!, g: col[k * 4 + 1]!, b: col[k * 4 + 2]!, size: pos[k * 4 + 3]! }));
  }
  const RED = { color: [0.6, 0.3, 0.18], plume: 1.6, verge: 1.4 } as const;

  it('서킷이 정한 흙색으로 일고, 정하지 않은 서킷은 예전 색 그대로다', () => {
    const plain = dusty('dirt', 9);
    expect(plain.length).toBeGreaterThan(20);
    for (const p of plain) expect([p.r, p.g, p.b].map((v) => +v.toFixed(3))).toEqual([0.55, 0.45, 0.33]);
    const red = dusty('dirt', 9, RED);
    for (const p of red) expect(p.r / p.b).toBeGreaterThan(2.5);
    expect(Math.max(...red.map((p) => p.size))).toBeGreaterThan(Math.max(...plain.map((p) => p.size)) * 1.3);
  });

  it('길 가장자리에 앉은 모래를 밟으면 옅게 일고, 길 가운데에서는 일지 않는다', () => {
    expect(dusty('asphalt', 6.6, RED).length).toBeGreaterThan(5);
    expect(dusty('asphalt', 6.6, RED).length).toBeLessThan(dusty('dirt', 9, RED).length);
    expect(dusty('asphalt', 1, RED)).toHaveLength(0);
    expect(dusty('asphalt', 6.6)).toHaveLength(0);
  });

  it('그 자리의 빛을 받는다: 그늘에서는 어둡고, 노을 볕에서는 붉다. 해를 묻지 않는 서킷은 그대로다', () => {
    /** 먼지가 화면에 내는 색(입자 색 × 연기 밝기)의 평균. */
    const shown = (time: 'day' | 'sunset', sunAt?: () => number): [number, number, number] => {
      const { fx, v, model } = drive();
      fx.apply(resolveConditions(time, 'clear', sunAt ? CANYON_CIRCUIT.look : undefined));
      fx.setDust(RED, { sunAt });
      for (const w of v.wheels) w.surface = 'dirt';
      Object.assign(v.q, { lateral: 9, halfWidth: 7 });
      v.speed = 40;
      for (let k = 0; k < 60; k++) fx.update(1 / 60, v, model, null, 0);
      const soft = (fx as unknown as { renderer: { soft: Mesh<InstancedBufferGeometry, ShaderMaterial> } }).renderer.soft;
      const col = soft.geometry.getAttribute('iCol').array;
      const n = soft.geometry.instanceCount;
      const light = soft.material.uniforms['uLight']!.value as Color;
      return [light.r, light.g, light.b].map((l, c) => (l * Array.from({ length: n }, (_, k) => col[k * 4 + c]!).reduce((a, b) => a + b, 0)) / n) as [number, number, number];
    };
    const [sunny, shade] = [shown('day', () => 1), shown('day', () => 0)];
    expect(sunny[0] / shade[0]).toBeGreaterThan(3);
    expect(sunny[0] / shade[0]).toBeLessThan(6);
    // 볕에서의 밝기는 해를 묻지 않을 때와 비슷하다.
    const plain = shown('day');
    expect(sunny[0] / plain[0]).toBeGreaterThan(0.8);
    expect(sunny[0] / plain[0]).toBeLessThan(1.3);
    const low = shown('sunset', () => 1);
    expect(low[0] / low[2]).toBeGreaterThan((sunny[0] / sunny[2]) * 1.3);
  });
});

describe('CarFx 공기에 뜬 것이 받는 빛(Conditions.air)', () => {
  type Rgb = [number, number, number];
  const y = (c: readonly number[]): number => c[0]! * 0.2126 + c[1]! * 0.7152 + c[2]! * 0.0722;
  type Look = Parameters<typeof resolveConditions>[2];
  /** old = 빛을 켜지 않은 서킷(해안 · 도심). */
  const canyon = CANYON_CIRCUIT.look, alpine = ALPINE_CIRCUIT.look, old: Look = {};

  /** 1초 달리며 뿌린 것이 화면에 내는 색(입자 색 × 층의 밝기)의 평균. what: 미끄러지며 내는 연기 · 빗길 물보라 · 그 안의 미등 빛. */
  function shown(time: TimeOfDay, weather: Weather, look: Look, what: 'smoke' | 'spray' | 'glow', sun = 1, lamp = 0): Rgb {
    const { fx, v, model } = drive();
    fx.setDust(undefined, { sunAt: () => sun, lampAt: () => lamp });
    fx.apply(resolveConditions(time, weather, look));
    for (const w of v.wheels) {
      w.surface = 'asphalt';
      w.skid = what === 'smoke' ? 0.9 : 0;
    }
    Object.assign(v.q, { lateral: 0, halfWidth: 7 });
    v.speed = 40;
    for (let k = 0; k < 60; k++) fx.update(1 / 60, v, model, null, 0);
    const layers = (fx as unknown as { renderer: Record<'soft' | 'glow', Mesh<InstancedBufferGeometry, ShaderMaterial>> }).renderer;
    const layer = layers[what === 'glow' ? 'glow' : 'soft'];
    const col = layer.geometry.getAttribute('iCol').array, n = layer.geometry.instanceCount;
    expect(n).toBeGreaterThan(what === 'glow' ? 0 : 5);
    const light = what === 'glow' ? [1, 1, 1] : (layer.material.uniforms['uLight']!.value as Color).toArray();
    return [0, 1, 2].map((c) => (light[c]! * Array.from({ length: n }, (_, k) => col[k * 4 + c]!).reduce((a, b) => a + b, 0)) / n) as Rgb;
  }

  it.each([['레드 캐니언', canyon], ['알프스', alpine]])('빗길 물보라는 그 시간의 하늘만큼만 밝다(%s): 어두운 길 위에 흰 덩어리로 뜨지 않는다', (_name, look) => {
    for (const t of ['day', 'sunset', 'night'] as const) {
      const sky = y(resolveConditions(t, 'rain', look).fogColor);
      const ratio = y(shown(t, 'rain', look, 'spray')) / sky;
      expect(ratio, t).toBeGreaterThan(0.5);
      expect(ratio, t).toBeLessThan(1.6);
    }
  });

  it('타이어 연기는 절벽의 그늘에서 어둡고, 볕에서는 예전 밝기와 비슷하다', () => {
    const [lit, shade] = [y(shown('day', 'clear', canyon, 'smoke', 1)), y(shown('day', 'clear', canyon, 'smoke', 0))];
    expect(lit / shade).toBeGreaterThan(3);
    const plain = y(shown('day', 'clear', undefined, 'smoke'));
    expect(lit / plain).toBeGreaterThan(0.8);
    expect(lit / plain).toBeLessThan(1.3);
    expect(y(shown('sunset', 'clear', canyon, 'smoke', 0))).toBeLessThan(y(shown('sunset', 'clear', undefined, 'smoke')) * 0.35);
  });

  it('물보라 속의 미등 빛도 어두운 밤에는 그만큼 약하다', () => {
    expect(shown('night', 'rain', canyon, 'glow')[0]).toBeLessThan(shown('night', 'rain', old, 'glow')[0] * 0.35);
  });

  it('투광등 밑에서는 물보라도 그 불빛을 받고, 등을 켜지 않는 낮에는 그대로다', () => {
    const [dark, lit] = [shown('night', 'rain', canyon, 'spray'), shown('night', 'rain', canyon, 'spray', 1, 1)];
    expect(y(lit)).toBeGreaterThan(y(dark) * 5);
    // 등의 색은 조금 누렇다.
    expect(lit[0] / lit[2]).toBeGreaterThan(dark[0] / dark[2]);
    expect(shown('day', 'clear', canyon, 'smoke', 1, 1)).toEqual(shown('day', 'clear', canyon, 'smoke', 1, 0));
  });

  it('물보라와 연기는 바닥 높이를 알아 땅과 만나는 줄이 녹고, 배기 불꽃은 그대로다. 다른 서킷에서는 끈다', () => {
    for (const look of [canyon, alpine, old]) {
      const { fx, v, model } = drive(0.1);
      fx.apply(resolveConditions('night', 'rain', look));
      for (const w of v.wheels) w.surface = 'asphalt';
      Object.assign(v.q, { lateral: 0, halfWidth: 7 });
      v.speed = 40;
      model.root.position.y = 12;
      for (let k = 0; k < 40; k++) fx.update(1 / 60, v, model, null, 12);
      const { soft, glow } = (fx as unknown as { renderer: Record<'soft' | 'glow', Mesh<InstancedBufferGeometry, ShaderMaterial>> }).renderer;
      for (const layer of [soft, glow]) expect(layer.material.uniforms['uMelt']!.value).toBe(look === old ? 0 : 1);
      const floor = soft.geometry.getAttribute('iFloor').array;
      for (let k = 0; k < soft.geometry.instanceCount; k++) {
        // 40m/s로 앞으로 밀리며 오르막(1m에 0.1m)을 따라 바닥도 오른다.
        expect(floor[k]!).toBeGreaterThanOrEqual(12 - 1e-3);
        expect(floor[k]!).toBeLessThan(12 + 40 * 0.1 * 0.7);
      }
    }
  });

  it('눈보라는 눈밭과 같은 빛이다: 노을에도 누렇지 않고, 밤에는 하늘만큼 어둡다', () => {
    const snow = (time: TimeOfDay, look: Look): Rgb => {
      const { fx, v, model } = drive();
      fx.apply(resolveConditions(time, 'snow', look));
      fx.update(1 / 60, v, model, null, 0);
      return (fx as unknown as { snowView: { mesh: Mesh<InstancedBufferGeometry, ShaderMaterial> } }).snowView.mesh.material.uniforms['uLight']!.value.toArray() as Rgb;
    };
    for (const look of [canyon, alpine]) for (const t of ['day', 'sunset', 'night'] as const) {
      const c = resolveConditions(t, 'snow', look);
      const s = snow(t, look);
      expect(y(s) / y(c.fogColor), t).toBeGreaterThan(0.6);
      expect(y(s) / y(c.fogColor), t).toBeLessThan(1.6);
      expect(s[0] / s[2], t).toBeLessThan(1.1);
    }
    // 해안과 도심의 밝기는 그대로다.
    expect(snow('night', old)).toEqual([0.74, 0.65, 0.54]);
    expect(snow('sunset', old)).toEqual([0.76, 0.69, 0.62]);
  });

  it('빛을 정하지 않은 서킷의 연기 · 물보라 · 미등 빛은 예전 그대로다', () => {
    const near = (a: Rgb, b: Rgb): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 5));
    near(shown('night', 'rain', old, 'spray'), [0.28 * 1.05, 0.28 * 1.05 * 1.05 * 1.02, 0.28 * 1.2 * 1.05 * 1.06]);
    near(shown('day', 'clear', undefined, 'smoke'), [0.95 * 0.86, 0.95 * 0.97 * 0.86, 0.95 * 0.95 * 0.88]);
    near(shown('night', 'rain', undefined, 'glow'), [0.42, 0.035, 0.02]);
  });
});
