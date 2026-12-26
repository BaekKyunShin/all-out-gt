import { frameOf } from '../frame.ts';
import { tapPiece, type Piece } from './photo.ts';
import { hash2, noise2 } from './strata.ts';

type V3 = readonly [number, number, number];

/**
 * 벽에 사진 조각을 겹쳐 붙인다. 조각은 자리마다 그 둘레의 벽을 정면으로 비추므로(세계 좌표) 텍스처 조각의 경계에서도 무늬가 이어지고,
 * 한 장을 바둑판처럼 되풀이해 까는 것과 달리 같은 금이 나란히 보이지 않는다.
 */
export interface DecalKind {
  piece: Piece;
  /** 어울리는 자리: 벽의 발치 0 ~ 꼭대기 1. */
  from: number;
  to: number;
  /** 고르는 몫(기본 1). */
  share?: number;
}

export interface WallPoint {
  at: V3;
  n: V3;
  /** 벽의 발치 0 ~ 꼭대기 1. */
  t: number;
}

export interface Decal {
  id: number;
  kind: number;
  at: V3;
  axis: V3;
  u: V3;
  v: V3;
  /** 붙인 크기(m). */
  wide: number;
  tall: number;
  flip: boolean;
  /** 나중 점(placeDecals late)에 놓인 조각: 달라는 자리에서만 읽는다. */
  late?: true;
}

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 크기를 이만큼 흔든다. */
const SIZE = 0.15;
/** 두 조각의 가운데는 둘의 평균 크기의 이만큼 넘게 떨어진다. */
const APART = 0.6;
/** 같은 사진은 제 크기의 이만큼 넘게 떨어진 곳에만 다시 쓴다. */
const AGAIN = 1.6;
/** 조각의 네모 끝에서 이만큼(반너비의 몫) 안쪽부터 제대로 덮은 것으로 센다. */
const COVER = 0.2;
/** 같은 벽으로 치는 앞뒤 거리(m). */
const DEEP = 24;

/** 벽 점들(고르게 흩어진 것)을 다 덮게 조각을 놓는다. late = 나중에 벽으로 친 자리의 점들: 먼저 놓인 조각은 건드리지 않고 빈 곳만 채운다(다른 벽의 무늬가 바뀌지 않게). */
export function placeDecals(points: readonly WallPoint[], kinds: readonly DecalKind[], seed: number, late: readonly WallPoint[] = []): Decal[] {
  const order = points.map((_, k) => k).sort((a, b) => hash2(a, seed, 3) - hash2(b, seed, 3));
  const out: Decal[] = [];
  const bins = new Bins(48);
  const put = (p: WallPoint, k: number, force: boolean, late = false): void => {
    const near = bins.around(p.at);
    const r = hash2(k, seed, 11);
    const fit = kinds.map((q, i) => ({ i, q })).filter(({ q }) => p.t >= q.from && p.t <= q.to);
    // 둘레에 쓰지 않은 사진 가운데에서 고른다(모두 썼으면 가장 멀리 있는 것).
    const gap = fit.map(({ i, q }) => {
      let d = Infinity;
      for (const o of near) if (o.kind === i && dot(o.axis, p.n) > 0) d = Math.min(d, Math.hypot(o.at[0] - p.at[0], o.at[1] - p.at[1], o.at[2] - p.at[2]) / Math.max(q.piece.wide, q.piece.tall));
      return d;
    });
    const free = fit.filter((_, k2) => gap[k2]! > AGAIN);
    let kind: number;
    if (free.length > 0) {
      let at = r * free.reduce((a, { q }) => a + (q.share ?? 1), 0);
      kind = (free.find(({ q }) => (at -= q.share ?? 1) < 0) ?? free[free.length - 1]!).i;
    } else kind = fit[gap.indexOf(Math.max(...gap))]!.i;
    const { piece } = kinds[kind]!;
    const size = 1 + SIZE * (2 * hash2(k, seed, 13) - 1);
    const d: Decal = { id: out.length, kind, at: p.at, ...facing(p.n), wide: piece.wide * size, tall: piece.tall * size, flip: hash2(k, seed, 17) < 0.5, ...(late && { late }) };
    if (!force) for (const o of near) {
      if (dot(o.axis, d.axis) < 0.3) continue;
      const g: V3 = [p.at[0] - o.at[0], p.at[1] - o.at[1], p.at[2] - o.at[2]];
      if (Math.abs(dot(g, o.axis)) > DEEP) continue;
      if (Math.max(Math.abs(dot(g, o.u)) / ((o.wide + d.wide) / 2), Math.abs(dot(g, o.v)) / ((o.tall + d.tall) / 2)) < APART) return;
    }
    out.push(d);
    bins.add(d);
  };
  for (const k of order) put(points[k]!, k, false);
  // 남은 빈틈.
  const fill = (p: WallPoint, k: number, late = false): void => {
    if (!bins.at(p.at).some((d) => edgeOf(d, p.at, p.n) > COVER)) put(p, k, true, late);
  };
  for (const k of order) fill(points[k]!, k);
  late.forEach((p, k) => fill(p, points.length + k, true));
  return out;
}

