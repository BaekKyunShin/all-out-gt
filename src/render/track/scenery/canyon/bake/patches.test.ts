import { beforeAll, describe, expect, it } from 'vitest';
import { MeshoptSimplifier } from 'meshoptimizer';
import { makeRaster } from '../../land/bake/raster';
import { isosurface } from './isosurface';
import { cliffsOf, footOf, packPatches, patchUv, planPatches, rasterize, type Patch } from './patches';
import { join, normalsOf, shrink, type Skin } from './reduce';

const N = 281;
/** 굽은 절벽(높이 30m, 앞면에 1m쯤 드나드는 턱)과 그 앞의 둥근 탑(지름 10m, 높이 18m). */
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
  // 벽 앞면을 층마다 앞뒤로 민다: 턱 밑은 정면에서 보면 앞면에 가려진다.
  for (let v = 0; v < raw.position.length; v += 3) if (raw.position[v + 2]! > 5 && raw.position[v + 1]! > 1 && raw.position[v + 1]! < 28) raw.position[v + 2]! += 0.7 * Math.sign(Math.sin(raw.position[v + 1]! * 1.3));
  raw.normal = normalsOf(raw);
  mesh = shrink(raw, 0.15);
  cliff = cliffsOf(mesh);
  plan = planPatches(mesh, cliff, O);
});

const corner = (t: number, e: number): [number, number, number] => {
  const v = mesh.index[t * 3 + e]! * 3;
  return [mesh.position[v]!, mesh.position[v + 1]!, mesh.position[v + 2]!];
};

describe('cliffsOf(절벽인 삼각형)', () => {
  it('벽은 턱의 디딤까지 절벽, 바닥과 꼭대기는 땅이다', () => {
    let wall = 0;
    let floor = 0;
    const is = cliffsOf(raw);
    for (let t = 0; t < is.length; t++) {
      const ys = [0, 1, 2].map((e) => raw.position[raw.index[t * 3 + e]! * 3 + 1]!);
      if (Math.min(...ys) > 4 && Math.max(...ys) < 14) {
        wall++;
        expect(is[t]).toBe(1);
      }
      const [x, z] = [0, 2].map((c) => raw.position[raw.index[t * 3]! * 3 + c]!) as [number, number];
      if (Math.max(...ys) < 0.05 && z < 8 && Math.hypot(x + 8, z + 12) > 9) {
        floor++;
        expect(is[t]).toBe(0);
      }
    }
    expect(Math.min(wall, floor)).toBeGreaterThan(50);
  });
});

describe('cliffsOf(비탈에 홀로 선 가파른 조각)', () => {
  /** 완만한 비탈 위의 낮은 턱(높이 4m)과 높은 바위(14m). */
  const n = 161;
  const slope = makeRaster(n, n, 0.5, -40, -40);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = -40 + i * 0.5;
    const z = -40 + j * 0.5;
    slope.data[j * n + i] = 0.3 * (z + 40) + (Math.hypot(x + 18, z) < 3.5 ? 4 : 0) + (Math.hypot(x - 18, z) < 4 ? 14 : 0);
  }
  const s = isosurface(slope, { x0: -36, z0: -36, x1: 36, z1: 36 }, 1);
  const m = join([{ ...s, normal: normalsOf(s), need: new Float32Array(s.position.length / 3).fill(0.2) }]);
  const is = cliffsOf(m);
  const near = (x0: number): number => {
    let hit = 0;
    for (let t = 0; t < is.length; t++) {
      const v = m.index[t * 3]! * 3;
      if (is[t] && Math.hypot(m.position[v]! - x0, m.position[v + 2]!) < 8) hit++;
    }
    return hit;
  };

  it('낮고 작은 것은 흙으로 두고, 높은 바위는 절벽이다', () => {
    expect(near(-18)).toBe(0);
    expect(near(18)).toBeGreaterThan(80);
  });

  it('바위로 치는 기울기를 자리마다 달리할 수 있다', () => {
    const all = cliffsOf(m, () => 0.99);
    expect(all.reduce((p, v) => p + v, 0)).toBeGreaterThan(is.reduce((p, v) => p + v, 0) * 3);
    expect([...cliffsOf(m, () => 0.68)]).toEqual([...is]);
  });

  it('footOf: 흙과 만나는 곳은 1, 벽을 따라 올라가며 0이 된다', () => {
    const foot = footOf(m, is, () => 2);
    let edge = 0;
    let high = 0;
    for (let v = 0; v < foot.length; v++) {
      expect(foot[v]!).toBeGreaterThanOrEqual(0);
      expect(foot[v]!).toBeLessThanOrEqual(1);
    }
    for (let t = 0; t < is.length; t++) {
      if (!is[t]) continue;
      for (let e = 0; e < 3; e++) {
        const v = m.index[t * 3 + e]!;
        if (foot[v] === 1) edge++;
        const up = m.position[v * 3 + 1]! - 0.3 * (m.position[v * 3 + 2]! + 40);
        if (up > 5 && up < 10) {
          high++;
          expect(foot[v]).toBe(0);
        }
      }
    }
    expect(edge).toBeGreaterThan(20);
    expect(high).toBeGreaterThan(20);
  });
});

