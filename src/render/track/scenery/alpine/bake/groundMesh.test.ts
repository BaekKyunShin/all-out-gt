import { describe, expect, it } from 'vitest';
import { buildGroundMesh, GROUND_VERTEX_BYTES, roadDistance } from './groundMesh';
import { makeRaster } from '../../land/bake/raster';

const N = 257;
const h = makeRaster(N, N, 1, -128, -128);
const f = (x: number, z: number): number => 0.2 * x + 6 * Math.sin(x * 0.06) * Math.cos(z * 0.05);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h.data[j * N + i] = f(i - 128, j - 128);
const road = Array.from({ length: 257 }, (_, k) => ({ x: 0, z: k - 128 }));
const dist = roadDistance(h, road, 8);
const mesh = buildGroundMesh(h, dist, { pixel: 0.001, tile: 64, skirt: 5 });
const view = new DataView(mesh.vertices.buffer);
const at = (k: number): [number, number, number, number] => {
  const o = k * GROUND_VERTEX_BYTES;
  return [mesh.origin[0] + view.getUint16(o, true) * mesh.scale[0], mesh.origin[1] + view.getUint16(o + 2, true) * mesh.scale[1], mesh.origin[2] + view.getUint16(o + 4, true) * mesh.scale[2], view.getInt16(o + 10, true) / 32767];
};

describe('roadDistance', () => {
  it('길 가운데 선까지의 거리를 잰다(성긴 격자라 몇 m 안)', () => {
    const { data, w, step, x0 } = dist;
    const i = Math.round((60 - x0) / step);
    expect(Math.abs(data[Math.floor(dist.h / 2) * w + i]! - 60)).toBeLessThan(6);
  });
});

describe('buildGroundMesh(가까운 땅)', () => {
  it('길 곁은 2m보다 잘고, 멀수록 성기다', () => {
    let near = 0;
    let far = 0;
    let nearCount = 0;
    let farCount = 0;
    for (let t = 0; t < mesh.index.length; t += 3) {
      const p = [0, 1, 2].map((c) => at(mesh.index[t + c]!));
      const x = (p[0]![0] + p[1]![0] + p[2]![0]) / 3;
      const span = Math.max(...p.map((q) => q[0])) - Math.min(...p.map((q) => q[0]));
      if (Math.abs(x) < 10) {
        near = Math.max(near, span);
        nearCount++;
      } else if (Math.abs(x) > 80) {
        far += span;
        farCount++;
      }
    }
    expect(nearCount).toBeGreaterThan(100);
    expect(near).toBeLessThanOrEqual(2);
    expect(far / farCount).toBeGreaterThan(2);
  });

  it('높이가 원본과 화면 한 픽셀 안에서 같고(가장자리 치마 빼고), 면 방향은 위를 본다', () => {
    let off = 0;
    const n = mesh.vertices.length / GROUND_VERTEX_BYTES;
    for (let k = 0; k < n; k++) {
      const [x, y, z, ny] = at(k);
      if (Math.abs(y - f(x, z)) > 0.05) off++;
      expect(ny).toBeGreaterThan(0.5);
    }
    expect(off / n).toBeLessThan(0.1);
  });

  it('비치는 풍경용(coarse)은 열 배 넘게 가볍다', () => {
    const low = buildGroundMesh(h, dist, { pixel: 0.05, tile: 256, skirt: 5, coarse: true });
    expect(low.index.length).toBeLessThan(mesh.index.length / 10);
  });

  it('낮음 품질용(lite)은 길 곁도 4m 칸으로 두어 삼각형이 절반을 넘지 않는다', () => {
    const lite = buildGroundMesh(h, dist, { pixel: 0.003, tile: 64, skirt: 5, fine: 4 });
    expect(lite.index.length).toBeLessThan(mesh.index.length / 2);
    expect(lite.groups).toHaveLength(16);
    let near = 0;
    for (let t = 0; t < lite.index.length; t += 3) {
      const x = [0, 1, 2].map((c) => lite.origin[0] + new DataView(lite.vertices.buffer).getUint16(lite.index[t + c]! * GROUND_VERTEX_BYTES, true) * lite.scale[0]);
      if (Math.abs((x[0]! + x[1]! + x[2]!) / 3) < 8) near = Math.max(near, Math.max(...x) - Math.min(...x));
    }
    expect(near).toBeLessThanOrEqual(4);
  });

  it('네모 칸마다 묶음 하나, 삼각형은 제 칸 안에 있다', () => {
    expect(mesh.groups).toHaveLength(16);
    let next = 0;
    for (const g of mesh.groups) {
      expect(g.start).toBe(next);
      next += g.count;
      for (let t = g.start; t < g.start + g.count; t++) {
        const [x, y, z] = at(mesh.index[t]!);
        expect(x).toBeGreaterThanOrEqual(g.min[0] - 0.01);
        expect(x).toBeLessThanOrEqual(g.max[0] + 0.01);
        expect(y).toBeGreaterThanOrEqual(g.min[1] - 0.05);
        expect(y).toBeLessThanOrEqual(g.max[1] + 0.05);
        expect(z).toBeLessThanOrEqual(g.max[2] + 0.01);
      }
      expect(g.max[0] - g.min[0]).toBeLessThanOrEqual(64);
    }
    expect(next).toBe(mesh.index.length);
  });
});
