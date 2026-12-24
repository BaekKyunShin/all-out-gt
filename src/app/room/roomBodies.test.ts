import { describe, expect, it } from 'vitest';
import { trackById } from '../../data/tracks';
import type { RoomWorld } from '../../sim/room/roomWorld';
import { roll, turn, worldOn } from '../../sim/room/worldTestKit';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { RoomBodies } from './roomBodies';

const world = (): RoomWorld => {
  const w = worldOn(trackById('proving')!, 2);
  for (const v of w.cars) roll(v, 30);
  return w;
};
const bodiesOf = (w: RoomWorld): RoomBodies => new RoomBodies(w.cars.map((v) => new Vehicle(v.params)), w);
const step = (w: RoomWorld, b: RoomBodies): void => {
  b.keep(w);
  w.step([turn(), turn()]);
  b.step();
  b.place(w);
};

describe('RoomBodies', () => {
  it('고칠 것이 없으면 판의 자리 그대로다', () => {
    const w = world(), b = bodiesOf(w);
    step(w, b);
    expect(b.cars[0]).toMatchObject({ x: w.cars[0]!.x, z: w.cars[0]!.z, speed: w.cars[0]!.speed });
  });

  it('판이 옆으로 1m 달라져도 보이는 차는 튀지 않고 0.2초 뒤 제자리다', () => {
    const before = world(), after = before.copy(), b = bodiesOf(before);
    after.cars[0]!.x += 1;
    const x = b.cars[0]!.x;
    b.shift(before, after);
    b.place(after);
    expect(b.cars[0]!.x).toBeCloseTo(x, 9);
    let most = 0;
    for (let k = 0; k < 24; k++) {
      const was = b.cars[0]!.x - after.cars[0]!.x;
      step(after, b);
      most = Math.max(most, Math.abs(b.cars[0]!.x - after.cars[0]!.x - was));
    }
    expect(b.cars[0]!.x).toBeCloseTo(after.cars[0]!.x, 9);
    expect(most).toBeLessThan(0.1);
    expect(b.jumped.size).toBe(0);
  });

  it('앞 틱의 자리는 그 틱에 보이던 자리다: 메우는 중에도', () => {
    const before = world(), after = before.copy(), b = bodiesOf(before);
    after.cars[0]!.x += 1;
    b.shift(before, after);
    step(after, b);
    const { x, y, z, yaw } = b.cars[0]!;
    b.keep(after);
    expect(b.prev[0]).toEqual({ x, y, z, yaw });
  });

  it('메우는 도중에 또 달라져도 이어진다', () => {
    const one = world(), two = one.copy(), b = bodiesOf(one);
    two.cars[1]!.z += 0.8;
    b.shift(one, two);
    for (let k = 0; k < 10; k++) step(two, b);
    const three = two.copy(), z = b.cars[1]!.z;
    three.cars[1]!.z -= 0.5;
    b.shift(two, three);
    b.place(three);
    expect(b.cars[1]!.z).toBeCloseTo(z, 9);
  });

  it('12m 넘게 달라지면 바로 옮기고, 앞 틱의 자리도 새 자리다', () => {
    const before = world(), after = before.copy(), b = bodiesOf(before);
    after.cars[0]!.x += 20;
    b.shift(before, after);
    b.place(after);
    expect(b.cars[0]!.x).toBe(after.cars[0]!.x);
    expect(b.prev[0]!.x).toBe(after.cars[0]!.x);
    expect([...b.jumped]).toEqual([0]);
  });

  it('방향은 가까운 쪽으로 돈다', () => {
    const before = world(), after = before.copy();
    before.cars[0]!.yaw = Math.PI - 0.1;
    after.cars[0]!.yaw = -Math.PI + 0.1;
    const b = bodiesOf(before);
    b.shift(before, after);
    b.place(after);
    expect(Math.abs(b.cars[0]!.yaw - after.cars[0]!.yaw)).toBeCloseTo(0.2, 9);
  });

  it('판에는 아무것도 되돌려 쓰지 않는다', () => {
    const before = world(), after = before.copy(), b = bodiesOf(before);
    after.cars[0]!.x += 1;
    const print = after.printAll();
    b.shift(before, after);
    b.step();
    b.place(after);
    expect(after.printAll()).toBe(print);
  });
});
