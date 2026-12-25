import { describe, expect, it } from 'vitest';
import { makeRaster } from '../../land/bake/raster';
import { skyShare } from './sky';

const N = 201;
const land = (h: (x: number, z: number) => number) => {
  const r = makeRaster(N, N, 1, -100, -100);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) r.data[j * N + i] = h(-100 + i, -100 + j);
  return r;
};

describe('skyShare(하늘이 보이는 몫)', () => {
  it('트인 평지는 1, 트인 곳에 선 벽은 절반이다', () => {
    const flat = land(() => 0);
    expect(skyShare(flat, [0, 0, 0], [0, 1, 0])).toBeCloseTo(1, 1);
    expect(skyShare(land((x) => (x < 0 ? 0 : 30)), [-0.5, 15, 0], [-1, 0, 0])).toBeCloseTo(0.5, 1);
  });

  it('좁은 협곡 바닥은 해석한 값과 5% 안에서 같다', () => {
    // 너비 20m, 양쪽 벽 30m인 긴 골짜기의 한가운데: 몫 = sin(위로 열린 반각) = 10 / √(10² + 30²).
    const canyon = land((x) => (Math.abs(x) < 10 ? 0 : 30));
    expect(Math.abs(skyShare(canyon, [0, 0, 0], [0, 1, 0]) - 10 / Math.hypot(10, 30))).toBeLessThan(0.05);
  });

  it('벽 발치는 벽 위쪽보다 어둡다', () => {
    const canyon = land((x) => (Math.abs(x) < 14 ? 0 : 50));
    const at = (y: number): number => skyShare(canyon, [13.4, y, 0], [-1, 0, 0]);
    expect(at(3)).toBeLessThan(at(25));
    expect(at(25)).toBeLessThan(at(47));
  });
});
