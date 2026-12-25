import { describe, expect, it } from 'vitest';
import { packHeights, shadeOf, unpackHeights, type Heights } from './shade';

const N = 200;
/** 1m 칸의 평지에 선 벽(z = 60~64, 높이 20m). */
const flat = (fill: (i: number, j: number) => number): Heights => {
  const data = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) data[j * N + i] = fill(i, j);
  return { w: N, h: N, step: 1, x0: 0, z0: 0, data };
};
const wall = flat((_, j) => (j >= 60 && j < 64 ? 20 : 0));

describe('shadeOf(이 높이 아래는 그늘)', () => {
  it('벽의 그늘 길이는 높이 ÷ tan(고도)다', () => {
    // 해가 남쪽(+z)에 45도로 뜨면 그늘은 북쪽(−z)으로 20m.
    const s = shadeOf(wall, 0, 45);
    const lit = (j: number): boolean => s[j * N + 100]! <= 0.3;
    for (const [j, want] of [[58, false], [45, false], [42, false], [38, true], [20, true], [70, true], [150, true]] as const) expect(lit(j), `z=${j}`).toBe(want);
  });

  it('해를 비스듬히 받아도(방위 35°, 고도 30°) 벽 뒤의 그늘 높이가 식과 맞는다', () => {
    const [az, el] = [35, 30];
    const s = shadeOf(wall, az, el);
    const t = Math.tan((el * Math.PI) / 180);
    for (const j of [50, 40, 30]) {
      const run = (60 - j) / Math.cos((az * Math.PI) / 180);
      expect(s[j * N + 90]!).toBeGreaterThan(20 - run * t - 1.2);
      expect(s[j * N + 90]!).toBeLessThan(20 - run * t + 1.2);
    }
  });

  it('해를 마주 보는 벽과 평지는 볕이고, 벽 꼭대기도 스스로를 가리지 않는다', () => {
    for (const az of [0, 60, 145, 200, 325]) {
      const s = shadeOf(flat(() => 7), az, 40);
      for (const c of [50 * N + 50, 120 * N + 150]) expect(s[c]!).toBeLessThan(7.01);
    }
    const s = shadeOf(wall, 0, 45);
    expect(s[63 * N + 100]!).toBeLessThan(20);
  });
});

describe('packHeights · unpackHeights(높이 담기)', () => {
  it('0.25m 안에서 같고, 벽이 있어도 작다', () => {
    const h = flat((i, j) => 12 * Math.sin(i / 17) + 9 * Math.cos(j / 23) + (i > 80 && i < 130 && j > 40 && j < 90 ? 75 : 0) - 30);
    const { bytes, meta } = packHeights(h, 0.25);
    const back = unpackHeights(bytes, meta);
    expect([back.w, back.h, back.step, back.x0, back.z0]).toEqual([N, N, 1, 0, 0]);
    for (let c = 0; c < N * N; c++) expect(Math.abs(back.data[c]! - h.data[c]!)).toBeLessThanOrEqual(0.1251);
  });
});
