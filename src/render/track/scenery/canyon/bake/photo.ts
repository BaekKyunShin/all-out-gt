import { blur } from './restore.ts';

/**
 * 절벽 사진에서 잘라 낸 네모 한 장: 밝기와 결의 배율(1 = 평균)과 밉맵. 색은 따로 곱한다 — 사진마다 해의 색과 세기가 다르다.
 */
export interface Piece {
  /** 실제 크기(m). */
  wide: number;
  tall: number;
  levels: { w: number; h: number; data: Float32Array }[];
}

const LUM = [0.2126, 0.7152, 0.0722] as const;

/** 선형 RGB 사진 → 배율. sigma(칸)보다 느린 밝기 변화(햇빛의 큰 얼룩)를 k만큼 나눠 없앤다. */
export function flatten(rgb: Float32Array, w: number, h: number, sigma: number, k: number): Float32Array {
  const n = w * h;
  const l = new Float32Array(n);
  let mean = 0;
  for (let q = 0; q < n; q++) mean += l[q] = LUM[0] * rgb[q * 3]! + LUM[1] * rgb[q * 3 + 1]! + LUM[2] * rgb[q * 3 + 2]!;
  mean /= n;
  const wide = blur(l, w, h, sigma);
  const out = new Float32Array(n * 3);
  const sum = [0, 0, 0];
  for (let q = 0; q < n; q++) {
    const f = (mean / Math.max(wide[q]!, mean * 0.05)) ** k;
    for (let c = 0; c < 3; c++) sum[c]! += out[q * 3 + c] = rgb[q * 3 + c]! * f;
  }
  for (let q = 0; q < n; q++) for (let c = 0; c < 3; c++) out[q * 3 + c]! /= sum[c]! / n;
  return out;
}

export function pieceOf(ratio: Float32Array, w: number, h: number, wide: number, tall: number): Piece {
  const levels = [{ w, h, data: ratio }];
  for (let at = levels[0]!; Math.min(at.w, at.h) >= 4; at = levels[levels.length - 1]!) {
    const w2 = at.w >> 1;
    const h2 = at.h >> 1;
    const data = new Float32Array(w2 * h2 * 3);
    for (let j = 0; j < h2; j++) for (let i = 0; i < w2; i++) for (let c = 0; c < 3; c++) {
      const k = (j * 2 * at.w + i * 2) * 3 + c;
      data[(j * w2 + i) * 3 + c] = (at.data[k]! + at.data[k + 3]! + at.data[k + at.w * 3]! + at.data[k + at.w * 3 + 3]!) / 4;
    }
    levels.push({ w: w2, h: h2, data });
  }
  return { wide, tall, levels };
}

/** 조각의 자리 (u, v = 0~1, v는 아래로)를 texel(m)만 한 칸으로 읽는다(밉 두 단계를 섞는다). */
export function tapPiece(p: Piece, u: number, v: number, texel: number, out: number[] | Float32Array): void {
  const l = Math.min(p.levels.length - 1.001, Math.max(0, Math.log2((texel * p.levels[0]!.w) / p.wide)));
  const a = Math.floor(l);
  const f = l - a;
  out[0] = out[1] = out[2] = 0;
  bilinear(p.levels[a]!, u, v, 1 - f, out);
  if (f > 0.001) bilinear(p.levels[a + 1]!, u, v, f, out);
}

function bilinear({ w, h, data }: Piece['levels'][number], u: number, v: number, weight: number, out: number[] | Float32Array): void {
  const x = Math.min(w - 1, Math.max(0, u * w - 0.5));
  const y = Math.min(h - 1, Math.max(0, v * h - 0.5));
  const i = Math.min(w - 2, Math.floor(x));
  const j = Math.min(h - 2, Math.floor(y));
  const f = x - i;
  const g = y - j;
  const k = (j * w + i) * 3;
  const row = w * 3;
  for (let c = 0; c < 3; c++) out[c]! += weight * ((data[k + c]! * (1 - f) + data[k + 3 + c]! * f) * (1 - g) + (data[k + row + c]! * (1 - f) + data[k + row + 3 + c]! * f) * g);
}
