import { describe, expect, it } from 'vitest';
import { FOREST_KINDS, plantForest, SINK, type ForestPart } from './forest';

type Tree = Parameters<typeof plantForest>[0][number];

/** 길에서 멀어지는 차례로 늘어놓은 숲: 앞 100그루는 길가(120m), 1,000그루까지는 900m 안. */
const N = 6000;
const trees: Tree[] = Array.from({ length: N }, (_, k) => ({
  x: Math.cos(k * 2.4) * (30 + k * 0.4), z: Math.sin(k * 2.4) * (30 + k * 0.4), y: 50 + (k % 90), h: 4 + ((k * 7) % 33), leaf: k % 5 === 0, lit: [1, 1 / 3, 0],
}));
const within = { 120: 100, 900: 1000 };
const parts = (density: number): ForestPart[] => {
  const f = plantForest(trees, within, density);
  return [f.near, ...f.far];
};
const total = (list: readonly ForestPart[]): number => list.reduce((s, p) => s + p.count, 0);

describe('plantForest(나무 자리 → 그리기 묶음)', () => {
  it('모든 나무가 정확히 한 묶음에 들고, 그림자를 드리우는 묶음은 길가 나무뿐이다', () => {
    const all = parts(1);
    expect(total(all)).toBe(N);
    expect(all[0]!.count).toBe(100);
    expect(new Set(all.flatMap((p) => Array.from({ length: p.count }, (_, k) => `${p.spot[k * 4]},${p.spot[k * 4 + 2]}`))).size).toBe(N);
  });

  it('묶음은 스무 개를 넘지 않고, 저마다의 공이 나무 끝까지 덮는다', () => {
    const all = parts(1);
    expect(all.length).toBeLessThanOrEqual(21);
    for (const p of all) {
      const [cx, cy, cz, r] = p.sphere;
      for (let k = 0; k < p.count; k++) {
        const [x, y, z, size] = [0, 1, 2, 3].map((c) => p.spot[k * 4 + c]!) as [number, number, number, number];
        for (const top of [y, y + size]) expect(Math.hypot(x - cx, top - cy, z - cz)).toBeLessThanOrEqual(r + 0.01);
      }
    }
  });

  it('성기게 심으면(낮음 품질) 먼 숲에서만 솎고 길에서 900m 안은 그대로 둔다', () => {
    const all = parts(0.55);
    expect(all[0]!.count).toBe(100);
    expect(total(all) / N).toBeCloseTo(0.55, 1);
    const kept = new Set(all.flatMap((p) => Array.from({ length: p.count }, (_, k) => p.spot[k * 4]!)));
    for (const t of trees.slice(0, 1000)) expect(kept.has(Math.fround(t.x))).toBe(true);
  });

  it('나무 끝이 라이다로 잰 키에 오고(밑동은 땅에 조금 묻힌다), 넓은 잎은 넓은 잎 그림을 쓴다', () => {
    const { near } = plantForest(trees, within, 1);
    for (let k = 0; k < near.count; k++) {
      const t = trees[k]!;
      const kind = FOREST_KINDS[near.tree[k * 4 + 1]!]!;
      expect(kind.key === 'broadleaf').toBe(t.leaf);
      const size = near.spot[k * 4 + 3]!;
      expect(near.spot[k * 4 + 1]! + size * ((kind.height - kind.bottom) / kind.size)).toBeCloseTo(t.y - SINK + t.h, 0);
    }
  });

  it('해가 닿는 정도(산 그림자)를 시간대마다 싣는다', () => {
    const { near } = plantForest(trees, within, 1);
    expect([...near.lit.slice(0, 3)]).toEqual([255, 85, 0]);
  });
});
