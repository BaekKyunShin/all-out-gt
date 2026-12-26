import { describe, expect, it } from 'vitest';
import { carve, type RoadPoint } from './carve';
import { makeRaster, sample, type Raster } from './raster';

const road = (f: (s: number) => [x: number, y: number, z: number], n: number, bank = 0): RoadPoint[] =>
  Array.from({ length: n }, (_, s) => {
    const [x, y, z] = f(s);
    // 남(+z)으로 달린다 → 왼쪽은 동(+x).
    return { x, y, z, lx: 1, lz: 0, slope: bank, half: 9, left: 12, right: 12 };
  });
const field = (f: (x: number, z: number) => number, w = 401): Raster => {
  const r = makeRaster(w, 201, 1, -200, 0);
  for (let j = 0; j < r.h; j++) for (let i = 0; i < w; i++) r.data[j * w + i] = f(i - 200, j);
  return r;
};
const straight = road((s) => [0, 10, s], 201);

describe('carve(도로에 맞춰 땅을 깎고 돋우기)', () => {
  it('벽 안에서는 땅이 노면보다 늘 0.12m 넘게 낮고, 기울인 노면도 따라간다', () => {
    const { height } = carve(field(() => 40), straight);
    for (let x = -12; x <= 12; x += 2) expect(sample(height, x, 100)).toBeLessThanOrEqual(10 - 0.119);
    const banked = carve(field(() => 40), road((s) => [0, 10, s], 201, 0.05)).height;
    expect(sample(banked, 8, 100)).toBeCloseTo(10 + 8 * 0.05 - 0.12, 2);
    expect(sample(banked, -8, 100)).toBeCloseTo(10 - 8 * 0.05 - 0.12, 2);
    // 도로 폭 밖(길옆 풀)은 가장자리 높이로 평평하다.
    expect(sample(banked, 11, 100)).toBeCloseTo(10 + 9 * 0.05 - 0.12, 2);
  });

  it('오르막에서도 벽 안은 노면을 그대로 따르고(위로도 아래로도 0.2m 안), 벽 바로 밖은 단이 지지 않는다', () => {
    const climb = road((s) => [0, 10 + s * 0.12, s], 201);
    for (const land of [60, -30]) {
      const { height } = carve(field(() => land), climb);
      for (let z = 20; z <= 180; z += 7) {
        for (const x of [-11, -4, 0, 6, 12]) {
          const gap = 10 + z * 0.12 - sample(height, x, z);
          expect(gap).toBeGreaterThan(0.05);
          expect(gap).toBeLessThan(0.2);
        }
        expect(Math.abs(sample(height, 14, z) - (10 + z * 0.12))).toBeLessThan(1.1);
      }
    }
  });

  it('높은 땅은 벽에서 5m까지 완만하게(0.55), 그 뒤 가파르게(1.7) 깎는다', () => {
    const { height, cut } = carve(field(() => 60), straight);
    const at = (d: number): number => sample(height, 12.6 + d, 100) - (10 - 0.12);
    expect(at(4)).toBeCloseTo(2.2, 1);
    expect(at(15)).toBeCloseTo(2.75 + 10 * 1.7, 0);
    expect(sample(cut, 20, 100)).toBeGreaterThan(10);
  });

  it('깎은 비탈의 꼭대기는 칼처럼 꺾이지 않고 둥글다(1m에 기울기가 1보다 덜 바뀐다)', () => {
    const { height } = carve(field(() => 24), straight);
    let sharp = 0;
    for (let x = 14; x < 60; x++) {
      const bend = sample(height, x + 1, 100) - 2 * sample(height, x, 100) + sample(height, x - 1, 100);
      sharp = Math.max(sharp, Math.abs(Math.min(0, bend)));
    }
    expect(sharp).toBeGreaterThan(0.1);
    expect(sharp).toBeLessThan(0.8);
  });

  it('낮은 땅은 0.6 비탈로 돋운다', () => {
    const { height, cut } = carve(field(() => -30), straight);
    expect(sample(height, 12.6 + 20, 100)).toBeCloseTo(10 - 0.12 - 12, 1);
    expect(sample(cut, 20, 100)).toBeLessThan(-10);
  });

  it('벽에서 60m 밖은 원래 높이 그대로다', () => {
    const src = field((x, z) => 300 + 0.3 * x + Math.sin(z));
    const { height } = carve(src, straight);
    for (const x of [-120, 90, 150]) expect(sample(height, x, 77)).toBe(sample(src, x, 77));
  });

  it('높이가 크게 다른 두 구간이 가까우면 두 벽 밑은 지키면서 그 사이를 매끄럽게 잇는다', () => {
    const upper = straight.map((p) => ({ ...p, x: 40, y: 34 }));
    const { height } = carve(field(() => 20), [...straight, ...upper]);
    expect(sample(height, 11, 100)).toBeLessThan(10);
    expect(sample(height, 29, 100)).toBeCloseTo(34 - 0.12, 1);
    for (let x = 12; x < 28; x++) {
      const d = sample(height, x + 1, 100) - sample(height, x, 100);
      expect(d).toBeGreaterThan(-0.01);
      expect(d).toBeLessThan(5);
    }
  });

  it('벽 안쪽 깊이는 가운데가 가장 깊고, 벽 밖은 0이다', () => {
    const flat = makeRaster(80, 80, 1, -40, -40);
    const road = Array.from({ length: 81 }, (_, k) => ({ x: 0, y: 0, z: k - 40, lx: 1, lz: 0, slope: 0, half: 7, left: 10, right: 12 }));
    const { under } = carve(flat, road);
    const at = (x: number): number => under.data[40 * 80 + x + 40]!;
    expect(at(0)).toBeGreaterThan(9);
    expect(at(8)).toBeCloseTo(2.6, 1);
    expect(at(14)).toBe(0);
    expect(at(-14)).toBe(0);
    expect(at(-11)).toBeGreaterThan(0);
  });
});
