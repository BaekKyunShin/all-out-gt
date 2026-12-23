import { describe, expect, it } from 'vitest';
import { DistanceBook } from './distanceBook';
import { ORDER_TICKS } from './roomOrder';

/** k번째 칸(ORDER_TICKS마다)의 거리가 of(k)인 기록. to칸까지 확정. */
function book(of: (k: number) => number, to: number): DistanceBook {
  const b = new DistanceBook(of(0));
  for (let k = 1; k <= to; k++) b.write(k * ORDER_TICKS, of(k));
  b.settle(to * ORDER_TICKS);
  return b;
}

describe('DistanceBook', () => {
  it('칸 사이는 곧게 잇고, 확정된 뒤로는 마지막 거리에 머문다', () => {
    const b = book((k) => k * 10 - 5, 20);
    expect(b.distanceAt(0)).toBe(-5);
    expect(b.distanceAt(1.5 * ORDER_TICKS)).toBeCloseTo(10);
    expect(b.distanceAt(500 * ORDER_TICKS)).toBe(195);
  });

  it('확정되지 않은 거리는 읽히지 않고, 다시 돌면 덮어쓴다', () => {
    const b = book((k) => k, 5);
    b.write(6 * ORDER_TICKS, 100);
    expect(b.lastTick).toBe(5 * ORDER_TICKS);
    expect(b.distanceAt(6 * ORDER_TICKS)).toBe(5);
    b.write(6 * ORDER_TICKS, 6);
    b.settle(6 * ORDER_TICKS + 3);
    expect(b.distanceAt(6 * ORDER_TICKS)).toBe(6);
  });

  it('ORDER_TICKS의 배수가 아닌 틱은 적지 않는다', () => {
    const b = book((k) => k, 3);
    b.write(3 * ORDER_TICKS + 1, 99);
    b.settle(3 * ORDER_TICKS + 1);
    expect(b.lastTick).toBe(3 * ORDER_TICKS);
  });

  it('뒤로 갔다 다시 와도 처음 지난 틱을 준다', () => {
    const b = book((k) => [0, 10, 20, 10, 20, 30][k]!, 5);
    expect(b.tickAt(15)).toBeCloseTo(1.5 * ORDER_TICKS);
    expect(b.tickAt(0)).toBe(0);
    expect(b.tickAt(-1)).toBeUndefined();
    expect(b.tickAt(31)).toBeUndefined();
  });

  it('그 거리에 못 미쳤던 마지막 틱', () => {
    const b = book((k) => k * 10, 5);
    expect(b.lastBefore(30)).toBe(2 * ORDER_TICKS);
    expect(b.lastBefore(1000)).toBe(5 * ORDER_TICKS);
    expect(b.lastBefore(-5)).toBe(0);
  });

  it('긴 판에서도 자란다', () => {
    const b = book((k) => k, 5000);
    expect(b.distanceAt(5000 * ORDER_TICKS)).toBe(5000);
    expect(b.tickAt(4321)).toBe(4321 * ORDER_TICKS);
  });
});
