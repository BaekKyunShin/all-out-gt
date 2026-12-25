import { describe, expect, it } from 'vitest';
import { halve, makeRaster, peakIn, sample, slopeAt } from './raster';

const plane = (a: number, b: number, c: number) => {
  const r = makeRaster(9, 7, 2, -5, 11);
  for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) r.data[j * r.w + i] = a * (r.x0 + i * r.step) + b * (r.z0 + j * r.step) + c;
  return r;
};

describe('raster(격자 자료 읽기)', () => {
  it('x0·z0은 첫 칸의 가운데다 — 칸 가운데에서 그 값을, 사이에서는 두 방향 직선 보간을 돌려준다', () => {
    const r = plane(0.5, -0.25, 3);
    expect(sample(r, -5, 11)).toBeCloseTo(0.5 * -5 - 0.25 * 11 + 3, 6);
    expect(sample(r, 0.7, 14.3)).toBeCloseTo(0.5 * 0.7 - 0.25 * 14.3 + 3, 5);
  });

  it('밖은 가장자리 값', () => {
    const r = plane(1, 0, 0);
    expect(sample(r, -100, 15)).toBeCloseTo(-5, 6);
    expect(sample(r, 100, 15)).toBeCloseTo(-5 + 16, 6);
  });

  it('기울기: 평면이면 어디서나 그 계수', () => {
    const [dx, dz] = slopeAt(plane(0.5, -0.25, 3), 2.2, 15.5, 1);
    expect(dx).toBeCloseTo(0.5, 5);
    expect(dz).toBeCloseTo(-0.25, 5);
  });

  it('halve: 네 칸을 평균하고, 새 칸 가운데도 넷의 가운데로 옮긴다(반 칸 밀리지 않는다)', () => {
    const r = plane(0.5, -0.25, 3);
    const h = halve(r);
    expect([h.w, h.h, h.step, h.x0, h.z0]).toEqual([4, 3, 4, -4, 12]);
    expect(sample(h, 1, 15)).toBeCloseTo(sample(r, 1, 15), 5);
  });

  it('여러 채널', () => {
    const r = makeRaster(2, 2, 1, 0, 0, 3);
    r.data.set([1, 2, 3, 3, 4, 5, 1, 2, 3, 3, 4, 5]);
    expect(sample(r, 0.5, 0.5, 2)).toBeCloseTo(4, 6);
    expect(Array.from(halve(r).data)).toEqual([2, 3, 4]);
  });
});

describe('peakIn(칸 하나를 덮는 촘촘한 격자의 가장 높은 값)', () => {
  const r = makeRaster(8, 6, 0.5, 0.25, 0.25);
  for (let k = 0; k < 48; k++) r.data[k] = k % 8 === 0 ? 100 : k % 8;

  it('그 칸에 든 값 가운데 가장 큰 것', () => {
    // x 1~2, z 0~1(가운데 1.5, 0.5): 셋째·넷째 줄칸.
    expect(peakIn(r, 1.5, 0.5, 1)).toBe(3);
  });

  it('격자 밖에 걸치면 없다: 다음 줄의 첫 칸이 딸려 와 없는 벽이 서지 않는다', () => {
    expect(peakIn(r, 4.5, 1.5, 1)).toBeUndefined();
    expect(peakIn(r, 3.5, 1.5, 1)).toBe(7);
    expect(peakIn(r, -0.5, 1.5, 1)).toBeUndefined();
    expect(peakIn(r, 1.5, 3.5, 1)).toBeUndefined();
  });
});
