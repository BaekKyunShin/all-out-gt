import { beforeAll, describe, expect, it } from 'vitest';
import { MeshoptSimplifier } from 'meshoptimizer';
import { makeRaster } from '../../land/bake/raster';
import { landParts, packLand } from '../landFile';
import { texelOf } from '../stamp';
import { isosurface } from './isosurface';
import { cliffsOf, packPatches, patchUv, planPatches, type Patch } from './patches';
import { join, normalsOf, shrink, type Skin } from './reduce';
import { piecesOf, snap, surfaceOf, thin, wedges, type Wedges } from './shell';

const N = 241;
const h = makeRaster(N, N, 0.5, -60, -60);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = -60 + i * 0.5;
  const z = -60 + j * 0.5;
  h.data[j * N + i] = z > 14 + 6 * Math.sin(x / 11) ? 28 : Math.hypot(x + 10, z + 20) < 6 ? 16 : 0.4 * Math.sin(x / 9);
}
const O = { maxPixels: 256, pad: 3, finest: 0.12 };
const SIDE = 1024;
const place = { origin: [-60, -10, -60], scale: [1 / 32, 1 / 64, 1 / 32] };
let mesh: Skin;
let owner: Int32Array;
let patches: Patch[];
let full: Wedges;
beforeAll(async () => {
  await MeshoptSimplifier.ready;
  const s = isosurface(h, { x0: -48, z0: -48, x1: 48, z1: 48 }, 1);
  mesh = shrink(join([{ ...s, normal: normalsOf(s), need: new Float32Array(s.position.length / 3).fill(0.12) }]), 0.1);
  mesh.position = snap(mesh.position, place);
  ({ patches, owner } = planPatches(mesh, cliffsOf(mesh), O));
  packPatches(mesh, patches, owner, SIDE, O.pad);
  full = wedges(mesh, new Float32Array(mesh.need.length).fill(0.6), owner);
});

const key = (m: Wedges, v: number): string => [0, 1, 2].map((c) => m.position[v * 3 + c]!.toFixed(4)).join();
/** 자리로 본 열린 변(같은 자리의 두 꼭짓점은 하나로 친다). */
function openEdges(m: Wedges): string[] {
  const seen = new Map<string, number>();
  for (let t = 0; t < m.index.length; t += 3) for (let e = 0; e < 3; e++) {
    const k = [key(m, m.index[t + e]!), key(m, m.index[t + ((e + 1) % 3)]!)].sort().join('|');
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n === 1).map(([k]) => k);
}
const single = (m: Wedges): boolean => {
  for (let t = 0; t < m.index.length; t += 3) if (new Set([0, 1, 2].map((e) => m.patch[m.index[t + e]!])).size > 1) return false;
  return true;
};
const inner = (e: string): boolean => e.split('|').every((p) => p.split(',').map(Number).every((v, c) => c === 1 || Math.abs(v) < 46.5));

describe('wedges(조각마다 제 꼭짓점)', () => {
  it('삼각형은 그대로이고, 한 삼각형의 세 꼭짓점은 같은 조각이다', () => {
    expect(full.index.length).toBe(mesh.index.length);
    expect(single(full)).toBe(true);
    expect(full.patch.some((p) => p < 0)).toBe(true);
    expect(full.position.length).toBeGreaterThan(mesh.position.length);
    expect(openEdges(full).filter(inner)).toEqual([]);
  });
});

describe('thin(낮은 품질의 성긴 메시)', () => {
  it('크게 줄여도 조각을 섞지 않고 틈이 없다', () => {
    const small = thin(full, 32, () => 0.8);
    expect(small.index.length).toBeLessThan(full.index.length * 0.5);
    expect(single(small)).toBe(true);
    expect(openEdges(small).filter(inner)).toEqual([]);
  });
});

describe('surfaceOf · piecesOf(담을 겉면)', () => {
  const count = (s: { index: Uint32Array }): number => s.index.length / 3;

  it('조각이 갈리는 자리도 꼭짓점은 하나이고, 삼각형은 조각을 기억한다', () => {
    const s = surfaceOf(full, place);
    expect(count(s)).toBeGreaterThan(count(full) * 0.99);
    expect(s.sky.length).toBeLessThan(full.need.length);
    expect(new Set(Array.from({ length: s.sky.length }, (_, v) => [...s.position.subarray(v * 3, v * 3 + 3)].join())).size).toBe(s.sky.length);
    expect(new Set(s.patch)).toEqual(new Set(Array.from(full.patch, (p) => p + 1)));
  });

  it('파일을 거쳐 온 그림 자리는 굽는 쪽이 비춘 자리와 같다', () => {
    const { surface, pieces } = piecesOf(surfaceOf(full, place, (_x, y) => y < 9), patches);
    const { wall, soil } = landParts(packLand(surface, pieces, place), place, 32, SIDE);
    expect(count(wall) + count(soil)).toBe(count(surface));
    let worst = 0;
    for (let v = 0; v < wall.position.length / 4; v++) {
      const at = [0, 1, 2].map((c) => place.origin[c]! + wall.position[v * 4 + c]! * place.scale[c]!) as [number, number, number];
      const uv = [(wall.tile[v * 2]! / 65535) * SIDE, (wall.tile[v * 2 + 1]! / 65535) * SIDE] as const;
      const hit = patches.filter((p) => p.layer === wall.face[v * 4 + 3] && Math.abs(p.texel - texelOf(wall.sky[v * 4 + 1]!)) < 1e-9).map((p) => {
        const [a, b] = patchUv(p, at);
        return Math.hypot(p.px + a - uv[0], p.py + b - uv[1]);
      });
      worst = Math.max(worst, Math.min(...hit));
      // 하늘 0.6과 표시(9m 아래).
      expect([wall.sky[v * 4], wall.sky[v * 4 + 2]]).toEqual([76 * 2, at[1] < 9 ? 255 : 0]);
    }
    expect(worst).toBeLessThan(0.05);
  });

  it('쓰지 않는 조각은 표에서 빠진다', () => {
    const s = surfaceOf(full, place);
    const some = { ...s, index: s.index.slice(0, 300), patch: s.patch!.slice(0, 100) };
    const { surface, pieces } = piecesOf(some, patches);
    expect(pieces.length).toBe(new Set([...some.patch].filter((p) => p > 0)).size);
    expect(Math.max(...surface.patch!)).toBe(pieces.length);
  });
});
