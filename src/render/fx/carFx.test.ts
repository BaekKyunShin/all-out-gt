import { type InstancedBufferGeometry, type Mesh, Object3D, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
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
});
