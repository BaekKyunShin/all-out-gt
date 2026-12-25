import { describe, expect, it } from 'vitest';
import { makeRaster } from '../../land/bake/raster';
import { Sight } from './sight';

const N = 401;
/** x = 40에 폭 2m · 높이 30m 벽, x > 120은 높이 60m 언덕. */
const h = makeRaster(N, N, 1, -200, -200);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = -200 + i;
  h.data[j * N + i] = x >= 40 && x <= 42 && Math.abs(-200 + j) < 60 ? 30 : x > 120 ? 60 : 0;
}
const PIXEL = 0.001;
const sight = new Sight(h, [{ x: 0, y: 2, z: 0 }, { x: -100, y: 2, z: 0 }], PIXEL);
const west = [-1, 0, 0] as const;
const up = [0, 1, 0] as const;

describe('Sight(코스에서 보이는가 · 화면 한 픽셀의 크기)', () => {
  it('보이는 면: 가장 가까운 눈까지의 거리 × 픽셀 각', () => {
    expect(sight.need([39.6, 10, 0], west)).toBeCloseTo(Math.hypot(39.6, 8) * PIXEL, 6);
    expect(sight.need([-60, 0.1, 0], up)).toBeCloseTo(Math.hypot(40, 1.9) * PIXEL, 6);
  });

  it('얇은 벽(2m) 뒤는 보이지 않고, 벽 위로 넘겨다보이는 언덕은 보인다', () => {
    expect(sight.need([80, 0.1, 0], up)).toBe(Infinity);
    expect(sight.need([120.5, 20, 0], west)).toBe(Infinity);
    // 벽 높이 30m: 눈(0, 2)에서 벽 꼭대기를 지나는 선은 x = 120에서 86m라 언덕(60m)은 가리고, 벽이 끝난 옆(z = 150)은 보인다.
    expect(sight.need([120.5, 40, 150], west)).toBeLessThan(Infinity);
  });

  it('등진 면은 보이지 않는다', () => {
    expect(sight.need([42.4, 10, 0], [1, 0, 0])).toBe(Infinity);
    expect(sight.need([39.6, 10, 0], [1, 0, 0])).toBe(Infinity);
  });
});