describe('planPatches(벽을 마주 보는 조각으로 펴기)', () => {
  it('절벽 삼각형은 모두 한 조각에 들고, 땅은 들지 않는다. 턱이 드나드는 벽도 잘게 쪼개지지 않는다', () => {
    for (let t = 0; t < cliff.length; t++) expect(plan.owner[t]! >= 0).toBe(cliff[t] === 1);
    expect(plan.patches.length).toBeLessThan(40);
  });

  it('그림 한 칸을 나눠 쓰는 두 면은 앞뒤로 3m 안이다(턱과 그 밑): 서로 다른 벽이 한 칸에 담기지 않는다', () => {
    let used = 0;
    let far = 0;
    plan.patches.forEach((p, k) => {
      const depth = new Float32Array(p.w * p.h).fill(NaN);
      for (let t = 0; t < cliff.length; t++) {
        if (plan.owner[t] !== k) continue;
        const at = [0, 1, 2].map((e) => corner(t, e));
        const d = at.map((q) => q[0] * p.axis[0] + q[1] * p.axis[1] + q[2] * p.axis[2]) as [number, number, number];
        rasterize([patchUv(p, at[0]!), patchUv(p, at[1]!), patchUv(p, at[2]!)], p.w, p.h, (i, j, a, b, c) => {
          const v = a * d[0] + b * d[1] + c * d[2];
          const old = depth[j * p.w + i]!;
          if (Math.abs(old - v) > 3) far++;
          if (!(old >= v)) depth[j * p.w + i] = v;
          used++;
        });
      }
    });
    expect(used).toBeGreaterThan(20_000);
    expect(far / used).toBeLessThan(0.002);
  });

  it('벽의 대부분을 비스듬히 펴지 않고(늘어짐 2배 안), 촘촘함은 필요한 값 이상이다', () => {
    let wide = 0;
    let all = 0;
    for (let t = 0; t < cliff.length; t++) {
      if (plan.owner[t]! < 0) continue;
      const p = plan.patches[plan.owner[t]!]!;
      const uv = [patchUv(p, corner(t, 0)), patchUv(p, corner(t, 1)), patchUv(p, corner(t, 2))] as const;
      const flat = Math.abs((uv[1][0] - uv[0][0]) * (uv[2][1] - uv[0][1]) - (uv[2][0] - uv[0][0]) * (uv[1][1] - uv[0][1])) * p.texel * p.texel;
      const [a, b, c] = [corner(t, 0), corner(t, 1), corner(t, 2)];
      const u = [0, 1, 2].map((q) => b[q]! - a[q]!);
      const v = [0, 1, 2].map((q) => c[q]! - a[q]!);
      const real = Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!);
      all += real;
      if (real > flat * 2) wide += real;
      const need = Math.min(...[0, 1, 2].map((e) => mesh.need[mesh.index[t * 3 + e]!]!));
      expect(p.texel).toBeLessThanOrEqual(Math.max(need, O.finest) * 1.02);
    }
    expect(wide / all).toBeLessThan(0.12);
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

describe('planPatches(자리마다 다른 촘촘함)', () => {
  it('가까이에서 천천히 보는 자리만 더 촘촘히 굽고, 그 밖의 조각은 그대로다', () => {
    const close = { ...mesh, need: mesh.need.map(() => 0.01) };
    const all = planPatches(close, cliff, O);
    const some = planPatches(close, cliff, { ...O, finest: (x: number) => (x < -20 ? O.finest / 2 : O.finest) });
    const texel = (plan: typeof all, t: number): number => plan.patches[plan.owner[t]!]!.texel;
    let [fine, same] = [0, 0];
    for (let t = 0; t < cliff.length; t++) {
      if (!cliff[t]) continue;
      const xs = [0, 1, 2].map((e) => corner(t, e)[0]);
      if (Math.max(...xs) < -20) {
        fine++;
        expect(texel(some, t)).toBeLessThan(texel(all, t) * 0.55);
      } else if (Math.min(...xs) > -20) {
        same++;
        expect(texel(some, t)).toBe(texel(all, t));
      }
    }
    expect(Math.min(fine, same)).toBeGreaterThan(50);
  });
});

describe('planPatches(벽으로 친 수평 삼각형)', () => {
  it('둘레를 따라 절벽이 된 평평한 삼각형도 조각에 담는다', () => {
    const flat: Skin = { position: Float32Array.from([0, 5, 0, 0, 5, 4, 4, 5, 0]), normal: Float32Array.from([0, 1, 0, 0, 1, 0, 0, 1, 0]), need: new Float32Array(3).fill(0.2), index: Uint32Array.from([0, 1, 2]) };
    const { patches, owner } = planPatches(flat, Uint8Array.from([1]), O);
    expect([...owner]).toEqual([0]);
    for (const v of [patches[0]!.w, patches[0]!.h, patches[0]!.u0, patches[0]!.v0]) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('packPatches(모양대로 채워 넣기)', () => {
  it('어느 두 조각의 칸도 (여백까지) 겹치지 않고, 층 안에 든다', () => {
    const side = 512;
    const layers = packPatches(mesh, plan.patches, plan.owner, side, O.pad);
    expect(layers).toBeGreaterThan(0);
    const taken = new Int32Array(side * side * layers).fill(-1);
    let used = 0;
    plan.patches.forEach((p, k) => {
      expect(p.layer).toBeLessThan(layers);
      const mine = new Set<number>();
      for (let t = 0; t < cliff.length; t++) {
        if (plan.owner[t] !== k) continue;
        rasterize([patchUv(p, corner(t, 0)), patchUv(p, corner(t, 1)), patchUv(p, corner(t, 2))], p.w, p.h, (i, j) => {
          for (let b = -O.pad + 1; b < O.pad; b++) for (let a = -O.pad + 1; a < O.pad; a++) {
            const [x, y] = [p.px + i + a, p.py + j + b];
            if (x >= 0 && y >= 0 && x < side && y < side) mine.add((p.layer * side + y) * side + x);
          }
        });
      }
      for (const c of mine) {
        expect(taken[c] === -1 || taken[c] === k).toBe(true);
        taken[c] = k;
      }
      used += mine.size;
    });
    // 네모째 놓을 때보다 알차다.
    expect(used / plan.patches.reduce((a, p) => a + p.w * p.h, 0)).toBeGreaterThan(0.4);
  });
});
