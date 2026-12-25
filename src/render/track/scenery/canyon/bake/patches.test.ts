import { beforeAll, describe, expect, it } from 'vitest';
import { MeshoptSimplifier } from 'meshoptimizer';
import { makeRaster } from '../../land/bake/raster';
import { isosurface } from './isosurface';
import { cliffsOf, patchUv, planPatches, rasterize, type Patch } from './patches';
import { join, normalsOf, shrink, type Skin } from './reduce';

const N = 281;
/** 굽은 절벽(높이 30m)과 그 앞의 둥근 탑(지름 10m, 높이 18m). */
const h = makeRaster(N, N, 0.5, -70, -70);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = -70 + i * 0.5;
  const z = -70 + j * 0.5;
  h.data[j * N + i] = z > 20 + 8 * Math.sin(x / 14) ? 30 : Math.hypot(x + 8, z + 12) < 5 ? 18 : 0;
}

/** 줄이기 전의 고른 메시와, 줄인 메시. */
let raw: Skin;
let mesh: Skin;
let cliff: Uint8Array;
let plan: { patches: Patch[]; owner: Int32Array };
const O = { maxPixels: 256, pad: 4, finest: 0.12 };
beforeAll(async () => {
  await MeshoptSimplifier.ready;
  const s = isosurface(h, { x0: -48, z0: -48, x1: 48, z1: 48 }, 1);
  // 왼쪽은 가깝고(촘촘히) 오른쪽은 멀다.
  const need = Float32Array.from({ length: s.position.length / 3 }, (_, v) => 0.12 + Math.max(0, s.position[v * 3]! + 20) * 0.008);
  raw = join([{ ...s, normal: normalsOf(s), need }]);
  mesh = shrink(raw, 0.15);
  cliff = cliffsOf(mesh);
  plan = planPatches(mesh, cliff, O);
});

const corner = (t: number, e: number): [number, number, number] => {
  const v = mesh.index[t * 3 + e]! * 3;
  return [mesh.position[v]!, mesh.position[v + 1]!, mesh.position[v + 2]!];
};

describe('cliffsOf(절벽인 삼각형)', () => {
  it('벽은 절벽, 바닥과 꼭대기는 땅이다', () => {
    let wall = 0;
    let floor = 0;
    const is = cliffsOf(raw);
    for (let t = 0; t < is.length; t++) {
      const ys = [0, 1, 2].map((e) => raw.position[raw.index[t * 3 + e]! * 3 + 1]!);
      if (Math.min(...ys) > 4 && Math.max(...ys) < 14) {
        wall++;
        expect(is[t]).toBe(1);
      }
      if (Math.max(...ys) < 0.05) {
        floor++;
        expect(is[t]).toBe(0);
      }
    }
    expect(Math.min(wall, floor)).toBeGreaterThan(50);
  });
});

describe('planPatches(벽을 마주 보는 조각으로 펴기)', () => {
  it('절벽 삼각형은 모두 한 조각에 들고, 땅은 들지 않는다', () => {
    for (let t = 0; t < cliff.length; t++) expect(plan.owner[t]! >= 0).toBe(cliff[t] === 1);
    expect(plan.patches.length).toBeLessThan(90);
  });

  it('조각 안에서 겹치지 않는다: 그림 한 칸을 두 삼각형이 나눠 쓰지 않는다', () => {
    let used = 0;
    let twice = 0;
    plan.patches.forEach((p, k) => {
      const grid = new Uint8Array(p.w * p.h);
      for (let t = 0; t < cliff.length; t++) {
        if (plan.owner[t] !== k) continue;
        rasterize([0, 1, 2].map((e) => patchUv(p, corner(t, e))) as never, p.w, p.h, (i, j) => {
          if (grid[j * p.w + i]++) twice++;
          used++;
        });
      }
    });
    expect(used).toBeGreaterThan(20_000);
    expect(twice / used).toBeLessThan(0.004);
  });

  it('벽을 비스듬히 펴지 않고(늘어짐 3배 안), 촘촘함은 필요한 값 이상이다', () => {
    for (let t = 0; t < cliff.length; t++) {
      if (plan.owner[t]! < 0) continue;
      const p = plan.patches[plan.owner[t]!]!;
      const uv = [0, 1, 2].map((e) => patchUv(p, corner(t, e)));
      const flat = Math.abs((uv[1]![0] - uv[0]![0]) * (uv[2]![1] - uv[0]![1]) - (uv[2]![0] - uv[0]![0]) * (uv[1]![1] - uv[0]![1])) * p.texel * p.texel;
      const [a, b, c] = [corner(t, 0), corner(t, 1), corner(t, 2)];
      const u = [0, 1, 2].map((q) => b[q]! - a[q]!);
      const v = [0, 1, 2].map((q) => c[q]! - a[q]!);
      const real = Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!);
      if (real > 0.5) expect(real / Math.max(flat, 1e-9)).toBeLessThan(6);
      const need = Math.min(...[0, 1, 2].map((e) => mesh.need[mesh.index[t * 3 + e]!]!));
      expect(p.texel).toBeLessThanOrEqual(Math.max(need, O.finest) * 1.02);
    }
  });

  it('조각은 층의 상한 안에 들고, 세로는 세계의 위쪽이다', () => {
    for (const p of plan.patches) {
      expect(Math.max(p.w, p.h)).toBeLessThanOrEqual(O.maxPixels);
      expect(p.w % 4 + (p.h % 4)).toBe(0);
      expect(p.v[1]).toBeGreaterThan(0.6);
    }
    for (let t = 0; t < cliff.length; t++) {
      if (plan.owner[t]! < 0) continue;
      const p = plan.patches[plan.owner[t]!]!;
      for (let e = 0; e < 3; e++) {
        const [a, b] = patchUv(p, corner(t, e));
        expect(a).toBeGreaterThanOrEqual(O.pad - 0.01);
        expect(b).toBeGreaterThanOrEqual(O.pad - 0.01);
        expect(a).toBeLessThanOrEqual(p.w - O.pad + 0.01);
        expect(b).toBeLessThanOrEqual(p.h - O.pad + 0.01);
      }
    }
  });
});
