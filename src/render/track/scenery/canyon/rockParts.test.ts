import { describe, expect, it } from 'vitest';
import { bumpySurface } from '../land/surfaceTestKit';
import { BRUSH_KINDS } from './brushParts';
import type { Footing } from './foothold';
import type { RockShape } from './rockFile';
import { rockParts } from './rockParts';
import type { Spot } from './spotFile';

const shapes: RockShape[] = [4, 5, 6, 7].map((n) => ({ tall: 0.5, surface: bumpySurface(n, 255) }));
const ground = (x: number): Footing | undefined => (x > 80 ? undefined : { y: 5, nx: 0.1, ny: 0.99, nz: -0.1, open: 0.6 });
const road = Float32Array.from({ length: 80 }, (_, k) => (k % 2 ? 0 : -160 + Math.floor(k / 2) * 8));
const spots: Spot[] = Array.from({ length: 900 }, (_, k) => ({ x: -150 + ((k * 7919) % 300), z: -300 + ((k * 104729) % 600), h: 0.2 + (k % 40) * 0.07, kind: k % 4 }));
const { boulders, pebbles, shapes: made } = rockParts({ shapes, spots }, ground, road);

describe('rockParts(바위를 메시와 그림판으로 가르기)', () => {
  it('땅이 있는 바위는 메시 아니면 그림판, 둘 중 하나로만 선다', () => {
    const placed = boulders.length + pebbles.filter((p) => ground(p.x)).length;
    expect(placed).toBe(spots.filter((s) => s.x <= 80).length);
  });

  it('길가의 큰 바위만 메시다: 길에서 먼 것과 작은 것은 그림판', () => {
    for (const b of boulders) {
      expect(Math.abs(b.z)).toBeLessThan(130);
      expect(b.size).toBeGreaterThanOrEqual(0.7);
      expect([b.y, b.nx, b.nz, b.open]).toEqual([5, 0.1, -0.1, 0.6]);
    }
    expect(boulders.length).toBeGreaterThan(20);
    for (const p of pebbles) expect(BRUSH_KINDS[p.kind]!.rock).toBe(true);
    expect(pebbles.some((p) => Math.abs(p.z) < 40 && p.h > 0.7)).toBe(false);
  });

  it('낮은 품질에서는 길에 더 가까운 것만 메시다(바위가 사라지지는 않는다)', () => {
    const lean = rockParts({ shapes, spots }, ground, road, 0.55);
    expect(lean.boulders.length).toBeLessThan(boulders.length * 0.75);
    expect(lean.boulders.length).toBeGreaterThan(10);
    for (const b of lean.boulders) expect(Math.abs(b.z)).toBeLessThan(90);
    expect(lean.boulders.length + lean.pebbles.filter((p) => ground(p.x)).length).toBe(boulders.length + pebbles.filter((p) => ground(p.x)).length);
  });

  it('모양은 게임의 좌표로 풀린다: 가장 긴 변이 1을 넘지 않는다', () => {
    expect(made).toHaveLength(4);
    for (const s of made) {
      for (const v of s.position) expect(Math.abs(v)).toBeLessThanOrEqual(0.51);
      expect(s.index.length).toBeGreaterThan(0);
      expect(s.sky.length).toBe(s.position.length / 3);
    }
  });
});
