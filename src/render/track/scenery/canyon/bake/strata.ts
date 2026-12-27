import { makeRaster, sample, type Raster } from '../../land/bake/raster.ts';
import { blur } from './restore.ts';

/**
 * 이곳의 지층: 위는 매끈하고 큰 절벽(슬릭록), 그 발치 아래 10~17m는 얇고 울퉁불퉁한 붉은 층(듀이 브리지), 그 아래는 흙 비탈이다.
 * 얇은 층이 드러나는 비탈과 길을 내며 깎은 벽을 실제처럼 턱지게 만든다.
 */

/** 정수 격자의 난수 0~1(자리와 씨앗으로 정해진다). */
export function hash2(i: number, j: number, seed: number): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 매끈한 잡음 −1~1(칸 크기 1). */
export function noise2(x: number, z: number, seed: number): number {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const f = x - i;
  const g = z - j;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const v = g * g * g * (g * (g * 6 - 15) + 10);
  const a = hash2(i, j, seed);
  const b = hash2(i + 1, j, seed);
  const c = hash2(i, j + 1, seed);
  const d = hash2(i + 1, j + 1, seed);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

/** 큰 절벽을 가로지르는 층리면(경계에서 잰 높이 m): 실제 사진에서 한 절벽에 서너 줄이 수백 m씩 이어진다. */
const SEAMS = [12.5, 30, 51, 77, 103] as const;

/** 층리면의 틈인 정도 0~1. wide = 줄의 반 굵기(m). 메시의 홈과 색의 줄이 같은 식을 쓴다. */
export function seamAt(x: number, z: number, rel: number, wide: number): number {
  let best = 0;
  for (let k = 0; k < SEAMS.length; k++) {
    const d = Math.abs(rel - SEAMS[k]! - 1.8 * noise2(x / 85 + k * 7, z / 85, 81));
    if (d > 0.3 + wide * 2) continue;
    const t = Math.min(1, Math.max(0, (noise2(x / 38 + k * 13, z / 38, 82) + 0.42) / 0.4));
    best = Math.max(best, t * t * (3 - 2 * t) * (1 - Math.min(1, Math.max(0, (d - wide * 0.5) / (0.18 + wide)))));
  }
  return best;
}

export const BEDS = { thinnest: 0.8, thickest: 3.9, reach: 160 };

/** 지층의 완만한 굽이(m): 층은 벽을 따라 물결친다. 메시의 턱과 색의 줄이 같은 식을 쓴다. */
export const foldOf = (x: number, z: number): number => 0.9 * noise2(x / 41, z / 41, 7) + 0.3 * noise2(x / 12, z / 12, 8);

/** 층의 경계 높이(경계면 기준, 아래에서 위로). */
const EDGES: Float64Array = (() => {
  const out = [-BEDS.reach];
  for (let k = 0; out[out.length - 1]! < BEDS.reach; k++) {
    // 얇은 층이 많고 두꺼운 층이 드물다.
    const t = hash2(k, 0, 91) ** 2.2;
    out.push(out[out.length - 1]! + BEDS.thinnest + (BEDS.thickest - 0.2 - BEDS.thinnest) * t);
  }
  return Float64Array.from(out);
})();

/** 디딤이 차지하는 몫과, 디딤에서 오르는 몫. */
const TREAD = 0.62;
const CREEP = 0.13;

/** 경계면에서 잰 높이가 든 층: 번호 · 층 안의 자리 0~1 · 두께(m). */
export function bedAt(y: number): { k: number; t: number; thick: number } {
  let lo = 0;
  let hi = EDGES.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (EDGES[m]! <= y) lo = m;
    else hi = m;
  }
  const thick = EDGES[hi]! - EDGES[lo]!;
  return { k: lo, t: Math.min(1, Math.max(0, (y - EDGES[lo]!) / thick)), thick };
}

/** 경계면에서 잰 높이 → 턱진 높이. 층마다 디딤(tread = 그 몫)에서는 거의 오르지 않다가 끝에서 가파르게 오른다. */
export function bedded(y: number, tread = TREAD): number {
  if (y <= EDGES[0]! || y >= EDGES[EDGES.length - 1]!) return y;
  const { k, t, thick } = bedAt(y);
  return EDGES[k]! + thick * (t < tread ? (CREEP * t) / tread : CREEP + ((1 - CREEP) * (t - tread)) / (1 - tread));
}

