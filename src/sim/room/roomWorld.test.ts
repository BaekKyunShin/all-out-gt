import { describe, expect, it } from 'vitest';
import { trackById } from '../../data/tracks';
import { SIM_HZ } from '../step';
import { NO_ASSISTS } from '../vehicle/types';
import { KEY } from './keys';
import { APART, gapOf, type RoomWorld, type Turn } from './roomWorld';
import { putBehind, roll, turn, worldOn } from './worldTestKit';

const COAST = trackById('coast')!, PROVING = trackById('proving')!;
const run = (world: RoomWorld, ticks: number, of: (tick: number) => Turn[]): RoomWorld => {
  for (let k = 0; k < ticks; k++) world.step(of(world.tick));
  return world;
};
/** 앞차(1)는 서서히, 뒤차(0)는 빠르게 — 곧 박는다. */
function chase(bump = true): RoomWorld {
  const world = worldOn(PROVING, 2, 0, { bump });
  roll(world.cars[1]!, 15);
  putBehind(world, 0, 1, 7, 0, 35);
  return world;
}
const pairs = (world: RoomWorld, ticks: number, of: (tick: number) => Turn[]): number => {
  let hits = 0;
  for (let k = 0; k < ticks; k++) world.step(of(world.tick), { pair: () => hits++, wall: () => {} });
  return hits;
};
const free = (): Turn[] => [turn(), turn()];

describe('RoomWorld: 같은 레이스', () => {
  it('사본은 원본과 비트까지 같은 길을 간다(AI와 섹터 기록까지)', () => {
    const world = worldOn(COAST, 2, 3), keys = (t: number): Turn[] => [turn({ keys: KEY.gas | (t % 90 < 20 ? KEY.left : 0) }), turn({ keys: KEY.gas | KEY.boost })];
    run(world, 500, keys);
    const twin = world.copy();
    // 차 · 진행 · 운전자에 새로 생긴 칸이 옮겨지지 않으면 여기서 걸린다
    expect(twin.cars).toEqual(world.cars);
    expect(twin.progress).toEqual(world.progress);
    twin.field.forEach(({ ai }, i) => expect(ai).toEqual(world.field[i]!.ai));
    run(world, 900, keys);
    run(twin, 900, keys);
    expect(twin.printAll()).toBe(world.printAll());
    expect(twin.progress).toEqual(world.progress);
  });

  it('take는 앞서 간 사본을 되돌린다', () => {
    const world = worldOn(COAST, 2, 2), gas = (): Turn[] => [turn({ keys: KEY.gas }), turn({ keys: KEY.gas })], saved = world.copy(), print = saved.printAll();
    run(world, 300, gas);
    world.take(saved);
    expect(world.printAll()).toBe(print);
    expect(world.cars).toEqual(saved.cars);
    expect(world.progress).toEqual(saved.progress);
  });

  it('주행 보조 단계가 다르면 다른 길을 간다 — 그래서 장부에 싣는다', () => {
    const go = (assists: Turn['assists']): number => run(worldOn(COAST, 1), 600, () => [turn({ keys: KEY.gas | KEY.right, assists })]).print(0);
    expect(go(NO_ASSISTS)).not.toBe(go(turn().assists));
  });
});

describe('RoomWorld: 부딪힘', () => {
  it('뒤에서 박으면 앞차가 밀리고 뒤차는 느려진다', () => {
    const world = chase();
    expect(pairs(world, 60, free)).toBeGreaterThan(0);
    expect(world.cars[1]!.speed).toBeGreaterThan(18);
    expect(world.cars[0]!.speed).toBeLessThan(32);
  });

  it('통과 방에서는 사람끼리 서로의 길을 바꾸지 않는다', () => {
    const world = chase(false), alone = chase(false);
    alone.cars[1]!.placeAt(alone.rules.track, alone.cars[1]!.q.s + 500, 0);
    expect(pairs(world, 60, free)).toBe(0);
    run(alone, 60, free);
    expect(world.print(0)).toBe(alone.print(0));
  });

  it('통과 방에서도 AI와는 부딪힌다', () => {
    const world = worldOn(PROVING, 1, 1, { bump: false });
    putBehind(world, 0, 1, 7, 0, 40);
    expect(pairs(world, 60, () => [turn()])).toBeGreaterThan(0);
  });

  it('부딪히는 방에서만 친구 뒤에서 슬립스트림을 받는다', () => {
    const nitro = (bump: boolean): number => {
      const world = worldOn(PROVING, 2, 0, { bump });
      roll(world.cars[1]!, 50);
      putBehind(world, 0, 1, 12, 0, 50);
      for (const v of world.cars) v.nitro = 0;
      return run(world, 60, () => [turn({ keys: KEY.gas }), turn({ keys: KEY.gas })]).cars[0]!.nitro;
    };
    expect(nitro(true)).toBeGreaterThan(0);
    expect(nitro(false)).toBe(0);
  });
});

