import { type InstancedBufferGeometry, type Mesh, Object3D, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { resolveConditions, type Weather } from '../../data/conditions';
import { calibrate } from '../../sim/vehicle/calibrate';
import { Vehicle } from '../../sim/vehicle/vehicle';
import type { CarModel } from '../car/buildCar';
import { CarFx } from './carFx';

const model = (): CarModel => ({
  root: new Object3D(),
  wheels: [[0.8, 1.3], [-0.8, 1.3], [0.8, -1.3], [-0.8, -1.3]].map(([x, z]) => ({ x, y: 0, z, radius: 0.34, width: 0.3 })),
  exhausts: [],
}) as unknown as CarModel;

/** 네 바퀴가 다 미끄러지며 30도 옆으로 흐르는 차. */
function drifting(): Vehicle {
  const v = new Vehicle(calibrate(CARS[0]!));
  v.yaw = Math.PI / 6;
  v.vx = 0;
  v.vz = 33;
  v.speed = 28;
  for (const w of v.wheels) w.skid = 1;
  return v;
}

function setup(weather: Weather) {
  const scene = new Scene(), fx = new CarFx(scene, 2600);
  fx.apply(resolveConditions('day', weather));
  const count = (name: string): number => (scene.getObjectByName(name) as Mesh<InstancedBufferGeometry>).geometry.instanceCount;
  // 연기·먼지·물보라 층(가장 먼저 붙는 입자 메시)
  const smoke = (): number => (scene.children[0] as Mesh<InstancedBufferGeometry>).geometry.instanceCount;
  return { fx, snow: () => count('snow-spray'), smoke };
}

describe('CarFx 눈길', () => {
  it('눈길 드리프트는 타이어 연기 대신 눈을 뿜고, 마른 길·빗길은 눈이 없다', () => {
    for (const weather of ['snow', 'clear', 'rain'] as const) {
      const { fx, snow, smoke } = setup(weather), v = drifting(), m = model();
      for (let k = 0; k < 30; k++) fx.update(1 / 60, v, m, null, 0);
      if (weather === 'snow') {
        expect(snow()).toBeGreaterThan(40);
        expect(smoke()).toBe(0);
      } else {
        expect(snow()).toBe(0);
        expect(smoke()).toBeGreaterThan(10);
      }
    }
  });

  it('눈 덮인 길가에서는 흙먼지 대신 눈이 튄다', () => {
    const { fx, snow, smoke } = setup('snow'), v = drifting();
    v.yaw = 0;
    for (const w of v.wheels) Object.assign(w, { skid: 0, surface: 'gravel' });
    const m = model();
    for (let k = 0; k < 30; k++) fx.update(1 / 60, v, m, null, 0);
    expect(snow()).toBeGreaterThan(10);
    expect(smoke()).toBe(0);
  });

  it('가까운 상대 차도 눈을 튀기고, 먼 차는 뿌리지 않는다', () => {
    const seen = (z: number): number => {
      const { fx, snow } = setup('snow'), me = new Vehicle(calibrate(CARS[0]!)), mine = model(), rival = drifting(), theirs = model();
      theirs.root.position.set(0, 0, z);
      for (let k = 0; k < 30; k++) {
        fx.spray(1 / 60, rival, theirs);
        fx.update(1 / 60, me, mine, null, 0);
      }
      return snow();
    };
    expect(seen(30)).toBeGreaterThan(40);
    expect(seen(120)).toBe(0);
  });

  it('메뉴로 나오면 남은 눈이 가라앉고, 날씨를 바꾸면 바로 사라진다', () => {
    const { fx, snow } = setup('snow'), v = drifting(), m = model();
    for (let k = 0; k < 30; k++) fx.update(1 / 60, v, m, null, 0);
    fx.settle(1 / 60);
    expect(snow()).toBeGreaterThan(0);
    fx.apply(resolveConditions('day', 'clear'));
    fx.settle(1 / 60);
    expect(snow()).toBe(0);
  });
});
