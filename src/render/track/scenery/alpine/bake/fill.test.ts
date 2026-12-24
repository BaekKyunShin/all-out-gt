import { describe, expect, it } from 'vitest';
import { fillHoles } from './fill';

const N = 96;
/** 왼쪽 초록 → 오른쪽 노랑으로 천천히 바뀌는 풀밭 한가운데 회색 길(폭 12칸)과 빨간 지붕. */
const src = new Float32Array(N * N * 3);
const keep = new Float32Array(N * N);
const truth = (i: number): [number, number, number] => [0.1 + (0.1 * i) / N, 0.2, 0.05];
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const road = Math.abs(j - 48) < 6;
    const roof = i > 60 && i < 75 && j > 10 && j < 25;
    src.set(road ? [0.5, 0.5, 0.5] : roof ? [0.6, 0.1, 0.05] : truth(i), (j * N + i) * 3);
    keep[j * N + i] = road || roof ? 0 : 1;
  }
}

describe('fillHoles(사진 속 길·집을 둘레 풀 색으로 메우기)', () => {
  const out = fillHoles(src, keep, N, N);
  it('지운 자리는 바로 옆 풀 색이 된다', () => {
    for (const [i, j] of [[20, 48], [80, 48], [67, 17]] as const) {
      const t = truth(i);
      for (let c = 0; c < 3; c++) expect(Math.abs(out[(j * N + i) * 3 + c]! - t[c]!)).toBeLessThan(0.012);
    }
  });
  it('남긴 자리는 한 칸도 바꾸지 않는다', () => {
    for (let k = 0; k < N * N; k++) if (keep[k] === 1) for (let c = 0; c < 3; c++) expect(out[k * 3 + c]).toBe(src[k * 3 + c]);
  });
  it('남길 정도가 중간이면 그만큼만 섞는다', () => {
    const half = keep.map((v) => (v === 0 ? 0.5 : 1));
    const o = fillHoles(src, half, N, N);
    const k = (48 * N + 20) * 3;
    expect(o[k]!).toBeGreaterThan(out[k]! + 0.05);
    expect(o[k]!).toBeLessThan(0.5);
  });
});
