import { describe, expect, it } from 'vitest';
import { chartPoint, chartUv, planCharts, type Chart } from './charts';
import { makeRaster, sample, type Raster } from './raster';

const N = 513;
const field = (f: (x: number, z: number) => number): Raster => {
  const r = makeRaster(N, N, 4, -1024, -1024);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) r.data[j * N + i] = f(-1024 + i * 4, -1024 + j * 4);
  return r;
};
const cliff = field((x, z) => Math.max(0, Math.min(700, (x - 100) * 2.2)) + 20 * Math.sin(z * 0.02));
const need = field((x, z) => 0.6 + Math.hypot(x + 900, z) * 0.0011);
const opt = { layer: 256, pad: 6, minSize: 64, maxSize: 1024 };
const charts = planCharts(cliff, need, opt);
const inside = (c: Chart, x: number, z: number): boolean => x >= c.x0 && x < c.x0 + c.size && z >= c.z0 && z < c.z0 + c.size;

describe('planCharts(땅을 면마다 정면으로 펴는 조각)', () => {
  it('보이는 땅을 겹치지 않는 정사각 조각으로 빠짐없이 덮는다', () => {
    for (let z = -1000; z < 1000; z += 77) for (let x = -1000; x < 1000; x += 77) expect(charts.filter((c) => inside(c, x, z))).toHaveLength(1);
  });

  it('안 보이는 땅에는 조각이 없다', () => {
    const half = field((x) => (x > 0 ? Infinity : 1));
    const list = planCharts(cliff, half, opt);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((c) => c.x0 < 8)).toBe(true);
  });

  it('조각 안 어디서도 텍스처 한 칸이 그 자리에서 필요한 크기보다 거칠지 않다(더 못 나누는 가장 작은 조각은 빼고)', () => {
    for (const c of charts.filter((q) => q.size > opt.minSize)) {
      for (let k = 0; k < 25; k++) {
        const x = c.x0 + ((k % 5) + 0.5) * (c.size / 5);
        const z = c.z0 + (Math.floor(k / 5) + 0.5) * (c.size / 5);
        expect(Math.max(c.texelU, c.texelV)).toBeLessThanOrEqual(sample(need, x, z) * 1.15);
      }
    }
  });

  it('벽은 옆에서 편다: 65° 벽에서 텍스처 한 칸이 면을 따라 늘어나는 정도가 1.3배 안', () => {
    const c = charts.find((q) => inside(q, 250, 10))!;
    const [u0, v0] = chartUv(c, 200, sample(cliff, 200, 10), 10);
    const [u1, v1] = chartUv(c, 210, sample(cliff, 210, 10), 10);
    const along = Math.hypot(10, sample(cliff, 210, 10) - sample(cliff, 200, 10));
    const flat = Math.hypot((u1 - u0) * opt.layer * c.texelU, (v1 - v0) * opt.layer * c.texelV);
    expect(along / flat).toBeLessThan(1.3);
  });

  it('모든 점의 uv가 여백 안쪽이고, 이웃 조각은 경계에서 같은 세계 점을 읽는다', () => {
    for (const c of charts) {
      for (const [x, z] of [[c.x0, c.z0], [c.x0 + c.size, c.z0 + c.size / 2], [c.x0 + c.size / 2, c.z0 + c.size]] as const) {
        const y = sample(cliff, x, z);
        const [u, v] = chartUv(c, x, y, z);
        for (const q of [u, v]) {
          expect(q * opt.layer).toBeGreaterThanOrEqual(opt.pad - 0.01);
          expect(q * opt.layer).toBeLessThanOrEqual(opt.layer - opt.pad + 0.01);
        }
        const p = chartPoint(c, cliff, u, v);
        expect(Math.hypot(p[0] - x, p[1] - y, p[2] - z)).toBeLessThan(6);
      }
    }
  });
});
