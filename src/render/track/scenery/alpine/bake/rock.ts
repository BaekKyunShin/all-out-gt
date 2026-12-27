import { blur } from '../../land/bake/blur.ts';
import { luminance } from './albedo.ts';
import type { Raster } from '../../land/bake/raster.ts';

/**
 * 위에서 찍은 사진은 80° 벽에서 한 칸이 여섯 배로 늘어나 세로줄(바코드)이 된다. 그런 곳은 둘레의 평균색에
 * 같은 산에서 잘 찍힌 바위의 결(밝기 비율)을 곱해 채운다 — 지어낸 무늬가 아니라 실제 바위다.
 */
export interface RockDetail {
  n: number;
  step: number;
  /** 밝기 ÷ 둘레 평균. */
  data: Float32Array;
}

const lumAt = (r: Raster, k: number): number => luminance(r.data[k * 3]!, r.data[k * 3 + 1]!, r.data[k * 3 + 2]!);

/** 색 격자(선형 RGB)에서 결이 가장 고르게 살아 있는 회색 바위 네모(size칸)의 왼쪽 위 세계 좌표. */
export function pickRock(photo: Raster, size: number): { x: number; z: number } {
  let best = { score: -Infinity, i: 0, j: 0 };
  const hop = size >> 2;
  const part = size >> 2;
  for (let j = 0; j + size <= photo.h; j += hop) {
    for (let i = 0; i + size <= photo.w; i += hop) {
      const means: number[] = [];
      let grain = 0;
      let green = 0;
      for (let q = 0; q < 16; q++) {
        let m = 0;
        let g = 0;
        for (let b = 0; b < part; b += 2) {
          for (let a = 0; a < part; a += 2) {
            const k = (j + (q >> 2) * part + b) * photo.w + i + (q & 3) * part + a;
            const l = lumAt(photo, k);
            m += l;
            g += Math.abs(l - lumAt(photo, k + 1));
            const c = photo.data;
            if (c[k * 3 + 1]! > 1.12 * Math.max(c[k * 3]!, c[k * 3 + 2]!)) green++;
          }
        }
        means.push(m);
        grain += g / Math.max(m, 1e-6) / 16;
      }
      const mean = means.reduce((a, b) => a + b, 0) / 16;
      const uneven = Math.sqrt(means.reduce((a, b) => a + (b - mean) ** 2, 0) / 16) / Math.max(mean, 1e-6);
      const score = grain - uneven * 0.5 - (green / (size * size * 0.25)) * 2;
      if (score > best.score) best = { score, i, j };
    }
  }
  return { x: photo.x0 + best.i * photo.step, z: photo.z0 + best.j * photo.step };
}

export function rockDetail(photo: Raster, x: number, z: number, size: number): RockDetail {
  const i0 = Math.round((x - photo.x0) / photo.step);
  const j0 = Math.round((z - photo.z0) / photo.step);
  const l = new Float32Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) l[j * size + i] = lumAt(photo, (j0 + j) * photo.w + i0 + i);
  const wide = blur(l, size, size, Math.round(size / 12));
  let sum = 0;
  const data = l.map((v, k) => {
    const d = Math.min(1.7, Math.max(0.5, v / Math.max(wide[k]!, 1e-4)));
    sum += d;
    return d;
  });
  const mean = sum / data.length;
  // 오른쪽·아래 끝 1/4을 왼쪽·위 끝에 겹쳐 섞는다 → 그대로 되풀이해도 이어진다(거울처럼 접으면 대칭 무늬가 눈에 띈다).
  const lap = size >> 2;
  const n = size - lap;
  const ease = (k: number): number => (k < lap ? (k + 0.5) / lap : 1);
  const across = new Float32Array(n * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < n; i++) {
      const w = ease(i);
      across[j * n + i] = data[j * size + i]! * w + (w < 1 ? data[j * size + n + i]! * (1 - w) : 0);
    }
  }
  const out = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    const w = ease(j);
    for (let i = 0; i < n; i++) out[j * n + i] = (across[j * n + i]! * w + (w < 1 ? across[(n + j) * n + i]! * (1 - w) : 0)) / mean;
  }
  return { n, step: photo.step, data: out };
}

