import { describe, expect, it } from 'vitest';
import { direction, shadowLine, skyShare, snowCover, sunlit } from './light';
import { makeRaster, sample, type Raster } from './raster';

const N = 401;
const field = (f: (x: number, z: number) => number): Raster => {
  const r = makeRaster(N, N, 2, -400, -400);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) r.data[j * N + i] = f(-400 + i * 2, -400 + j * 2);
  return r;
};

describe('direction(방위·고도 → 방향)', () => {
  it('게임의 해 규칙과 같다: 방위 0 = +z(남), 90 = +x(동)', () => {
    const [x, y, z] = direction(90, 30);
    expect(x).toBeCloseTo(Math.cos(Math.PI / 6), 6);
    expect(y).toBeCloseTo(0.5, 6);
    expect(z).toBeCloseTo(0, 6);
    expect(direction(0, 0)[2]).toBeCloseTo(1, 6);
  });
});

describe('shadowLine(그늘이 닿는 높이)', () => {
  const wall = field((x) => (x > 100 ? 80 : 0));

  it('벽 그늘의 길이 = 높이 ÷ tan(고도)', () => {
    const { line, away } = shadowLine(wall, 90, 45);
    expect(sample(away, 60, 0)).toBeCloseTo(41, -0.5);
    // 벽은 x 100~102 사이에서 선다. 그늘은 x 20 부근까지.
    expect(sample(line, 60, 0)).toBeGreaterThan(30);
    expect(sample(line, 24, 0)).toBeGreaterThan(0);
    expect(sample(line, 14, 0)).toBeLessThan(0);
    expect(sample(line, 60, 0)).toBeCloseTo(80 - 41, -0.5);
  });

  it('비스듬한 방위에서도 같은 길이다(가로·세로 어느 쪽으로 훑든)', () => {
    const a = (30 * Math.PI) / 180;
    // 해 쪽(방위 30°)으로 120m 앞에 가로로 놓인 벽.
    const slant = field((x, z) => (x * Math.sin(a) + z * Math.cos(a) > 120 ? 60 : 0));
    const { line } = shadowLine(slant, 30, 40);
    const reach = 60 / Math.tan((40 * Math.PI) / 180);
    const at = (d: number): number => sample(line, d * Math.sin(a), d * Math.cos(a));
    expect(at(120 - reach + 8)).toBeGreaterThan(0);
    expect(at(120 - reach - 8)).toBeLessThan(0);
  });

  it('sunlit: 그늘 경계는 해의 지름만큼 부드럽고, 멀리서 온 그늘일수록 넓게 번진다', () => {
    expect(sunlit(10, 0, 0)).toBe(1);
    expect(sunlit(-10, 0, 0)).toBe(0);
    expect(sunlit(0, 0, 0)).toBeCloseTo(0.5, 6);
    expect(sunlit(1, 0, 2)).toBe(1);
    expect(sunlit(1, 0, 600)).toBeLessThan(0.9);
  });
});

describe('skyShare(하늘이 보이는 정도 — 면 방향 코사인 가중)', () => {
  it('트인 평지는 1, 기울기 β인 트인 면은 (1 + cosβ) / 2', () => {
    expect(skyShare(field(() => 0), 0, 0, [0, 1, 0], { dirs: 32, reach: 300 })).toBeCloseTo(1, 2);
    const b = Math.PI / 6;
    const slope = field((x) => x * Math.tan(b));
    expect(skyShare(slope, 0, 0, [-Math.sin(b), Math.cos(b), 0], { dirs: 64, reach: 300 })).toBeCloseTo((1 + Math.cos(b)) / 2, 1);
  });

  it('둥근 분지 바닥: 둘레가 모두 앙각 h로 막히면 cos²h', () => {
    const h = Math.PI / 4;
    const bowl = field((x, z) => Math.max(0, Math.hypot(x, z) - 40) * 50 > 0 ? Math.min(150, Math.hypot(x, z) * Math.tan(h)) : 0);
    expect(skyShare(bowl, 0, 0, [0, 1, 0], { dirs: 32, reach: 300 })).toBeCloseTo(Math.cos(h) ** 2, 1);
  });
});

describe('snowCover(눈이 얹히는 정도)', () => {
  it('완만한 땅은 덮이고 70° 넘는 벽은 바위가 드러나며, 하늘이 막힌 곳은 덜 쌓인다', () => {
    const at = (deg: number, sky = 1): number => snowCover(Math.cos((deg * Math.PI) / 180), sky);
    expect(at(20)).toBe(1);
    expect(at(72)).toBe(0);
    expect(at(55)).toBeGreaterThan(0.2);
    expect(at(55)).toBeLessThan(0.8);
    // 60°부터는 바위 층이 드러난다(가까운 땅의 눈과 같은 기준 — 눈 날의 산이 뿌옇게 뭉개지지 않게).
    expect(at(60)).toBeLessThan(0.05);
    expect(at(20, 0.2)).toBeLessThan(0.4);
  });
});
