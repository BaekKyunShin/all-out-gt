import { describe, expect, it } from 'vitest';
import { BRUSH_KINDS, brushTiles } from './brushParts';
import type { Footing } from './foothold';
import type { Spot } from './spotFile';

const ground = (x: number, z: number): Footing | undefined => (x > 700 ? undefined : { y: 0.1 * x - 0.05 * z, nx: 0, ny: 1, nz: 0, open: 0.8 });
const spots: Spot[] = Array.from({ length: 4000 }, (_, k) => ({ x: -600 + ((k * 7919) % 1400), z: -700 + ((k * 104729) % 1400), h: 0.3 + (k % 11) * 0.2, kind: k % BRUSH_KINDS.length }));
/** z = 0을 따라 뻗은 길. */
const road = Float32Array.from({ length: 200 * 2 }, (_, k) => (k % 2 ? 0 : -800 + Math.floor(k / 2) * 8));
const tiles = brushTiles(spots, ground, road, 1);

describe('덤불 자리 → 그리기 묶음', () => {
  it('땅이 있는 자리마다 정확히 한 묶음에 한 번 들어간다', () => {
    const total = tiles.reduce((a, t) => a + t.count, 0);
    expect(total).toBe(spots.filter((s) => s.x <= 700).length);
    const keys = new Set(tiles.flatMap((t) => Array.from({ length: t.count }, (_, k) => `${t.spot[k * 4]},${t.spot[k * 4 + 2]}`)));
    expect(keys.size).toBe(new Set(spots.filter((s) => s.x <= 700).map((s) => `${Math.fround(s.x)},${Math.fround(s.z)}`)).size);
  });

  it('밑동이 땅에 닿는다: 판의 아래 끝은 그 종의 밑동만큼만 땅 아래다', () => {
    for (const t of tiles) for (let k = 0; k < t.count; k += 13) {
      const [x, y, z, size] = [0, 1, 2, 3].map((c) => t.spot[k * 4 + c]!) as [number, number, number, number];
      const kind = BRUSH_KINDS[t.plant[k * 4 + 1]!]!;
      const scale = size / kind.tall;
      expect(y).toBeCloseTo(ground(x, z)!.y + kind.bottom * scale - (kind.rock ? 0.16 : 0.04) * scale * kind.height, 1);
      expect(y).toBeLessThan(ground(x, z)!.y);
    }
  });

  it('길 가까이와 멀리는 따로 묶이고, 공이 제 식물을 모두 덮는다', () => {
    expect(new Set(tiles.map((t) => t.near))).toEqual(new Set([true, false]));
    for (const t of tiles) for (let k = 0; k < t.count; k++) {
      const [x, y, z, size] = [0, 1, 2, 3].map((c) => t.spot[k * 4 + c]!) as [number, number, number, number];
      expect(Math.hypot(x - t.sphere[0], y - t.sphere[1], z - t.sphere[2])).toBeLessThanOrEqual(t.sphere[3]);
      expect(Math.hypot(x - t.sphere[0], y + size - t.sphere[1], z - t.sphere[2])).toBeLessThanOrEqual(t.sphere[3] + 1e-3);
      if (Math.abs(z) < 60) expect(t.near).toBe(true);
      if (Math.abs(z) > 160) expect(t.near).toBe(false);
    }
  });

  it('묶음 수는 상한 안이다(그리기 횟수)', () => {
    expect(tiles.filter((t) => t.near).length).toBeLessThanOrEqual(24);
    expect(tiles.filter((t) => !t.near).length).toBeLessThanOrEqual(16);
  });

  it('낮은 품질에서는 그림자를 드리우는 가까운 묶음이 좁다', () => {
    const widest = (list: typeof tiles): number => Math.max(...list.filter((t) => t.near).flatMap((t) => Array.from({ length: t.count }, (_, k) => Math.abs(t.spot[k * 4 + 2]!))));
    expect(widest(tiles)).toBeGreaterThan(90);
    expect(widest(brushTiles(spots, ground, road, 0.55))).toBeLessThan(80);
  });

  it('낮은 품질은 작은 것부터 고르게 솎고 큰 것은 남긴다', () => {
    const thin = brushTiles(spots, ground, road, 0.5);
    const count = (l: typeof tiles, big: boolean): number => l.reduce((a, t) => a + Array.from({ length: t.count }, (_, k) => t.spot[k * 4 + 3]! / BRUSH_KINDS[t.plant[k * 4 + 1]!]!.tall * BRUSH_KINDS[t.plant[k * 4 + 1]!]!.height).filter((h) => h > 1.4 === big).length, 0);
    expect(count(thin, true)).toBe(count(tiles, true));
    expect(count(thin, false) / count(tiles, false)).toBeGreaterThan(0.42);
    expect(count(thin, false) / count(tiles, false)).toBeLessThan(0.58);
  });
});
