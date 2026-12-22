import { beforeEach, describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { decodePoses, POSE_RECOVERED, type PoseSample } from '../../online/room/poseCodec';
import { calibrate } from '../../sim/vehicle/calibrate';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { PoseSender } from './poseSender';

const car = new Vehicle(calibrate(CARS[0]!));
let batches: PoseSample[][];
/** 소켓이 받아 주는가. */
let open: boolean;
beforeEach(() => {
  batches = [];
  open = true;
});

const sender = (hz = 10): PoseSender =>
  new PoseSender((bytes) => {
    if (open) batches.push(decodePoses(bytes)!);
    return open;
  }, hz);
/** from 다음 틱부터 to까지 달리고, frame틱마다 화면을 그린다. */
function drive(s: PoseSender, from: number, to: number, frame = 2, recoverAt: number[] = []): void {
  for (let tick = from + 1; tick <= to; tick++) {
    if (recoverAt.includes(tick)) s.recovered();
    s.take(tick, car, tick / 2);
    if (tick % frame === 0 || tick === to) s.flush(tick);
  }
}
const ticks = (): number[][] => batches.map((b) => b.map((s) => s.tick));
const flagged = (): number[] => batches.flat().filter((s) => s.flags & POSE_RECOVERED).map((s) => s.tick);
const eights = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, k) => (from + k) * 8);

describe('PoseSender — 내 차의 자세를 묶어 보낸다', () => {
  it('8틱마다 표본 하나를 떠서 돌려주고, 달린 거리와 자세를 싣는다', () => {
    const s = sender();
    expect(s.take(7, car, 3)).toBeUndefined();
    expect(s.take(8, car, 4.1)).toMatchObject({ tick: 8, distance: Math.fround(4.1), flags: 0, frame: { x: car.x, z: car.z } });
    s.flush(12);
    expect(batches[0]![0]).toMatchObject({ tick: 8, distance: Math.fround(4.1) });
  });

  it.each([[10, 2], [10, 1], [10, 4], [10, 15], [5, 2], [5, 5]])('초당 %i번을 넘지 않고, 화면이 %i틱마다 그려져도 표본을 빠짐없이 한 번씩 보낸다', (hz, frame) => {
    drive(sender(hz), 0, 1200, frame);
    expect(batches.length).toBeLessThanOrEqual(hz * 10);
    expect(batches.length).toBeGreaterThanOrEqual(Math.min(hz, 120 / frame) * 10 - 1);
    expect(ticks().flat()).toEqual(eights(1, 150));
  });

  it('크게 따라잡은 프레임은 가장 새로운 7개만 보낸다. 버린 표본의 복귀 표시는 그다음 표본이 이어받는다', () => {
    drive(sender(), 0, 1200, 1200, [500]);
    expect(ticks()).toEqual([eights(144, 150)]);
    expect(flagged()).toEqual([144 * 8]);
  });

  it('복귀는 그 뒤의 첫 표본에 한 번만 표시한다', () => {
    drive(sender(), 0, 240, 2, [49, 52, 57]);
    expect(flagged()).toEqual([56, 64]);
  });

  it('보내지 못한 묶음은 버리고, 다시 이어지면 그때부터 보낸다. 그사이의 복귀 표시는 잃지 않는다', () => {
    const s = sender();
    drive(s, 0, 120);
    open = false;
    drive(s, 120, 600, 2, [200]);
    open = true;
    drive(s, 600, 720);
    expect(ticks().flat()).toEqual([...eights(1, 15), ...eights(76, 90)]);
    expect(flagged()).toEqual([76 * 8]);
  });

  it('결승 직전에는 때를 기다리지 않고 남은 것을 모두 보낸다', () => {
    const s = sender(5);
    drive(s, 0, 8);
    expect(ticks()).toEqual([]);
    s.flush(8, true);
    s.flush(8, true);
    expect(ticks()).toEqual([[8]]);
  });
});
