import { describe, expect, it } from 'vitest';
import { halve, makeRaster, sample, slopeAt, toWorld } from './raster';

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

  it('LV95 → 월드: 원점이 0,0이고 동 = +x, 북 = −z', () => {
    expect(toWorld(2647211.97, 1165171.06)).toEqual([0, 0]);
    const [x, z] = toWorld(2652211.97, 1164171.06);
    expect(x).toBeCloseTo(5000, 6);
    expect(z).toBeCloseTo(1000, 6);
  });
});
