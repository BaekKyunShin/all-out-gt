import { describe, expect, it } from 'vitest';
import { makeRaster, sample } from '../../land/bake/raster';
import { BEDS, bedded, noise2, seamAt, wallFoot } from './strata';

describe('bedded(얇은 층의 턱)', () => {
  it('높이의 차례는 바뀌지 않고, 층 하나보다 멀리 옮기지 않는다', () => {
    let last = -Infinity;
    for (let y = -30; y < 30; y += 0.05) {
      const v = bedded(y);
      expect(v).toBeGreaterThanOrEqual(last);
      expect(Math.abs(v - y)).toBeLessThan(BEDS.thickest);
      last = v;
    }
  });

  it('고른 비탈이 턱이 된다: 대부분은 거의 수평인 디딤이고, 나머지에서 가파르게 오른다', () => {
    let flat = 0;
    let steep = 0;
    const n = 4000;
    for (let k = 0; k < n; k++) {
      const y = -20 + (40 * k) / n;
      const slope = (bedded(y + 0.01) - bedded(y)) / 0.01;
      if (slope < 0.35) flat++;
      if (slope > 1.8) steep++;
    }
    expect(flat / n).toBeGreaterThan(0.4);
    expect(steep / n).toBeGreaterThan(0.15);
  });

  it('층의 두께가 고르지 않다(되풀이되는 계단이 아니다)', () => {
    const edges: number[] = [];
    for (let y = -40; y < 40; y += 0.02) if ((bedded(y + 0.02) - bedded(y)) / 0.02 > 1.8 && (bedded(y) - bedded(y - 0.02)) / 0.02 <= 1.8) edges.push(y);
    const gaps = edges.slice(1).map((y, k) => y - edges[k]!);
    expect(gaps.length).toBeGreaterThan(20);
    expect(Math.max(...gaps) / Math.min(...gaps)).toBeGreaterThan(2.5);
  });
});

describe('seamAt(큰 절벽을 가로지르는 층리면)', () => {
  it('몇 줄뿐이고, 한 줄은 벽을 따라 길게 이어지되 군데군데 끊긴다', () => {
    const up = Array.from({ length: 1200 }, (_, k) => seamAt(40, 10, k * 0.1, 0.1));
    let lines = 0;
    up.forEach((v, k) => v > 0.5 && !(up[k - 1]! > 0.5) && lines++);
    expect(lines).toBeGreaterThanOrEqual(1);
    expect(lines).toBeLessThanOrEqual(6);
    let on = 0;
    for (let x = 0; x < 600; x += 2) {
      let best = 0;
      for (let y = 27; y < 33; y += 0.1) best = Math.max(best, seamAt(x, 0, y, 0.1));
      if (best > 0.5) on++;
    }
    expect(on / 300).toBeGreaterThan(0.3);
    expect(on / 300).toBeLessThan(0.95);
  });

  it('얇은 층의 띠(경계 아래)에는 없다', () => {
    for (let y = -40; y < 2; y += 0.2) expect(seamAt(15, 80, y, 0.1)).toBe(0);
  });
});

describe('noise2(매끈한 잡음)', () => {
  it('−1~1 사이이고 평균이 0에 가깝고, 한 걸음(1/50칸)에 조금만 바뀐다', () => {
    let sum = 0;
    let jump = 0;
    for (let k = 0; k < 5000; k++) {
      const v = noise2(k * 0.37, k * 0.11, 3);
      sum += v;
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      jump = Math.max(jump, Math.abs(noise2(k * 0.37 + 0.02, k * 0.11, 3) - v));
    }
    expect(Math.abs(sum / 5000)).toBeLessThan(0.06);
    expect(jump).toBeLessThan(0.12);
  });
});

describe('wallFoot(큰 절벽의 발치 — 매끈한 층과 얇은 층의 경계)', () => {
  /** 벽 발치의 높이가 x를 따라 0.02씩 오르는 절벽(높이 60m), 그 앞은 완만한 비탈. */
  const h = makeRaster(300, 300, 2, -300, -300);
  for (let j = 0; j < h.h; j++) for (let i = 0; i < h.w; i++) {
    const x = h.x0 + i * 2;
    const z = h.z0 + j * 2;
    const base = 20 + x * 0.02;
    h.data[j * h.w + i] = z < 0 ? base + 60 : base - z * 0.3;
  }

  it('절벽 곁에서는 발치의 높이를 2m 안으로 되짚고, 멀리는 그 평면을 잇는다', () => {
    const f = wallFoot(h);
    expect(sample(f, -100, 10)).toBeCloseTo(18, -0.6);
    expect(sample(f, 150, 10)).toBeCloseTo(23, -0.6);
    expect(Math.abs(sample(f, 0, 250) - 20)).toBeLessThan(6);
  });
});
