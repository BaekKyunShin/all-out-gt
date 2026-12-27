import { describe, expect, it } from 'vitest';
import { makeRaster, type Raster } from '../../land/bake/raster';
import { findTreetops, packTrees, placeTrees, TREE_BYTES, unpackTrees, type TreeBox } from './treetops';

const N = 160;
/** 나무 높이 자료 꼴(1m 칸, 값 = 높이 × 4). */
const canopy = (f: (x: number, z: number) => number): Raster => {
  const r = makeRaster(N, N, 1, 0, 0);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) r.data[j * N + i] = Math.max(0, f(i, j)) * 4;
  return r;
};
const cone = (x: number, z: number, cx: number, cz: number, h: number, r: number): number => h * (1 - Math.hypot(x - cx, z - cz) / r) + 0.4 * Math.sin(x * 2.1) * Math.cos(z * 1.7);

describe('findTreetops(표면 높이에서 나무 꼭대기 찾기)', () => {
  it('원뿔 셋이면 꼭대기 셋: 자리는 1m, 키는 1m 안에서 맞는다', () => {
    const c = canopy((x, z) => Math.max(cone(x, z, 30, 40, 22, 4), cone(x, z, 41, 44, 15, 3.5), cone(x, z, 100, 90, 28, 5)));
    const t = findTreetops(c).sort((a, b) => a.x - b.x);
    expect(t).toHaveLength(3);
    for (const [k, [x, z, h]] of ([[30, 40, 22], [41, 44, 15], [100, 90, 28]] as const).entries()) {
      expect(Math.hypot(t[k]!.x - x, t[k]!.z - z)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(t[k]!.h - h)).toBeLessThan(1);
    }
  });

  it('매끈한 지붕(맞배)은 나무가 아니다', () => {
    const roof = canopy((x, z) => (x > 50 && x < 64 && z > 50 && z < 70 ? 9 - Math.abs(x - 57) * 0.5 : 0));
    expect(findTreetops(roof)).toHaveLength(0);
  });

  it('낮은 덤불(3.5m 아래)은 세우지 않는다', () => {
    expect(findTreetops(canopy((x, z) => cone(x, z, 60, 60, 3, 3)))).toHaveLength(0);
  });
});

describe('placeTrees(설 수 있는 나무만)', () => {
  const at = { room: () => Infinity, ground: (x: number) => x * 0.1, steep: () => 0.2, away: () => 500, seen: () => true, leaf: () => 0, lit: [() => 1, () => 0] };
  const tops = [{ x: 10, z: 10, h: 20 }, { x: 50, z: 10, h: 12 }];

  it('가파른 바위(45° 넘음) · 벽 3m 안 · 안 보이는 자리에는 두지 않는다', () => {
    expect(placeTrees(tops, at)).toHaveLength(2);
    expect(placeTrees(tops, { ...at, steep: (x) => (x < 20 ? 1.1 : 0) })).toHaveLength(1);
    expect(placeTrees(tops, { ...at, away: (x) => (x < 20 ? 2.9 : 3.1) })).toHaveLength(1);
    expect(placeTrees(tops, { ...at, seen: (x) => x < 20 })).toHaveLength(1);
  });

  it('집에 파고드는 나무는 두지 않는다: 수관이 벽에 닿지 않게, 넓은 잎은 더 멀리', () => {
    const near = { ...at, room: (x: number) => (x < 20 ? 2 : 2.1) };
    expect(placeTrees(tops, near).map((t) => t.x)).toEqual([50]);
    expect(placeTrees(tops, { ...near, leaf: () => 1 })).toHaveLength(0);
  });

  it('밑동은 땅에 붙고, 잎이 넓은 나무는 넓은 잎으로 갈린다', () => {
    const t = placeTrees(tops, { ...at, leaf: (x) => (x > 20 ? 1 : 0) });
    expect(t.map((q) => q.y)).toEqual([1, 5]);
    expect(t.map((q) => q.leaf)).toEqual([false, true]);
  });

  it('길에서 가까운 나무부터 차례로 놓는다(품질이 낮으면 뒤에서부터 뺀다)', () => {
    const t = placeTrees(tops, { ...at, away: (x) => 100 - x });
    expect(t[0]!.x).toBe(50);
  });
});

describe('packTrees', () => {
  it('묶고 풀면 자리 0.1m · 높이 0.05m · 키 0.2m 안에서 같다', () => {
    const box: TreeBox = { x0: -2200, z0: -1800, w: 5000, h: 4000, y0: -200, dy: 900 };
    const list = Array.from({ length: 300 }, (_, k) => ({ x: -2200 + k * 16.37, y: -199 + k * 2.9, z: -1800 + k * 13.1, h: 4 + (k % 40), leaf: k % 7 === 0, away: k, lit: [1, (k % 4) / 3, 0] }));
    const bytes = packTrees(list, box);
    expect(bytes).toHaveLength(300 * TREE_BYTES);
    unpackTrees(bytes, box).forEach((t, k) => {
      expect(Math.abs(t.x - list[k]!.x)).toBeLessThan(0.1);
      expect(Math.abs(t.z - list[k]!.z)).toBeLessThan(0.1);
      expect(Math.abs(t.y - list[k]!.y)).toBeLessThan(0.05);
      expect(Math.abs(t.h - list[k]!.h)).toBeLessThan(0.2);
      expect(t.leaf).toBe(list[k]!.leaf);
      t.lit.forEach((v, q) => expect(v).toBeCloseTo(list[k]!.lit[q]!, 5));
    });
  });
});
