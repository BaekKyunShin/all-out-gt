import { describe, expect, it } from 'vitest';
import { trackById } from '../../data/tracks';
import type { RoomWorld } from '../../sim/room/roomWorld';
import { roll, turn, worldOn } from '../../sim/room/worldTestKit';
import { RoomNear } from './roomNear';

const DEF = trackById('proving')!;
const STEP = 1 / 120;

/** car를 other와 같은 방향으로 그 뒤 behind(m) · 옆 side(m)에 둔다(트랙이 굽어도 앞차의 축으로 잰다). */
function tail(world: RoomWorld, car: number, other: number, behind: number, side: number, speed: number): void {
  const a = world.cars[car]!, b = world.cars[other]!, fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
  Object.assign(a, { x: b.x - fx * behind + fz * side, z: b.z - fz * behind - fx * side, yaw: b.yaw });
  roll(a, speed);
}
/** 나(0번)와 other만 곧게 달리는 판: other는 시속 100km, 나는 fast(m/s) 더 빠르게. 나머지는 멀리 세워 둔다. */
function chase(world: RoomWorld, other: number, { behind = 12, side = 0, fast = 8 } = {}) {
  world.cars.forEach((v, i) => i > 0 && i !== other && v.placeAt(world.rules.track, world.cars[other]!.q.s + 150 + 20 * i, 0));
  roll(world.cars[other]!, 30);
  tail(world, 0, other, behind, side, 30 + fast);
}
/** 물리 없이 곧게만 민다: 겹침과 거리는 우리가 정한 대로다. */
function glide(world: RoomWorld, near: RoomNear, seconds: number, each: (t: number) => void = () => {}): void {
  for (let t = 0; t < seconds; t += STEP) {
    for (const v of world.cars) {
      v.x += v.vx * STEP;
      v.z += v.vz * STEP;
    }
    each(t);
    near.tick(world);
  }
}

describe('RoomNear — 내 곁의 차', () => {
  it('번호는 AI가 먼저고 친구가 뒤다. 나는 빠진다', () => {
    expect(new RoomNear(worldOn(DEF, 3, 2), 1).cars).toEqual([3, 4, 0, 2]);
  });

  it('통과하는 방에는 친구가 없다(바람도 스침도)', () => {
    const w = worldOn(DEF, 3, 2, { bump: false }), near = new RoomNear(w, 0);
    expect(near.cars).toEqual([3, 4]);
    chase(w, 1);
    near.tick(w);
    expect([near.slip, near.lead]).toEqual([0, -1]);
    near.touch(1); // 없는 차를 알려도 탈이 없다
    glide(w, near, 4);
    expect(near.nearMisses).toEqual([]);
  });

  it.each([['친구', 1, 2], ['AI', 3, 1]])('앞차 바로 뒤에서 바람을 받고 그 앞차를 안다: %s', (_, other, lead) => {
    const w = worldOn(DEF, 2, 2), near = new RoomNear(w, 0);
    chase(w, other, { behind: 8 });
    near.tick(w);
    expect(near.slip).toBeGreaterThan(0.5);
    expect(near.lead).toBe(lead);
    tail(w, 0, other, 40, 0, 38);
    near.tick(w);
    expect([near.slip, near.lead]).toEqual([0, -1]);
  });

  it('둘 뒤에 있으면 더 센 쪽이다', () => {
    const w = worldOn(DEF, 3), near = new RoomNear(w, 0);
    chase(w, 1, { behind: 18 });
    tail(w, 2, 1, 10, 0, 30);
    near.tick(w);
    expect(near.cars[near.lead]).toBe(2);
  });

  it('친구를 스치듯 앞지르면 한 번 알린다', () => {
    const w = worldOn(DEF, 2), near = new RoomNear(w, 0);
    chase(w, 1, { side: 2.6 });
    glide(w, near, 4);
    expect(near.nearMisses).toMatchObject([{ index: 0 }]);
    expect(near.nearMisses[0]!.gap).toBeLessThan(1);
  });

  it('부딪힌 차를 앞질러도 스친 것이 아니다', () => {
    const w = worldOn(DEF, 2), near = new RoomNear(w, 0);
    chase(w, 1, { side: 2.6 });
    glide(w, near, 4, (t) => { if (Math.abs(t - 1.5) < STEP / 2) near.touch(1); });
    expect(near.nearMisses).toEqual([]);
  });

  it('서로 지나가는 차(복귀 3초)는 바람도 스침도 없고, 끝나면 다시 받는다', () => {
    const w = worldOn(DEF, 2), near = new RoomNear(w, 0);
    w.step([turn(), turn({ recover: true })]);
    expect(w.touches(0, 1)).toBe(false);
    chase(w, 1, { behind: 8 });
    near.tick(w);
    expect([near.slip, near.lead]).toEqual([0, -1]);
    chase(w, 1, { side: 2.6 });
    glide(w, near, 4);
    expect(near.nearMisses).toEqual([]);
    for (let k = 0; k < 3 * 120; k++) w.step([turn(), turn()]);
    chase(w, 1, { behind: 8 });
    near.tick(w);
    expect(near.lead).toBe(0);
  });
});
