import { describe, expect, it } from 'vitest';
import { makeRaster, sample, type Raster } from '../../land/bake/raster';
import { knobs, lowKnob } from './knobs';

const N = 160;
/** 0.5m 격자의 땅: 완만한 비탈 위에 shape를 얹는다. */
const land = (shape: (x: number, z: number) => number): Raster => {
  const h = makeRaster(N, N, 0.5, -40, -40);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const [x, z] = [-40 + i * 0.5, -40 + j * 0.5];
    h.data[j * N + i] = 0.12 * x + shape(x, z);
  }
  return h;
};
/** 반지름 r, 높이 t인 둥근 혹. */
const dome = (r: number, t: number) => (x: number, z: number): number => t * Math.sqrt(Math.max(0, 1 - (x * x + z * z) / (r * r)));
const marked = (k: Raster): number => (k.data as Uint8Array).reduce((a, v) => a + (v ? 0.25 : 0), 0);

describe('knobs(작은 바위 혹 — 꼭대기까지 맨 바위인 자리)', () => {
  it('지름 7m, 높이 5m의 둥근 바위는 꼭대기부터 가파른 옆까지 들고, 둘레의 땅은 들지 않는다', () => {
    const k = knobs(land(dome(3.5, 5)));
    for (const [x, z] of [[0, 0], [1.5, 0], [0, -2], [-1.6, 1.6]] as const) expect(sample(k, x, z), `${x},${z}`).toBe(1);
    for (const [x, z] of [[6, 0], [0, 7], [-6, -4], [20, 20]] as const) expect(sample(k, x, z), `${x},${z}`).toBe(0);
    expect(marked(k)).toBeGreaterThan(25);
    expect(marked(k)).toBeLessThan(75);
  });

  it('흙비탈의 원뿔 언덕, 넓은 바위 상, 긴 담벼락의 꼭대기는 들지 않는다(흙과 덤불이 얹힌다)', () => {
    expect(marked(knobs(land((x, z) => Math.max(0, 12 - 0.55 * Math.hypot(x, z)))))).toBe(0);
    expect(marked(knobs(land((x, z) => (Math.max(Math.abs(x), Math.abs(z)) < 14 ? 20 : 0))))).toBe(0);
    expect(marked(knobs(land((x) => (Math.abs(x) < 2.5 ? 12 : 0))))).toBe(0);
  });

  it('평평한 땅과 낮은 돌에는 없다', () => {
    expect(marked(knobs(land(() => 0)))).toBe(0);
    expect(marked(knobs(land(dome(2, 1.6))))).toBe(0);
  });
});

describe('lowKnob(얇은 층으로 된 혹)', () => {
  it('층 경계 가까이의 혹은 얇은 층의 바위이고, 큰 절벽 위의 꼭대기는 아니다', () => {
    expect(lowKnob(-5)).toBe(1);
    expect(lowKnob(6)).toBe(1);
    expect(lowKnob(20)).toBe(0);
    expect(lowKnob(9.5)).toBeGreaterThan(0);
    expect(lowKnob(9.5)).toBeLessThan(1);
  });
});
