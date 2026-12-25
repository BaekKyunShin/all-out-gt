import { describe, expect, it } from 'vitest';
import { chartPoint, chartUv, packCharts, planCharts, type Chart } from './charts';
import { makeRaster, sample, type Raster } from '../../land/bake/raster';

const N = 513;
const field = (f: (x: number, z: number) => number): Raster => {
  const r = makeRaster(N, N, 4, -1024, -1024);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) r.data[j * N + i] = f(-1024 + i * 4, -1024 + j * 4);
  return r;
};
const cliff = field((x, z) => Math.max(0, Math.min(700, (x - 100) * 2.2)) + 20 * Math.sin(z * 0.02));
const need = field((x, z) => 0.6 + Math.hypot(x + 900, z) * 0.0011);
const opt = { maxPixels: 512, pad: 6, minSize: 64, maxSize: 1024 };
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
        expect(c.texel).toBeLessThanOrEqual(sample(need, x, z) * 1.15);
      }
    }
  });

  it('벽은 옆에서 편다: 65° 벽에서 텍스처 한 칸이 면을 따라 늘어나는 정도가 1.3배 안', () => {
    const c = charts.find((q) => inside(q, 250, 10))!;
    const [u0, v0] = chartUv(c, 200, sample(cliff, 200, 10), 10);
    const [u1, v1] = chartUv(c, 210, sample(cliff, 210, 10), 10);
    const along = Math.hypot(10, sample(cliff, 210, 10) - sample(cliff, 200, 10));
    const flat = Math.hypot((u1 - u0) * c.w * c.texel, (v1 - v0) * c.h * c.texel);
    expect(along / flat).toBeLessThan(1.3);
  });

  it('모든 점의 uv가 여백 안쪽이고, 이웃 조각은 경계에서 같은 세계 점을 읽는다', () => {
    for (const c of charts) {
      for (const [x, z] of [[c.x0, c.z0], [c.x0 + c.size, c.z0 + c.size / 2], [c.x0 + c.size / 2, c.z0 + c.size]] as const) {
        const y = sample(cliff, x, z);
        const [u, v] = chartUv(c, x, y, z);
        for (const [q, side] of [[u, c.w], [v, c.h]] as const) {
          expect(q * side).toBeGreaterThanOrEqual(opt.pad - 0.01);
          expect(q * side).toBeLessThanOrEqual(side - opt.pad + 0.01);
        }
        const p = chartPoint(c, cliff, u, v);
        expect(Math.hypot(p[0] - x, p[1] - y, p[2] - z)).toBeLessThan(6);
      }
    }
  });

  it('필요한 촘촘함이 크게 다른 땅을 한 조각에 담지 않는다', () => {
    const steep = field((x) => (x < 0 ? 1 : 6));
    for (const c of planCharts(field(() => 0), steep, opt)) if (c.size > opt.minSize) expect(c.x0 < 0 && c.x0 + c.size > 64).toBe(false);
  });
});

describe('packCharts(조각을 층에 채우기)', () => {
  it('겹치지 않고 층 밖으로 나가지 않으며, 층의 절반 넘게 쓴다', () => {
    const list = planCharts(cliff, need, opt);
    const layers = packCharts(list, 1024);
    let used = 0;
    list.forEach((a, k) => {
      used += a.w * a.h;
      expect(a.px + a.w).toBeLessThanOrEqual(1024);
      expect(a.py + a.h).toBeLessThanOrEqual(1024);
      expect(a.w % 8 + a.h % 8 + a.px % 8 + a.py % 8).toBe(0);
      for (const b of list.slice(k + 1)) {
        const apart = a.layer !== b.layer || a.px + a.w <= b.px || b.px + b.w <= a.px || a.py + a.h <= b.py || b.py + b.h <= a.py;
        expect(apart).toBe(true);
      }
    });
    expect(used / (layers * 1024 * 1024)).toBeGreaterThan(0.5);
  });
});
