import { describe, expect, it } from 'vitest';
import { makeRaster } from '../../land/bake/raster';
import { panorama, risesTo } from './skyline';

const EYE = { x: 0, y: 40, z: 0 };
const N = 500;
/** 100m 칸, 동남쪽 (20km, 20km)에 높이 2,540m의 원뿔 봉우리 하나. 나머지는 0m. */
const land = makeRaster(N, N, 100, 0, 0);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) land.data[j * N + i] = Math.max(0, 2540 - Math.hypot(i * 100 - 20_000, j * 100 - 20_000) * 0.5);
const p = panorama(land, EYE, { from: 30, to: 60, columns: 600, low: -0.5, high: 5.5, rows: 240 });

/** 봉우리가 보여야 하는 앙각(도): 지구가 굽은 만큼 낮다. */
const flat = Math.hypot(20_000, 20_000);
const want = (Math.atan2(2540 - 40 - risesTo(flat), flat) * 180) / Math.PI;

describe('panorama(먼 산을 하늘 띠로)', () => {
  it('봉우리의 방위와 앙각이 지형과 0.1° 안에서 맞는다', () => {
    let best = 0;
    for (let c = 1; c < 600; c++) if (p.ridge[c]! > p.ridge[best]!) best = c;
    expect(30 + ((best + 0.5) / 600) * 30).toBeCloseTo(45, 0);
    expect(Math.abs(p.ridge[best]! - want)).toBeLessThan(0.1);
  });

  it('지구가 굽은 만큼 낮아 보인다: 28km 밖에서 50m 남짓', () => {
    expect(risesTo(flat)).toBeGreaterThan(45);
    expect(risesTo(flat)).toBeLessThan(65);
  });

  it('능선 아래의 칸은 그 방향에서 처음 만나는 땅이고, 위는 비어 있다', () => {
    const c = 300;
    const at = (deg: number): number => Math.floor(((5.5 - deg) / 6) * 240) * 600 + c;
    expect(p.hit[at(p.ridge[c]! + 0.3)]).toBe(-1);
    const k = p.hit[at(want * 0.5)]!;
    expect(k).toBeGreaterThanOrEqual(0);
    const [x, z] = [(k % N) * 100, Math.floor(k / N) * 100];
    // 앞면(눈 쪽)의 비탈이다.
    expect(Math.hypot(x, z)).toBeLessThan(flat);
    expect(land.data[k]!).toBeGreaterThan(800);
  });
});

describe('panorama의 near(게임의 땅이 덮는 곳은 건너뛴다)', () => {
  it('가까운 언덕은 능선에 나타나지 않고, 그 뒤의 봉우리만 남는다', () => {
    const hill = makeRaster(N, N, 100, 0, 0);
    hill.data.set(land.data);
    for (let j = 28; j < 34; j++) for (let i = 28; i < 34; i++) hill.data[j * N + i] = 900;
    const box = { from: 30, to: 60, columns: 300, low: -0.5, high: 12, rows: 120 };
    expect(Math.max(...panorama(hill, EYE, box).ridge)).toBeGreaterThan(8);
    expect(Math.max(...panorama(hill, EYE, { ...box, near: 9000 }).ridge)).toBeCloseTo(want, 0);
  });
});
