import type { DecalField } from './decals.ts';
import { bedAt, foldOf, hash2, noise2, seamAt } from './strata.ts';

type V3 = readonly [number, number, number];

export interface WallSpot {
  at: V3;
  /** 둘레를 고른 벽의 방향. */
  n: V3;
  /** 층의 경계(얇은 층과 큰 절벽이 만나는 곳)에서 잰 높이(m). */
  rel: number;
  /** 길을 내며 깎은 벽인 정도 0~1. */
  cut: number;
  /** 굽는 한 칸(m). */
  texel: number;
  /** 이 점의 면 방향(없으면 n). */
  f?: V3;
  /** 얇은 층인 몫 0~1(없으면 높이로 정한다 — thinShare). */
  thin?: number;
  /** 나중에 붙인 사진 조각을 읽는 몫(decals.ts tint) — 작은 바위 혹에서만 준다. */
  late?: number;
  /** 흙과 만나는 발치인 정도 0~1과 그 자리 흙의 색(선형). */
  foot?: number;
  soil?: readonly number[];
}

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** 세 겹 잡음 0~1. */
const cloud = (x: number, y: number, seed: number): number => 0.5 + 0.5 * (0.55 * noise2(x, y, seed) + 0.29 * noise2(x * 2.13 + 7, y * 2.13, seed + 1) + 0.16 * noise2(x * 4.7 + 3, y * 4.7, seed + 2));

/** 바탕색(선형): 매끈한 절벽의 밝은 몫 · 어두운 몫 · 갓 벗겨진 밝은 자리 · 얇은 층의 어두운 것과 밝은 것. */
const TONE = { light: [0.425, 0.2, 0.119], dark: [0.305, 0.134, 0.08], fresh: [0.52, 0.283, 0.188], thin: [0.262, 0.1, 0.058], thinLight: [0.37, 0.162, 0.097] } as const;
/** 이보다 성긴 그림(m)에는 가까운 결을 얹지 않는다(한 칸보다 작다). */
const FAR = 0.6;
/** 사진의 색 몫(나머지는 밝기만). */
const CHROMA = 0.5;
const LUM = [0.3, 0.5, 0.2] as const;

/** 벽을 따라 잰 자리(잡음용): 어느 벽에서나 이어지기만 하면 된다. */
export const alongOf = (x: number, z: number): number => x * 0.83 + z * 0.77;

/** 얇은 층인 몫 0~1: 큰 절벽과의 경계는 자로 그은 줄이 아니라 드나든다. */
export function thinShare(x: number, z: number, rel: number): number {
  const s = alongOf(x, z);
  return 1 - smooth(-0.7, 0.7, rel + 2.2 * noise2(s / 16, 1.3, 51) + 0.7 * noise2(s / 3.1, 2.7, 52));
}

/** 절벽 한 점의 색: 사진 조각 두 겹(벽 전체의 짜임 · 가까운 결) × 바탕색, 발치 아래는 얇은 층의 사진. */
export class WallPaint {
  private readonly broad: DecalField;
  private readonly close: DecalField;
  private readonly thin: DecalField;
  private readonly a = [0, 0, 0];
  private readonly b = [0, 0, 0];

  constructor(f: { broad: DecalField; close: DecalField; thin: DecalField }) {
    this.broad = f.broad;
    this.close = f.close;
    this.thin = f.thin;
  }