describe('RoomWorld: 지나가는 때', () => {
  it('조작이 늦은 틱에는 지나간다', () => {
    expect(pairs(chase(), 40, () => [turn(), turn({ late: true })])).toBe(0);
  });

  it('겹친 채 늦음이 풀려도 떨어질 때까지 지나간다', () => {
    const world = chase();
    let overlapped = false;
    for (let k = 0; k < 200; k++) {
      world.step([turn(), turn({ late: world.tick < 24 })], { pair: () => expect(overlapped && gapOf(world.cars[0]!, world.cars[1]!) < -0.5).toBe(false), wall: () => {} });
      overlapped ||= gapOf(world.cars[0]!, world.cars[1]!) < -0.5;
    }
    expect(overlapped).toBe(true);
    expect(gapOf(world.cars[0]!, world.cars[1]!)).toBeGreaterThan(APART);
    expect(world.touches(0, 1)).toBe(true);
  });

  it('복귀하면 3초 동안 지나간다', () => {
    const world = chase();
    const gas = (): Turn[] => [turn({ keys: KEY.gas }), turn()]; // 서 있으면 그 까닭으로도 지나간다
    world.step([turn({ recover: true }), turn()]);
    expect(world.freeAt(0)).toBe(3 * SIM_HZ);
    run(world, 3 * SIM_HZ - 2, gas);
    expect(world.through[0]).toBe(true);
    run(world, 2, gas);
    expect(world.through[0]).toBe(false);
  });

  it('3초 넘게 서 있으면 지나가고, 다시 달리면 0.25초 뒤에 부딪힌다', () => {
    const world = worldOn(PROVING, 2);
    run(world, 3 * SIM_HZ, free);
    expect(world.through[0]).toBe(false);
    run(world, 2, free);
    expect(world.through[0]).toBe(true);
    roll(world.cars[0]!, 20);
    run(world, 20, free);
    expect(world.through[0]).toBe(true);
    run(world, 20, free);
    expect(world.through[0]).toBe(false);
  });

  it('거꾸로 달리는 동안 지나간다', () => {
    const world = worldOn(PROVING, 2);
    roll(world.cars[0]!, -20);
    run(world, 1.6 * SIM_HZ, () => [turn({ keys: KEY.brake }), turn()]);
    expect(world.progress[0]!.wrongWay).toBe(true);
    expect(world.through[0]).toBe(true);
  });

  it('그만둔 차는 끝까지 지나가며 스스로 선다', () => {
    const world = chase();
    world.step([turn({ end: true }), turn()]);
    run(world, 8 * SIM_HZ, () => [turn({ keys: KEY.gas }), turn()]);
    expect(world.done(0)).toBe(true);
    expect(world.freeAt(0)).toBe(Infinity);
    expect(Math.abs(world.cars[0]!.speed)).toBeLessThan(1);
  });

  it('결승하면 기록이 정해지고 그 뒤로 지나간다', () => {
    const world = worldOn(PROVING, 1, 1);
    for (let k = 0; k < 200 * SIM_HZ && world.ms[1] === null; k++) world.step([turn()]);
    expect(world.ms[1]).toBeCloseTo(world.progress[1]!.lastLapMs!, 9);
    expect(world.freeAt(1)).toBe(Infinity);
  });
});

describe('RoomWorld: 조작', () => {
  it('더한 부스트는 1/255 단위이고 가득을 넘지 않는다', () => {
    const world = worldOn(PROVING, 1), v = world.cars[0]!;
    v.nitro = 0.5;
    world.step([turn({ boost: 51 })]);
    expect(v.nitro).toBeCloseTo(0.7, 9);
    world.step([turn({ boost: 255 })]);
    expect(v.nitro).toBe(1);
  });

  it('소식을 모르는 차는 누르던 가속으로 길을 따라간다', () => {
    const world = worldOn(COAST, 1);
    run(world, 6 * SIM_HZ, () => [turn({ keys: KEY.gas | KEY.left, lost: true })]);
    expect(Math.abs(world.cars[0]!.q.lateral)).toBeLessThan(3);
    expect(world.cars[0]!.speed).toBeGreaterThan(20);
  });
});
