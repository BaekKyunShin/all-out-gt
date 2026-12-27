import { describe, expect, it } from 'vitest';
import { makeRaster, sample, type Raster } from '../../land/bake/raster';
import type { RoadPoint } from '../../land/bake/carve';
import { grade } from './grade';

const SIZE = 401;
const land = (f: (x: number, z: number) => number): Raster => {
  const h = makeRaster(SIZE, SIZE, 0.5, -100, -100);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) h.data[j * SIZE + i] = f(-100 + i * 0.5, -100 + j * 0.5);
  return h;
};
/** 북 → 남으로 곧게 가는 길(높이 0). 벽까지 양쪽 13m. */
const road: RoadPoint[] = Array.from({ length: 201 }, (_, k) => ({ x: 0, y: 0, z: -100 + k, lx: 1, lz: 0, slope: 0, half: 7, left: 13, right: 13 }));
const contact = makeRaster(26, 26, 8, -100, -100);
contact.data.fill(20);

describe('grade(도로에 맞춰 깎고 돋우기)', () => {
  it('도로와 길옆 어디에서도 땅이 노면 위로 올라오지 않는다', () => {
    const g = grade(land(() => 15), road, contact);
    for (let z = -80; z <= 80; z += 3.3) for (let x = -13; x <= 13; x += 0.7) expect(sample(g.height, x, z)).toBeLessThanOrEqual(-0.1);
  });

  it('벽 바깥 10m 너머의 절벽은 한 칸도 바뀌지 않는다', () => {
    const cliff = land((x) => (x > 26 ? 90 : 4));
    const g = grade(cliff, road, contact);
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
      const x = -100 + i * 0.5;
      if (Math.abs(x) > 24.2 && (x > 26 || cliff.data[j * SIZE + i]! === 4)) expect(g.height.data[j * SIZE + i]).toBe(cliff.data[j * SIZE + i]);
    }
  });

  it('깎은 벽은 평평한 비탈이 아니라 턱과 틈이 있다: 같은 거리에서도 자리마다 높이가 다르고, 디딤과 벽이 번갈아 온다', () => {
    const g = grade(land(() => 18), road, contact);
    const at = (d: number): number[] => Array.from({ length: 60 }, (_, k) => sample(g.height, 13.6 + d, -60 + k * 2));
    const spread = (v: number[]): number => Math.max(...v) - Math.min(...v);
    expect(spread(at(5.5))).toBeGreaterThan(1.5);
    let tread = 0;
    let riser = 0;
    for (let z = -60; z < 60; z += 1.5) for (let d = 3; d < 9; d += 0.5) {
      const s = (sample(g.height, 13.6 + d + 0.5, z) - sample(g.height, 13.6 + d, z)) / 0.5;
      if (s < 1) tread++;
      if (s > 4) riser++;
    }
    expect(tread).toBeGreaterThan(80);
    expect(riser).toBeGreaterThan(80);
  });

  it('낮은 땅은 비탈로 돋워 길이 허공에 뜨지 않고, 먼 땅은 그대로다', () => {
    const g = grade(land(() => -8), road, contact);
    expect(sample(g.height, 14, 0)).toBeGreaterThan(-1);
    expect(sample(g.height, 60, 0)).toBeCloseTo(-8, 5);
  });
});
