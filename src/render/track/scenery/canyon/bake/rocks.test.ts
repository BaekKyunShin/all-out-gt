import { describe, expect, it } from 'vitest';
import { ROCK_CLEAR, scatterRocks, type RockSite } from './rocks';

/** 길은 z = 0(벽 ±8m), 절벽의 발치는 z = 60. */
const site: RockSite = {
  away: (_x, z) => Math.max(0, Math.abs(z) - 8),
  slope: (x) => (x < -70 ? 1.2 : 0.2),
  cliff: (_x, z) => ({ away: Math.max(0, 60 - z), tall: 60 }),
  ledge: (x) => (x > 70 ? 1 : 0),
  cover: () => 0.3,
};
const box = { x0: -100, z0: -100, x1: 100, z1: 100 };
const list = scatterRocks(site, box);
const inside = (f: (z: number, x: number) => boolean) => list.filter((r) => f(r.z, r.x));

describe('scatterRocks(굴러 떨어진 바위)', () => {
  it('절벽 밑에 몰리고, 들에는 드물다', () => {
    const foot = inside((z, x) => z > 40 && z < 60 && Math.abs(x) < 60).length / (20 * 120);
    const field = inside((z, x) => z < -40 && z > -60 && Math.abs(x) < 60).length / (20 * 120);
    expect(foot).toBeGreaterThan(field * 3);
    expect(field).toBeGreaterThan(0);
  });

  it('절벽 밑에는 크고 작은 것이 섞여 있고, 큰 것일수록 드물다', () => {
    const foot = inside((z) => z > 30 && z < 60).map((r) => r.h);
    const share = (m: number): number => foot.filter((h) => h > m).length / foot.length;
    expect(share(1)).toBeGreaterThan(0.03);
    expect(share(1)).toBeLessThan(0.3);
    expect(share(2)).toBeLessThan(share(1) / 2);
    expect(Math.max(...foot)).toBeLessThanOrEqual(3.6);
  });

  it('길 벽을 침범하지 않는다: 바위의 반지름까지 벽 밖이고, 큰 바위는 더 물러난다', () => {
    for (const r of list) expect(site.away(r.x, r.z)).toBeGreaterThan(ROCK_CLEAR + r.h * 0.5);
    expect(Math.min(...list.filter((r) => r.h > 1.5).map((r) => site.away(r.x, r.z)))).toBeGreaterThan(4);
  });

  it('가파른 바위벽에는 얹히지 않고, 턱진 비탈에는 돌이 더 많다', () => {
    expect(inside((_z, x) => x < -70)).toHaveLength(0);
    expect(inside((z, x) => z < -20 && x > 72).length).toBeGreaterThan(inside((z, x) => z < -20 && x > -28 && x < 0).length * 1.5);
  });

  it('같은 자료면 언제나 같은 자리다', () => {
    expect(scatterRocks(site, box)).toEqual(list);
  });
});