const facing = (n: V3): Pick<Decal, 'axis' | 'u' | 'v'> => frameOf(n[0], Math.min(0.75 * Math.hypot(n[0], n[2]), Math.max(0, n[1])), n[2]);

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 조각이 이 점을 덮는 정도: 가운데 1 ~ 끝 0. 다른 쪽을 보거나 앞뒤로 먼 면은 0. */
function edgeOf(d: Decal, p: V3, n: V3): number {
  const x = p[0] - d.at[0];
  const y = p[1] - d.at[1];
  const z = p[2] - d.at[2];
  const a = Math.abs(d.u[0] * x + d.u[1] * y + d.u[2] * z) / d.wide;
  if (a >= 0.5) return 0;
  const b = Math.abs(d.v[0] * x + d.v[1] * y + d.v[2] * z) / d.tall;
  if (b >= 0.5) return 0;
  const face = smooth(0.1, 0.45, dot(d.axis, n));
  if (face === 0) return 0;
  return (1 - 2 * Math.max(a, b)) * face * (1 - smooth(DEEP, DEEP * 1.4, Math.abs(d.axis[0] * x + d.axis[1] * y + d.axis[2] * z)));
}

/** 자리로 조각을 찾는 칸. */
class Bins {
  private readonly size: number;
  private readonly map = new Map<string, Decal[]>();

  constructor(size: number) {
    this.size = size;
  }

  add(d: Decal): void {
    const r = [0, 1, 2].map((c) => (Math.abs(d.u[c]!) * d.wide + Math.abs(d.v[c]!) * d.tall) / 2 + Math.abs(d.axis[c]!) * DEEP * 1.4);
    const lo = [0, 1, 2].map((c) => Math.floor((d.at[c]! - r[c]!) / this.size));
    const hi = [0, 1, 2].map((c) => Math.floor((d.at[c]! + r[c]!) / this.size));
    for (let i = lo[0]!; i <= hi[0]!; i++) for (let j = lo[1]!; j <= hi[1]!; j++) for (let k = lo[2]!; k <= hi[2]!; k++) {
      const key = `${i}_${j}_${k}`;
      const b = this.map.get(key);
      if (b) b.push(d);
      else this.map.set(key, [d]);
    }
  }

  /** 이웃 칸까지. */
  around(p: V3): readonly Decal[] {
    const out = new Set<Decal>();
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) for (const d of this.at([p[0] + i * this.size, p[1] + j * this.size, p[2] + k * this.size])) out.add(d);
    return [...out];
  }

  at(p: V3): readonly Decal[] {
    return this.map.get(`${Math.floor(p[0] / this.size)}_${Math.floor(p[1] / this.size)}_${Math.floor(p[2] / this.size)}`) ?? [];
  }
}

/** 넓은 색과 잔결을 나누는 크기(m): 넓은 색은 넓게, 잔결은 좁게 섞는다 — 넓은 색의 계단도, 두 무늬가 겹쳐 비치는 띠도 남지 않는다. */
const BROAD = 2.4;
const WIDE = 0.4;
const NARROW = 0.05;

/** 조각 밖은 거울처럼 접는다. */
const fold = (v: number): number => {
  const t = v - 2 * Math.floor(v / 2);
  return t > 1 ? 2 - t : t;
};

const part = [0, 0, 0];

/**
 * 조각을 벽에 감아 읽는다. 정면으로만 비추면 앞뒤로 누운 면(턱의 디딤과 밑)과 옆으로 돌아선 면에서 한 줄이 길게 늘어난다
 * → 그런 면은 앞뒤 거리만큼 무늬를 더 밀어 읽는다(모서리에서 펴 놓은 종이처럼 이어진다).
 */
