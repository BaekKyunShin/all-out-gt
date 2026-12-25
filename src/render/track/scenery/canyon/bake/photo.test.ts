import { describe, expect, it } from 'vitest';
import { flatten, pieceOf, tapPiece } from './photo';

const W = 240;
const H = 160;
/** 한쪽이 두 배 밝고(햇빛의 큰 얼룩), 가운데 어두운 금이 있는 벽 사진. */
const wall = (): Float32Array => {
  const out = new Float32Array(W * H * 3);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const light = 0.2 + (0.2 * i) / W;
    const crack = Math.abs(i - 120) < 2 ? 0.4 : 1;
    out.set([light * crack, light * 0.6 * crack, light * 0.4 * crack], (j * W + i) * 3);
  }
  return out;
};
const lum = (a: ArrayLike<number>, k: number): number => 0.2126 * a[k * 3]! + 0.7152 * a[k * 3 + 1]! + 0.0722 * a[k * 3 + 2]!;

describe('flatten(사진에서 햇빛의 큰 얼룩 걷기)', () => {
  it('느린 밝기 차이는 사라지고, 금은 남고, 평균은 1이다', () => {
    const r = flatten(wall(), W, H, 14, 0.9);
    const row = 80 * W;
    expect(lum(r, row + 30) / lum(r, row + 210)).toBeGreaterThan(0.88);
    expect(lum(r, row + 30) / lum(r, row + 210)).toBeLessThan(1.12);
    expect(lum(r, row + 120) / lum(r, row + 100)).toBeLessThan(0.6);
    let sum = 0;
    for (let k = 0; k < W * H; k++) sum += lum(r, k);
    expect(sum / (W * H)).toBeCloseTo(1, 2);
  });

  it('색의 기울기도 평균 1로 맞춘다: 사진마다 다른 햇빛 색이 남지 않는다', () => {
    const r = flatten(wall(), W, H, 14, 0.9);
    for (let c = 0; c < 3; c++) {
      let m = 0;
      for (let k = 0; k < W * H; k++) m += r[k * 3 + c]!;
      expect(m / (W * H)).toBeCloseTo(1, 1);
    }
  });
});

describe('pieceOf · tapPiece(사진 조각과 밉맵)', () => {
  const ratio = new Float32Array(W * H * 3);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) ratio.fill(i % 2 ? 1.5 : 0.5, (j * W + i) * 3, (j * W + i) * 3 + 3);
  const p = pieceOf(ratio, W, H, 24, 16);

  it('성기게 읽으면 평균, 촘촘하게 읽으면 그 화소다', () => {
    const out = [0, 0, 0];
    tapPiece(p, 0.5, 0.5, 1.6, out);
    expect(out[0]).toBeCloseTo(1, 1);
    // 화소 가운데(가로 0.1m 간격)
    tapPiece(p, 10.5 / W, 0.5, 0.05, out);
    expect(out[0]).toBeCloseTo(0.5, 2);
    tapPiece(p, 11.5 / W, 0.5, 0.05, out);
    expect(out[0]).toBeCloseTo(1.5, 2);
  });

  it('가장자리 밖은 가장자리 값이다', () => {
    const out = [0, 0, 0];
    tapPiece(p, -0.2, 1.3, 0.05, out);
    expect(out[0]).toBeCloseTo(0.5, 2);
  });
});
