import { describe, expect, it } from 'vitest';
import { makeRaster } from '../../land/bake/raster';
import { bareAt, ledge, steepAt, terrace, wallSetback } from './ledges';

describe('ledge(층마다 튀어나오고 들어간 정도)', () => {
  it('−1~1 사이이고, 층의 경계에서 패인다', () => {
    const v = Array.from({ length: 4000 }, (_, k) => ledge(40 + (k % 7) * 3, -20 + k * 0.005));
    for (const q of v) expect(Math.abs(q)).toBeLessThanOrEqual(1);
    expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(1);
  });

  it('같은 층은 벽을 따라 길게 이어지되 자로 그은 띠는 아니다', () => {
    const along = Array.from({ length: 400 }, (_, k) => ledge(k * 0.5, -6.2));
    const mean = along.reduce((a, b) => a + b, 0) / along.length;
    const spread = Math.sqrt(along.reduce((a, b) => a + (b - mean) ** 2, 0) / along.length);
    expect(spread).toBeGreaterThan(0.08);
    // 층끼리의 차이가 한 층 안의 차이보다 크다.
    const beds = Array.from({ length: 200 }, (_, k) => ledge(33, -40 + k * 0.4));
    const mid = beds.reduce((a, b) => a + b, 0) / beds.length;
    expect(Math.sqrt(beds.reduce((a, b) => a + (b - mid) ** 2, 0) / beds.length)).toBeGreaterThan(spread * 1.5);
  });
});

describe('wallSetback(벽 앞면을 안팎으로 미는 거리)', () => {
  it('바닥은 밀지 않고, 얇은 층의 벽을 가장 크게, 큰 절벽은 조금만 민다', () => {
    const most = (up: number, rel: number, cut: number): number => Math.max(...Array.from({ length: 300 }, (_, k) => Math.abs(wallSetback(up, k * 0.7, rel + (k % 10) * 0.1, cut))));
    expect(most(0.95, -8, 0)).toBe(0);
    expect(most(0.1, -8, 0)).toBeGreaterThan(0.35);
    expect(most(0.1, -8, 0)).toBeLessThan(1.3);
    expect(most(0.1, 40, 0)).toBeLessThan(most(0.1, -8, 0) * 0.45);
  });

  it('길을 내며 깎은 벽은 어느 높이에서나 층이 드러난다', () => {
    const most = (cut: number): number => Math.max(...Array.from({ length: 300 }, (_, k) => Math.abs(wallSetback(0.1, k * 0.7, 25 + (k % 10) * 0.1, cut))));
    expect(most(1)).toBeGreaterThan(most(0) * 1.8);
  });
});

describe('bareAt · steepAt(비탈에 드러난 얇은 층)', () => {
  it('얇은 층의 띠는 모두 드러나고, 그 아래 비탈은 군데군데, 큰 절벽과 아주 낮은 땅은 아니다', () => {
    let some = 0;
    for (let k = 0; k < 900; k++) {
      const [x, z] = [(k % 30) * 17, Math.floor(k / 30) * 17];
      expect(bareAt(x, z, -9)).toBeGreaterThan(0.95);
      expect(bareAt(x, z, 20)).toBe(0);
      expect(bareAt(x, z, -80)).toBe(0);
      if (bareAt(x, z, -30) > 0.5) some++;
    }
    expect(some / 900).toBeGreaterThan(0.45);
    expect(some / 900).toBeLessThan(0.9);
  });

  it('드러난 곳은 조금 더 누운 면까지 바위로 친다', () => {
    const deg = (v: number): number => (Math.acos(v) * 180) / Math.PI;
    expect(deg(steepAt(0, 0, -9))).toBeGreaterThan(33);
    expect(deg(steepAt(0, 0, -9))).toBeLessThan(42);
    expect(deg(steepAt(0, 0, 40))).toBeGreaterThan(44);
  });
});

describe('terrace(드러난 비탈을 턱지게)', () => {
  const N = 240;
  const plane = (slope: number): ReturnType<typeof makeRaster> => {
    const h = makeRaster(N, N, 0.5, -60, -60);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h.data[j * N + i] = -9 + slope * (i * 0.5 - 60) * 0.12 * 8.33;
    return h;
  };
  /** 경계 높이 0, 길은 멀리. */
  const contact = makeRaster(4, 4, 60, -90, -90);
  const far = makeRaster(N, N, 0.5, -60, -60);
  far.data.fill(60);
  const slopes = (h: ReturnType<typeof makeRaster>): number[] => {
    const out: number[] = [];
    for (let j = 20; j < N - 20; j += 3) for (let i = 104; i < 136; i++) out.push((h.data[j * N + i + 1]! - h.data[j * N + i - 1]!) / 1);
    return out;
  };

  it.each([0.3, 0.62])('기울기 %s의 비탈에 흙이 깔린 디딤과 가파른 바위 턱이 생기고, 전체 높이는 그대로다', (slope) => {
    const h = plane(slope);
    const was = Float32Array.from(h.data);
    terrace(h, contact, far);
    const s = slopes(h);
    expect(s.filter((v) => v < slope * 0.5).length / s.length).toBeGreaterThan(0.15);
    // 앞면은 비탈이 완만해도 45도가 넘는다.
    expect(s.filter((v) => v > 1).length / s.length).toBeGreaterThan(0.06);
    let most = 0;
    for (let k = 0; k < was.length; k++) most = Math.max(most, Math.abs(h.data[k]! - was[k]!));
    expect(most).toBeGreaterThan(0.4);
    expect(most).toBeLessThan(3.5);
  });

  it('완만한 땅과 길 곁은 건드리지 않는다', () => {
    const flat = plane(0.12);
    const was = Float32Array.from(flat.data);
    terrace(flat, contact, far);
    expect([...flat.data]).toEqual([...was]);
    const beside = plane(0.62);
    const before = Float32Array.from(beside.data);
    const road = makeRaster(N, N, 0.5, -60, -60);
    terrace(beside, contact, road);
    expect([...beside.data]).toEqual([...before]);
  });
});
