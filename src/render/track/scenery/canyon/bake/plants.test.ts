import { describe, expect, it } from 'vitest';
import { PLANT_CLEAR, PLANTS, plantBrush, type Blob, type Plant, type PlantSite } from './plants';

/** 동서로 뻗은 길(z = 0, 벽은 ±8m), 북쪽은 무성하고 남쪽은 헐벗었다. x > 60은 바위. */
const site: PlantSite = {
  away: (_x, z) => Math.max(0, Math.abs(z) - 8),
  slope: (x) => (x < -60 ? 0.9 : 0.05),
  rock: (x) => x > 60,
  cover: (_x, z) => (z > 0 ? 1 : 0),
};
const box = { x0: -90, z0: -90, x1: 90, z1: 90 };
const blobs: Blob[] = [
  { x: 0, z: 40, r: 3.2, green: 0.8 },
  { x: 20, z: 40, r: 0.7, green: 0.55 },
  { x: -20, z: 30, r: 1.6, green: 0.75 },
  { x: 5, z: 9, r: 0.8, green: 0.6 },
  { x: 70, z: 40, r: 1, green: 0.6 },
];
const list = plantBrush(blobs, site, box);
const near = (x: number, z: number, d: number): Plant[] => list.filter((p) => Math.hypot(p.x - x, p.z - z) < d);
const tree = (p: Plant): boolean => PLANTS[p.kind] === 'juniper' || PLANTS[p.kind] === 'pinyon';

describe('plantBrush(덤불 심기)', () => {
  it('항공사진의 자리에는 크기에 맞는 것이 선다: 큰 것은 나무, 작은 것은 낮은 덤불', () => {
    const at = (b: Blob): Plant => list.find((p) => p.x === b.x && p.z === b.z)!;
    expect(tree(at(blobs[0]!))).toBe(true);
    expect(at(blobs[0]!).h).toBeGreaterThan(2);
    expect(tree(at(blobs[1]!))).toBe(false);
    expect(at(blobs[1]!).h).toBeLessThan(1.1);
    expect(tree(at(blobs[2]!))).toBe(false);
    expect(at(blobs[2]!).h).toBeGreaterThan(at(blobs[1]!).h);
  });

  it('벽 바로 뒤와 바위 위에는 아무것도 없다', () => {
    for (const p of list) {
      expect(site.away(p.x, p.z)).toBeGreaterThanOrEqual(PLANT_CLEAR);
      expect(p.x).toBeLessThanOrEqual(60);
    }
  });

  it('사이를 채우는 것은 무성한 쪽이 훨씬 촘촘하고, 가파른 비탈은 성기다', () => {
    const count = (f: (p: Plant) => boolean): number => list.filter(f).length;
    const lush = count((p) => p.z > 12 && Math.abs(p.x) < 55);
    const bare = count((p) => p.z < -12 && Math.abs(p.x) < 55);
    expect(lush).toBeGreaterThan(bare * 2.5);
    expect(bare).toBeGreaterThan(20);
    expect(count((p) => p.z > 12 && p.x < -62) / 28).toBeLessThan((lush / 110) * 0.6);
  });

  it('채우는 것은 서로도, 큰 나무의 수관과도 겹치지 않는다', () => {
    expect(near(0, 40, 1.6)).toHaveLength(1);
    let close = 0;
    for (const a of list) for (const b of list) if (a !== b && Math.hypot(a.x - b.x, a.z - b.z) < 0.45) close++;
    expect(close).toBe(0);
  });

  it('같은 자료면 언제나 같은 자리다', () => {
    expect(plantBrush(blobs, site, box)).toEqual(list);
  });
});
