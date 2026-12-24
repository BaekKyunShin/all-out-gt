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