/** 큰 절벽의 발치 높이(8m 격자, 매끈하게): 28m 넘게 솟은 벽 바로 아래의 땅을 찾아, 가까이는 그 값을 넓게 평균하고 멀리는 평면으로 잇는다. */
export function wallFoot(h: Raster): Raster {
  const STEP = 2;
  const w = Math.floor(((h.w - 1) * h.step) / STEP) + 1;
  const n = Math.floor(((h.h - 1) * h.step) / STEP) + 1;
  const a = new Float32Array(w * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) a[j * w + i] = sample(h, h.x0 + i * STEP, h.z0 + j * STEP);
  const rise = extreme(a, w, n, 7, Math.max);
  const low = extreme(a, w, n, 3, Math.min);
  const slope = new Float32Array(w * n);
  for (let j = 1; j < n - 1; j++) for (let i = 1; i < w - 1; i++) {
    const c = j * w + i;
    slope[c] = Math.hypot(a[c + 1]! - a[c - 1]!, a[c + w]! - a[c - w]!) / (2 * STEP);
  }
  const calm = extreme(slope, w, n, 2, Math.min);
  const px: number[] = [];
  const foot = new Float32Array(w * n);
  const mark = new Float32Array(w * n);
  for (let c = 0; c < a.length; c++) {
    if (rise[c]! - a[c]! < 28 || a[c]! - low[c]! > 9 || calm[c]! > 0.9 || slope[c]! > 2.2) continue;
    // 벽에 바로 붙은 칸만: 이웃 칸 하나가 가파르다.
    const i = c % w;
    const j = (c - i) / w;
    if (i < 1 || j < 1 || i > w - 2 || j > n - 2) continue;
    if (Math.max(slope[c + 1]!, slope[c - 1]!, slope[c + w]!, slope[c - w]!) < 2.2) continue;
    px.push(i, j, a[c]!);
    foot[c] = a[c]!;
    mark[c] = 1;
  }
  const plane = fitPlane(px);
  const sum = blur(foot, w, n, 22);
  const weight = blur(mark, w, n, 22);
  const out = makeRaster(Math.floor((w - 1) / 4) + 1, Math.floor((n - 1) / 4) + 1, STEP * 4, h.x0, h.z0);
  for (let j = 0; j < out.h; j++) for (let i = 0; i < out.w; i++) {
    const c = j * 4 * w + i * 4;
    const flat = plane[0] * i * 4 + plane[1] * j * 4 + plane[2];
    const t = Math.min(1, weight[c]! / 2e-3);
    out.data[j * out.w + i] = weight[c]! > 1e-9 ? (sum[c]! / weight[c]!) * t + flat * (1 - t) : flat;
  }
  return out;
}

/** 둘레 r칸(네모)의 가장 큰(작은) 값. */
function extreme(src: Float32Array, w: number, h: number, r: number, pick: (a: number, b: number) => number): Float32Array {
  const pass = (from: Float32Array, count: number, stride: number, lines: number, hop: number): Float32Array => {
    const out = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < count; i++) {
      let v = from[l * hop + i * stride]!;
      for (let q = Math.max(0, i - r); q <= Math.min(count - 1, i + r); q++) v = pick(v, from[l * hop + q * stride]!);
      out[l * hop + i * stride] = v;
    }
    return out;
  };
  return pass(pass(src, w, 1, h, w), h, w, w, 1);
}

/** 점(i, j, 높이)에 맞춘 평면 [기울기 i, 기울기 j, 높이]. 크게 벗어난 점은 빼 가며 다시 맞춘다. */
function fitPlane(p: readonly number[]): [number, number, number] {
  let keep = Array.from({ length: p.length / 3 }, (_, k) => k);
  let best: [number, number, number] = [0, 0, 0];
  for (let round = 0; round < 12 && keep.length > 10; round++) {
    const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const k of keep) {
      const x = p[k * 3]!;
      const z = p[k * 3 + 1]!;
      const y = p[k * 3 + 2]!;
      [x * x, x * z, x, z * z, z, 1, x * y, z * y, y].forEach((v, q) => (m[q]! += v));
    }
    best = solve3(m as [number, number, number, number, number, number, number, number, number]);
    const off = (k: number): number => Math.abs(p[k * 3]! * best[0] + p[k * 3 + 1]! * best[1] + best[2] - p[k * 3 + 2]!);
    const all = keep.map(off).sort((x, y) => x - y);
    const limit = Math.max(6, all[all.length >> 1]! * 1.6);
    const next = Array.from({ length: p.length / 3 }, (_, k) => k).filter((k) => off(k) < limit);
    if (next.length === keep.length) break;
    keep = next;
  }
  return best;
}

/** 대칭 3 × 3 연립방정식(xx, xz, x, zz, z, 1 | xy, zy, y). */
function solve3([a, b, c, d, e, f, g, h, i]: [number, number, number, number, number, number, number, number, number]): [number, number, number] {
  const det = a * (d * f - e * e) - b * (b * f - e * c) + c * (b * e - d * c);
  if (Math.abs(det) < 1e-9) return [0, 0, f > 0 ? i / f : 0];
  return [
    (g * (d * f - e * e) - b * (h * f - e * i) + c * (h * e - d * i)) / det,
    (a * (h * f - e * i) - g * (b * f - e * c) + c * (b * i - h * c)) / det,
    (a * (d * i - h * e) - b * (b * i - h * c) + g * (b * e - d * c)) / det,
  ];
}