function wrapped(piece: Piece, d: Decal, x: number, y: number, z: number, f: V3, texel: number, out: number[]): void {
  const s = d.u[0] * x + d.u[1] * y + d.u[2] * z;
  const t = d.v[0] * x + d.v[1] * y + d.v[2] * z;
  const deep = d.axis[0] * x + d.axis[1] * y + d.axis[2] * z;
  const [side, up] = [dot(d.u, f), dot(d.v, f)];
  const w = [dot(d.axis, f) ** 4, up ** 4, side ** 4];
  const sum = w[0]! + w[1]! + w[2]!;
  let used = 0;
  out[0] = out[1] = out[2] = 0;
  for (let k = 0; k < 3; k++) {
    const m = sum > 0 ? w[k]! / sum : k === 0 ? 1 : 0;
    if (m < 0.04) continue;
    const a = (k === 2 ? s - Math.sign(side) * deep : s) / d.wide;
    const b = (k === 1 ? t - Math.sign(up) * deep : t) / d.tall;
    tapPiece(piece, fold(0.5 + (d.flip ? -a : a)), fold(0.5 - b), texel, part);
    for (let c = 0; c < 3; c++) out[c]! += part[c]! * m;
    used += m;
  }
  for (let c = 0; c < 3; c++) out[c]! /= used;
}

export class DecalField {
  private readonly bins: Bins;
  private readonly kinds: readonly DecalKind[];

  constructor(decals: readonly Decal[], kinds: readonly DecalKind[], cell = 24) {
    this.kinds = kinds;
    this.bins = new Bins(cell);
    for (const d of decals) this.bins.add(d);
  }

  /** 이 점을 덮는 조각 수. */
  over(p: V3, n: V3): number {
    return this.bins.at(p).filter((d) => edgeOf(d, p, n) > 0).length;
  }

  /**
   * 이 점의 배율(rgb, 1 = 평균). n = 둘레를 고른 벽의 방향, texel = 굽는 한 칸(m), f = 이 점의 면 방향(턱의 디딤 · 밑 · 옆면).
   * late = 나중 조각을 읽는 몫(0이면 없는 셈 친다): 작게 주면 처음 조각이 제대로 덮은 데서는 처음 것이 보이고, 끝나는 데서 나중 것이 이어받는다.
   */
  tint(p: V3, n: V3, texel: number, out: number[] | Float32Array, f: V3 = n, late = 0): void {
    const hits: { d: Decal; e: number }[] = [];
    let top = 0;
    for (const d of this.bins.at(p)) {
      const e0 = d.late && late === 0 ? 0 : edgeOf(d, p, n) * (d.late ? late : 1);
      if (e0 <= 0) continue;
      const s = d.id * 7;
      const a = d.u[0] * p[0] + d.u[2] * p[2];
      const e = e0 * (1 + 0.55 * noise2(a / 7 + s, p[1] / 7 - s, 31) + 0.3 * noise2(a / 1.7 - s, p[1] / 1.7 + s, 32));
      if (e > top) top = e;
      hits.push({ d, e });
    }
    out[0] = out[1] = out[2] = 1;
    if (hits.length === 0) return;
    const low = [0, 0, 0];
    const high = [0, 0, 0];
    let wl = 0;
    let wh = 0;
    const l = [0, 0, 0];
    const h = [0, 0, 0];
    for (const { d, e } of hits) {
      const a = Math.max(0, e - top * (1 - WIDE));
      if (a === 0) continue;
      const x = p[0] - d.at[0];
      const y = p[1] - d.at[1];
      const z = p[2] - d.at[2];
      const { piece } = this.kinds[d.kind]!;
      wrapped(piece, d, x, y, z, f, Math.max(BROAD, texel), l);
      for (let c = 0; c < 3; c++) low[c]! += a * l[c]!;
      wl += a;
      const b = e - top * (1 - NARROW);
      if (b <= 0) continue;
      wrapped(piece, d, x, y, z, f, texel, h);
      for (let c = 0; c < 3; c++) high[c]! += (b * h[c]!) / Math.max(0.05, l[c]!);
      wh += b;
    }
    for (let c = 0; c < 3; c++) out[c] = (low[c]! / wl) * (high[c]! / wh);
  }
}
