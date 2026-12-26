import { describe, expect, it } from 'vitest';
import { packCharts, planCharts, type Chart } from './charts';
import { buildFarMesh, VERTEX_BYTES, type FarMesh } from './farMesh';
import { makeRaster, type Raster } from '../../land/bake/raster';

const CELLS = 512;
const SIDE = 1024;
const hill = (x: number, z: number): number => 300 * Math.exp(-((x - 200) ** 2 + z * z) / 160000) + Math.max(0, x - 500) * 1.6;
const height = ((): Raster => {
  const r = makeRaster(CELLS + 1, CELLS + 1, 4, -1024, -1024);
  for (let j = 0; j <= CELLS; j++) for (let i = 0; i <= CELLS; i++) r.data[j * r.w + i] = hill(-1024 + i * 4, -1024 + j * 4);
  return r;
})();
/** 가운데 512m 네모(가까운 땅 자리)는 비우고, 서쪽 끝은 안 보인다. */
const hole = { x0: -512, z0: -512, x1: 0, z1: 0 };
const need = makeRaster(CELLS + 1, CELLS + 1, 4, -1024, -1024);
for (let j = 0; j <= CELLS; j++) {
  for (let i = 0; i <= CELLS; i++) {
    const x = -1024 + i * 4;
    const z = -1024 + j * 4;
    const inHole = x > hole.x0 && x < hole.x1 && z > hole.z0 && z < hole.z1;
    need.data[j * need.w + i] = x < -900 || inHole ? Infinity : 1.5;
  }
}
const charts = planCharts(height, need, { maxPixels: 512, pad: 6, minSize: 64, maxSize: 512 });
packCharts(charts, SIDE);
const mesh: FarMesh = buildFarMesh(height, need, charts, { limit: 1, side: SIDE, hole, center: [-256, -256], sectors: 8, skirt: 10 });
const view = new DataView(mesh.vertices.buffer, mesh.vertices.byteOffset);
const vertex = (k: number): { x: number; y: number; z: number; layer: number; u: number; v: number; ny: number } => {
  const o = k * VERTEX_BYTES;
  const u16 = (b: number): number => view.getUint16(o + b, true);
  return {
    x: mesh.origin[0] + u16(0) * mesh.scale[0], y: mesh.origin[1] + u16(2) * mesh.scale[1], z: mesh.origin[2] + u16(4) * mesh.scale[2],
    layer: u16(6), u: u16(8) / 65535, v: u16(10) / 65535, ny: view.getInt8(o + 13) / 127,
  };
};
const tris = Array.from({ length: mesh.index.length / 3 }, (_, t) => [0, 1, 2].map((c) => vertex(mesh.index[t * 3 + c]!)));

/** 층·텍스처 자리로 찾은 조각. */
const owner = (t: ReturnType<typeof vertex>[]): Chart => {
  const u = ((t[0]!.u + t[1]!.u + t[2]!.u) / 3) * SIDE;
  const v = ((t[0]!.v + t[1]!.v + t[2]!.v) / 3) * SIDE;
  return charts.find((c) => c.layer === t[0]!.layer && u >= c.px && u <= c.px + c.w && v >= c.py && v <= c.py + c.h)!;
};

describe('buildFarMesh(먼 산 메시)', () => {
  it('삼각형은 모두 제 조각의 네모 안에 있고, 세 꼭짓점의 층이 같다', () => {
    expect(tris.length).toBeGreaterThan(200);
    for (const t of tris) {
      expect(new Set(t.map((p) => p.layer)).size).toBe(1);
      const c = owner(t);
      for (const p of t) {
        expect(p.x).toBeGreaterThanOrEqual(c.x0 - 0.01);
        expect(p.x).toBeLessThanOrEqual(c.x0 + c.size + 0.01);
        expect(p.z).toBeGreaterThanOrEqual(c.z0 - 0.01);
        expect(p.z).toBeLessThanOrEqual(c.z0 + c.size + 0.01);
      }
    }
  });

  it('텍스처 자리는 제 조각 안이고, 밖으로 나가 잘린 꼭짓점은 안 보이는 땅에만 있으며 그 삼각형은 가장 잘게 나뉜다', () => {
    for (const t of tris) {
      const c = owner(t);
      const cut = (p: ReturnType<typeof vertex>): boolean => p.u * SIDE < c.px + 0.02 || p.v * SIDE < c.py + 0.02 || p.u * SIDE > c.px + c.w - 0.02 || p.v * SIDE > c.py + c.h - 0.02;
      if (!t.some(cut)) continue;
      for (const p of t.filter(cut)) expect(need.data[Math.round((p.z + 1024) / 4) * need.w + Math.round((p.x + 1024) / 4)]).toBe(Infinity);
      expect(Math.max(...t.map((p) => p.x)) - Math.min(...t.map((p) => p.x))).toBeLessThanOrEqual(8);
    }
  });

  it('높이는 양자화 한 칸(약 0.05m) 안에서 원본과 같다(치마 꼭짓점은 빼고)', () => {
    let off = 0;
    for (const t of tris) for (const p of t) if (Math.abs(p.y - hill(p.x, p.z)) > 0.05) off++;
    // 치마: 아래로 10m 내린 꼭짓점.
    expect(off / (tris.length * 3)).toBeLessThan(0.2);
  });

  it('가까운 땅의 네모와 안 보이는 땅은 비우고, 네모 가장자리에는 아래로 치마를 두른다', () => {
    const mid = (t: ReturnType<typeof vertex>[]): [number, number] => [(t[0]!.x + t[1]!.x + t[2]!.x) / 3, (t[0]!.z + t[1]!.z + t[2]!.z) / 3];
    for (const t of tris) {
      const [x, z] = mid(t);
      expect(x > hole.x0 + 1 && x < hole.x1 - 1 && z > hole.z0 + 1 && z < hole.z1 - 1).toBe(false);
    }
    expect(tris.some((t) => mid(t)[0] < -1000)).toBe(false);
    const down = tris.flat().filter((p) => Math.abs(p.x - hole.x1) < 0.01 && p.z > hole.z0 && p.z < hole.z1 && Math.abs(p.y - (hill(p.x, p.z) - 10)) < 0.1);
    expect(down.length).toBeGreaterThan(3);
  });

  it('방향별 묶음이 색인 전체를 빠짐없이 나눈다', () => {
    expect(mesh.groups.length).toBeLessThanOrEqual(8);
    let next = 0;
    for (const g of mesh.groups) {
      expect(g.start).toBe(next);
      expect(g.count).toBeGreaterThan(0);
      next += g.count;
    }
    expect(next).toBe(mesh.index.length);
  });
});