  color({ at, n, rel, cut, texel, f = n, foot = 0, soil, thin = thinShare(at[0], at[2], rel), late = 0 }: WallSpot, out: number[] | Float32Array): void {
    const [x, y, z] = at;
    const { a, b } = this;
    const s = alongOf(x, z);
    if (thin < 1) {
      this.broad.tint(at, n, texel, a, f, late);
      if (texel < FAR) this.close.tint(at, n, texel, b, f, late);
      else b.fill(1);
      const t1 = smooth(0.38, 0.68, cloud(s / 55, y / 34, 17));
      const t2 = 0.5 * smooth(0.58, 0.8, cloud(s / 40, y / 12, 31));
      for (let c = 0; c < 3; c++) {
        let v = TONE.light[c]! + (TONE.dark[c]! - TONE.light[c]!) * t1 * (1 - 0.6 * cut);
        v += (TONE.fresh[c]! - v) * Math.max(t2, 0.35 * cut);
        out[c] = v;
      }
      const la = LUM[0] * a[0]! + LUM[1] * a[1]! + LUM[2] * a[2]!;
      const lb = LUM[0] * b[0]! + LUM[1] * b[1]! + LUM[2] * b[2]!;
      // 얇은 가로 켜.
      const layer = (1 + 0.09 * noise2(s * 0.01, (y + s * 0.012) * 1.3, 61) + 0.07 * noise2(s * 0.02, y * 0.31, 62)) * (1 - 0.6 * seamAt(x, z, rel, Math.max(0.12, texel * 0.8)));
      for (let c = 0; c < 3; c++) out[c] = out[c]! * layer * (la + (a[c]! - la) * CHROMA) * Math.max(0.2, lb + (b[c]! - lb) * CHROMA) ** 0.7;
    }
    if (thin > 0) {
      if (texel < FAR) this.thin.tint(at, n, texel, a, f, late);
      else a.fill(1);
      const la = LUM[0] * a[0]! + LUM[1] * a[1]! + LUM[2] * a[2]!;
      const line = bedPaint(s, rel + foldOf(x, z), texel, b);
      for (let c = 0; c < 3; c++) {
        const v = b[c]! * line * Math.max(0.25, la + (a[c]! - la) * CHROMA) ** 0.75;
        out[c] = thin === 1 ? v : out[c]! * (1 - thin) + v * thin;
      }
    }
    if (foot > 0 && soil) {
      // 발치에는 흙이 쌓인다: 자로 자른 경계가 아니라 들쭉날쭉하게 덮는다.
      const k = smooth(0.25, 0.75, foot + 0.35 * (1 - foot) * (noise2(s / 1.7, y / 1.1, 91) + noise2(s / 0.6, y / 0.45, 92)));
      for (let c = 0; c < 3; c++) out[c]! += (soil[c]! - out[c]!) * k;
    }
  }
}

/** 얇은 층 하나하나: 층마다 색이 다르고, 경계는 그늘진 틈과 볕 받는 모서리가 이어진 줄이다. s = 벽을 따라, r = 굽이까지 더한 층 높이. 돌려주는 것 = 밝기 배율, tone = 층의 색. */
export function bedPaint(s: number, r: number, texel: number, tone: number[]): number {
  const { k, t, thick } = bedAt(r);
  const own = hash2(k, 7, 71);
  const mix = Math.min(1, Math.max(0, own * 1.15 + 0.3 * noise2(s / 27, k * 3.1, 72) - 0.1));
  for (let c = 0; c < 3; c++) tone[c] = TONE.thin[c]! + (TONE.thinLight[c]! - TONE.thin[c]!) * mix;
  // 틈: 위층의 밑(층의 꼭대기 쪽)이 가장 어둡다. 줄의 굵기와 짙기는 벽을 따라 바뀌고 군데군데 끊긴다.
  const wide = Math.max(texel * 0.9, 0.1 + 0.14 * hash2(k, 5, 73)) * (1 + 0.6 * noise2(s / 2.3, k * 7.7, 74));
  const deep = Math.max(0, 0.62 + 0.5 * noise2(s / 9, k * 2.9, 75));
  const up = (1 - t) * thick;
  const down = t * thick;
  const gap = deep * (1 - smooth(wide * 0.5, wide * 1.6, up));
  const lip = 0.3 * deep * (1 - smooth(wide, wide * 2.2, down));
  // 층 안의 잔 켜.
  const fine = 0.1 * noise2(s / 13, r * 3.7, 76) + 0.08 * noise2(s / 5, r * 8.3, 77);
  return (1 - 0.72 * gap) * (1 + lip) * (1 + fine);
}
