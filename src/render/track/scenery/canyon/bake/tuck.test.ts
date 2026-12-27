import { describe, expect, it } from 'vitest';
import { makeRaster, sample } from '../../land/bake/raster';
import { isosurface } from './isosurface';
import { normalsOf } from './reduce';
import { pokes, tuck } from './tuck';

/** 비탈진 땅에 길 자리(폭 12m)를 3m 파고, 옆에 40m 벽을 세운 것. */
const N = 256;
const h = makeRaster(N, N, 0.5, -64, -64);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const [x, z] = [-64 + i * 0.5, -64 + j * 0.5];
  h.data[j * N + i] = 4 * Math.sin(z / 9) + x * 0.1 + (Math.abs(x + 20) < 6 ? -3 : 0) + (x > 20 + 3 * Math.sin(z / 5) ? 40 : 0);
}
const low = makeRaster(N / 8, N / 8, 4, -62.25, -62.25);
for (let j = 0; j < low.h; j++) for (let i = 0; i < low.w; i++) low.data[j * low.w + i] = sample(h, low.x0 + i * 4, low.z0 + j * 4);
const s = isosurface(low, { x0: -56, z0: -56, x1: 56, z1: 56 }, 4, 4);
const rough = { ...s, normal: normalsOf(s) };
const margin = (): number => 0.6;

describe('tuck(성긴 겉면을 진짜 땅과 벽 속으로 밀어 넣기)', () => {
  const p = tuck(rough, h, margin);

  it('밀어 넣기 전에는 곳곳이 튀어나와 있고, 뒤에는 한 곳도 없다', () => {
    expect(pokes(rough, h, () => 0)).toBeGreaterThan(50);
    expect(pokes({ ...rough, position: p }, h, () => 0)).toBe(0);
  });

  it('필요한 만큼만 민다: 벽도 땅도 성긴 격자 한 칸(4m) 안에 남는다', () => {
    const n = p.length / 3;
    let far = 0;
    let sum = 0;
    for (let v = 0; v < n; v++) {
      const d = Math.hypot(p[v * 3]! - rough.position[v * 3]!, p[v * 3 + 1]! - rough.position[v * 3 + 1]!, p[v * 3 + 2]! - rough.position[v * 3 + 2]!);
      sum += d;
      if (d > 9) far++;
    }
    expect(sum / n).toBeLessThan(4);
    expect(far / n).toBeLessThan(0.06);
    // 벽은 여전히 서 있다.
    expect(Math.max(...p.filter((_, k) => k % 3 === 1))).toBeGreaterThan(38);
  });

  it('면이 커도 그 사이의 좁은 골(파낸 길)을 건너뛰지 않는다', () => {
    // 한 변 100m인 네모 한 장이 폭 12m의 길 자리를 건너지른다.
    const flat = makeRaster(N, N, 0.5, -64, -64);
    for (let k = 0; k < N * N; k++) flat.data[k] = Math.abs(-64 + (k % N) * 0.5 - 20) < 6 ? -5 : 0;
    const quad = { position: Float32Array.from([-50, -1, -50, -50, -1, 50, 50, -1, -50, 50, -1, 50]), normal: Float32Array.from([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), index: Uint32Array.from([0, 1, 2, 2, 1, 3]) };
    expect(pokes(quad, flat, () => 0)).toBe(2);
    const q = tuck(quad, flat, margin);
    for (let x = 14; x <= 26; x += 0.5) {
      const f = (x + 50) / 100;
      for (const [a, b] of [[1, 7], [4, 10]] as const) expect(q[a]! * (1 - f) + q[b]! * f).toBeLessThan(-5);
    }
  });
});
