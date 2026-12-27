import { describe, expect, it } from 'vitest';
import { makeRaster } from '../../land/bake/raster';
import { floorSkin } from './floor';

const N = 256;
const h = makeRaster(N, N, 4, -510, -510);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h.data[j * N + i] = 20 * Math.sin(i / 17) + 15 * Math.cos(j / 11) + (i > 100 && i < 108 ? -60 : 0);
const skip = { x0: -100, z0: -100, x1: 100, z1: 100 };
const m = floorSkin(h, 8, 5, skip);

describe('floorSkin(먼 땅 밑을 받치는 겹)', () => {
  it('좁은 골짜기에서도 진짜 땅보다 언제나 아래다', () => {
    const at = (x: number, z: number): number => h.data[Math.min(N - 1, Math.max(0, Math.round((z + 510) / 4))) * N + Math.min(N - 1, Math.max(0, Math.round((x + 510) / 4)))]!;
    for (let t = 0; t < m.index.length; t += 3) {
      const v = [0, 1, 2].map((e) => [...m.position.subarray(m.index[t + e]! * 3, m.index[t + e]! * 3 + 3)] as [number, number, number]);
      for (const w of [[1, 0, 0], [0.4, 0.3, 0.3], [0.1, 0.8, 0.1], [0.5, 0, 0.5]] as const) {
        const p = [0, 1, 2].map((c) => v[0]![c]! * w[0] + v[1]![c]! * w[1] + v[2]![c]! * w[2]) as [number, number, number];
        expect(p[1]).toBeLessThan(at(p[0], p[2]));
      }
    }
  });

  it('비워 둘 네모 안에는 면이 없고, 그 밖은 위를 보는 면으로 덮인다', () => {
    let area = 0;
    for (let t = 0; t < m.index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((e) => m.index[t + e]! * 3) as [number, number, number];
      const p = m.position;
      const x = (p[a]! + p[b]! + p[c]!) / 3;
      const z = (p[a + 2]! + p[b + 2]! + p[c + 2]!) / 3;
      expect(Math.abs(x) < 95 && Math.abs(z) < 95).toBe(false);
      // 위에서 보아 시계 반대 방향(+y가 앞면).
      const up = (p[b + 2]! - p[a + 2]!) * (p[c]! - p[a]!) - (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!);
      expect(up).toBeGreaterThan(0);
      area += up / 2;
    }
    expect(area).toBeGreaterThan(900 * 900 - 200 * 200 - 60_000);
  });
});
