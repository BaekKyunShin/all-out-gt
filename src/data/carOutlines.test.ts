import { describe, expect, it } from 'vitest';
import { CAR_OUTLINES } from './carOutlines';
import { CARS } from './cars';

describe('차체 윤곽', () => {
  it('차 열두 종에 모두 있다', () => {
    expect(Object.keys(CAR_OUTLINES)).toEqual(CARS.map((c) => c.id));
  });

  it.each(CARS.map((c) => [c.id, c] as const))('%s: 볼록하고, 크기가 스펙과 맞고, 모서리가 둥글다', (id, { dims }) => {
    const half = CAR_OUTLINES[id]!, first = half[0]!, last = half.at(-1)!;
    expect([first[1], last[1]]).toEqual([0, 0]);
    expect(Math.abs(first[0]! - last[0]! - dims.length)).toBeLessThan(0.06);
    expect(Math.abs(Math.max(...half.map((p) => p[1]!)) * 2 - dims.width)).toBeLessThan(0.08);
    for (let i = 2; i < half.length; i++) {
      const [a, b, c] = [half[i - 2]!, half[i - 1]!, half[i]!];
      expect((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!)).toBeGreaterThan(0);
    }
    // 네모의 앞 왼쪽 꼭짓점은 비어 있다
    const corner = Math.max(...half.map(([ahead, left]) => ahead! - first[0]! + left! - dims.width / 2));
    expect(corner).toBeLessThan(-0.15);
  });
});