/** 벽 위 자리(m)의 결. 끝과 끝이 이어진다. */
export function detailAt(d: RockDetail, u: number, v: number): number {
  const wrap = (m: number): number => {
    const t = (m / d.step) % d.n;
    return t < 0 ? t + d.n : t;
  };
  const a = wrap(u);
  const b = wrap(v);
  const i = Math.floor(a) % d.n;
  const j = Math.floor(b) % d.n;
  const f = a - Math.floor(a);
  const g = b - Math.floor(b);
  const i1 = (i + 1) % d.n;
  const j1 = (j + 1) % d.n;
  const at = (x: number, y: number): number => d.data[y * d.n + x]!;
  return (at(i, j) * (1 - f) + at(i1, j) * f) * (1 - g) + (at(i, j1) * (1 - f) + at(i1, j1) * f) * g;
}

const hash = (i: number, j: number): number => {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** 매끄러운 잡음(0~1), 한 칸 = 1. */
function noise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const f = (x - i) ** 2 * (3 - 2 * (x - i));
  const g = (y - j) ** 2 * (3 - 2 * (y - j));
  return (hash(i, j) * (1 - f) + hash(i + 1, j) * f) * (1 - g) + (hash(i, j + 1) * (1 - f) + hash(i + 1, j + 1) * f) * g;
}

/** 벽의 결: 서로 다른 두 자리를 잡음으로 섞어 되풀이가 눈에 띄지 않게 하고, 큰 결을 얹는다. 한쪽으로 늘이지 않는다(비스듬한 벽에서 붓 자국이 된다). */
export function wallGrain(d: RockDetail, u: number, v: number): number {
  const t = Math.min(1, Math.max(0, (noise(u / 47, v / 41) - 0.35) / 0.3));
  const a = detailAt(d, u, v);
  const b = detailAt(d, u * 0.93 + 83, v * 1.07 + 57);
  const wide = detailAt(d, u * 0.23 + 29, v * 0.27 + 101);
  return (a + (b - a) * t) * (0.55 + 0.45 * wide);
}

/** 세계 좌표로 벽에 입힌 결: 동서를 보는 벽은 (z, y), 남북을 보는 벽은 (x, y)로 읽어 벽이 보는 쪽(nx, nz)에 따라 섞는다. */
export function cliffGrain(d: RockDetail, x: number, y: number, z: number, nx: number, nz: number): number {
  const p = nx ** 4;
  const q = nz ** 4;
  const w = p + q > 0 ? p / (p + q) : 0.5;
  const east = w > 0.02 ? wallGrain(d, z, y) : 1;
  const south = w < 0.98 ? wallGrain(d, x + 211, y + 37) : 1;
  return w > 0.98 ? east : w < 0.02 ? south : south + (east - south) * w;
}

/** 빌린 결을 쓰는 정도: ny = 면 방향의 위쪽 성분. */
export function steepness(ny: number): number {
  const t = Math.min(1, Math.max(0, (0.46 - ny) / 0.26));
  return t * t * (3 - 2 * t);
}

/** 사진이 세로로 늘어지는 정도: 55°부터, 72°면 1. */
export function stretched(ny: number): number {
  const t = Math.min(1, Math.max(0, (0.57 - ny) / 0.26));
  return t * t * (3 - 2 * t);
}

/**
 * 사진을 읽는 자리를 등고선 방향으로 비키는 거리(m). 벽을 따라 내려가면 사진 자리가 거의 그대로라 색 띠가 아래로 길게 이어진다 →
 * 벽 위 자리(u 옆 · v 아래)마다 다르게 비켜 띠를 끊는다.
 */
export function wander(u: number, v: number): number {
  return (noise(u / 31 + 7, v / 19 + 3) - 0.5) * 22 + (noise(u / 9 + 41, v / 6 + 17) - 0.5) * 8 + (noise(u / 3 + 5, v / 2.2 + 71) - 0.5) * 3;
}
