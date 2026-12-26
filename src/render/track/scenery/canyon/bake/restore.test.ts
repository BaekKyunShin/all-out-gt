import { describe, expect, it } from 'vitest';
import { makeRaster, sample } from '../../../scenery/land/bake/raster';
import { lowSurface, restoreRock, topSurface } from './restore';

const N = 160;
const STEP = 0.5;
/** 80m 사방. 정리된 지형 자료는 (0, 0)의 탑을 15m 원뿔로 깎아 두었다. */
const dem = (x: number, z: number): number => 10 + x * 0.05 + Math.max(0, 15 - Math.hypot(x, z) * 1.5);
/** 실제: 한 변 8m · 높이 40m인 네모 탑. */
const real = (x: number, z: number): number => (Math.abs(x) < 4 && Math.abs(z) < 4 ? 50 : 10 + x * 0.05);

function scan(extra: readonly [number, number, number][] = [], holes = 0.15): Float32Array {
  const out: number[] = [];
  let seed = 7;
  const rnd = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let j = 0; j < N * 2; j++) for (let i = 0; i < N * 2; i++) {
    if (rnd() < 0.5 + holes / 2) continue;
    const x = -40 + (i + rnd()) * 0.25;
    const z = -40 + (j + rnd()) * 0.25;
    out.push(x, real(x, z) + (rnd() - 0.5) * 0.1, z);
  }
  for (const p of extra) out.push(p[0], p[1], p[2]);
  return Float32Array.from(out);
}
/** 반지름 2m, 키 4m인 나무. */
const tree = (cx: number, cz: number): [number, number, number][] => Array.from({ length: 200 }, (_, k) => [cx + Math.cos(k) * (k / 100), 10 + cx * 0.05 + 4 - k / 100, cz + Math.sin(k) * (k / 100)]);

const grid = () => makeRaster(N, N, STEP, -40 + STEP / 2, -40 + STEP / 2);

describe('topSurface(칸마다 가장 높은 점)', () => {
  it('가장 높은 점을 남기고, 점이 없는 칸은 비워 둔다', () => {
    const r = topSurface(Float32Array.from([-39.9, 3, -39.9, -39.8, 7, -39.7, 0.1, 5, 0.1, 999, 1, 0]), grid());
    expect(r.data[0]).toBe(7);
    expect(r.data[80 * N + 80]).toBe(5);
    expect(r.data[5]).toBe(-Infinity);
  });
});

describe('restoreRock(지형 자료가 깎은 바위 되살리기)', () => {
  const run = (extra: [number, number, number][] = []) => restoreRock(topSurface(scan(extra), grid()), dem);

  it('원뿔로 깎인 탑이 제 높이와 수직 벽을 되찾는다', () => {
    const { height, rock } = run();
    expect(sample(height, 0, 0)).toBeCloseTo(50, 0);
    expect(sample(height, 3, -3)).toBeCloseTo(50, 0);
    // 벽 바깥 2m는 이미 땅이다: 원뿔의 비탈(지형 자료)이 남지 않는다.
    expect(sample(height, 6.5, 0)).toBeLessThan(12);
    expect(rock[80 * N + 80]).toBe(1);
  });

  it('나무(5m 아래)는 되살리지 않고 땅으로 둔다', () => {
    const { height } = run(tree(25, 20));
    expect(sample(height, 25, 20)).toBeCloseTo(dem(25, 20), 0);
  });

  it('외톨이 점(새 · 잡음)은 버린다: 몇 개가 뭉쳐 있어도', () => {
    const { height } = run([[-25, 90, -20], [1, 95, 1], ...[0, 0.3, 0.6, 0.9].map((d): [number, number, number] => [-15 + d, 80 + d, 25])]);
    expect(sample(height, -25, -20)).toBeLessThan(12);
    expect(sample(height, 1, 1)).toBeLessThan(52);
    expect(sample(height, -14.6, 25)).toBeLessThan(12);
  });

  it('탑에 붙은 가는 바늘(폭 1m)은 깎고, 탑은 그대로 둔다', () => {
    const needle = Array.from({ length: 60 }, (_, k): [number, number, number] => [2 + (k % 4) * 0.25, 60 + k * 0.4, 2 + (k % 3) * 0.3]);
    const { height } = run(needle);
    expect(sample(height, 2.3, 2.3)).toBeLessThan(55);
    expect(sample(height, -2, -2)).toBeCloseTo(50, 0);
  });

  it('공중에 뭉쳐 뜬 잡티 구름은 지운다(레이저가 뚫고 지나가 그 밑에 땅의 점도 있다). 탑은 그대로다', () => {
    let seed = 11;
    const rnd = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    // 칸마다 두세 점(실제 고리의 밀도).
    const cloud = Array.from({ length: 36 }, (): [number, number, number] => [22 + rnd() * 6, 30 + rnd() * 50, -30 + rnd() * 9]);
    // 2m 칸: 칸마다 땅의 점이 있다.
    const wide = () => makeRaster(40, 40, 2, -39, -39);
    const points = scan(cloud);
    const cleaned = restoreRock(topSurface(points, wide()), dem, lowSurface(points, wide())).height;
    for (let z = -33; z < -18; z++) for (let x = 19; x < 31; x++) expect(sample(cleaned, x, z)).toBeLessThan(14);
    const plain = restoreRock(topSurface(scan(), wide()), dem).height;
    for (const [x, z] of [[0, 0], [1, -1], [-3, 3], [9, 0]] as const) expect(sample(cleaned, x, z)).toBeCloseTo(sample(plain, x, z), 0);
    expect(sample(cleaned, 0, 0)).toBeCloseTo(50, 0);
  });

  it('땅속으로 꺼진 점(되튄 레이저)은 버린다: 탑 곁이라도 둘레의 가장 낮은 땅보다 6m 넘게 낮으면 잡음이다', () => {
    // 그 칸에 다른 점이 없게 비운 뒤 땅속 점 하나만 남긴다.
    const p = scan([], 0).filter((_, k, all) => {
      const at = k - (k % 3);
      return Math.hypot(all[at]! - 6, all[at + 2]! - 6) > 1;
    });
    const top = topSurface(Float32Array.from([...p, 6, -90, 6]), grid());
    const { height } = restoreRock(top, dem);
    expect(sample(height, 6, 6)).toBeGreaterThan(4);
  });

  it('얇은 바위(폭 2m)는 외톨이가 아니다', () => {
    const fin = Array.from({ length: 900 }, (_, k): [number, number, number] => [-20 + (k % 9) * 0.25, 40, -10 + Math.floor(k / 9) * 0.12]);
    expect(sample(run(fin).height, -19, -4)).toBeCloseTo(40, 0);
  });

  it('점이 없던 칸도 빈틈없이 메운다', () => {
    const { height } = run();
    expect(height.data.every((v) => Number.isFinite(v))).toBe(true);
  });
});
