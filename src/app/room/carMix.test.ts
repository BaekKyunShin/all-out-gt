import { describe, expect, it } from 'vitest';
import { carById } from '../../data/cars';
import { createGhostPose } from '../../sim/race/motionLerp';
import { calibrate } from '../../sim/vehicle/calibrate';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { CarMix, poseBetween } from './carMix';

describe('CarMix — 단단한 차와 반투명한 차', () => {
  it('0.15초에 맞바뀌고, 도중에 되돌아가면 거기서부터 돌아간다', () => {
    const mix = new CarMix(false);
    mix.update(true, 0.075);
    expect(mix.ghost).toBeCloseTo(0.5);
    mix.update(true, 0.1);
    expect(mix.ghost).toBe(1);
    mix.update(false, 0.03);
    expect(mix.ghost).toBeCloseTo(0.8);
    mix.update(false, 0.2);
    expect(mix.ghost).toBe(0);
  });

  it('통과하는 방의 차는 처음부터 반투명하다', () => {
    expect(new CarMix(true).ghost).toBe(1);
  });

  it('멀리 옮겨진 차는 새 자리에서 0.2초에 떠오른다', () => {
    const mix = new CarMix(false);
    mix.update(false, 1 / 60, true);
    expect(mix.rise).toBe(0);
    mix.update(false, 0.1);
    expect(mix.rise).toBeCloseTo(0.5);
    mix.update(false, 0.2);
    expect(mix.rise).toBe(1);
  });

  it('옮겨지는 순간에는 맞바꾸지 않고 바로 그 몸으로 떠오른다: 옛 몸이 새 자리에 비치지 않게', () => {
    const mix = new CarMix(false);
    mix.update(true, 1 / 60, true);
    expect([mix.ghost, mix.rise]).toEqual([1, 0]);
  });
});

describe('poseBetween — 그릴 자세', () => {
  it('앞 틱과 지금 사이를 잇고, 방향은 짧은 쪽으로 돈다', () => {
    const car = new Vehicle(calibrate(carById('porsche-911-gt3-rs')!));
    Object.assign(car, { x: 10, y: 1, z: -4, yaw: -3.1 });
    const p = poseBetween({ x: 8, y: 1, z: -2, yaw: 3.1 }, car, 0.25, createGhostPose());
    expect([p.x, p.y, p.z]).toEqual([8.5, 1, -2.5]);
    expect(p.yaw).toBeCloseTo(3.1 + (Math.PI * 2 - 6.2) * 0.25);
    expect(p.ny).toBeGreaterThan(0.9);
  });
});
