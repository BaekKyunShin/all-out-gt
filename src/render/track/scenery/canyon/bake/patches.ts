import { frameOf, wholeAxis, type V3 } from '../frame.ts';
import { PIECE_CELL } from '../landFile.ts';
import { stampOf, texelOf } from '../stamp.ts';
import type { Skin } from './reduce.ts';

/**
 * 절벽을 마주 보는 조각으로 편다. 알프스의 산은 위에서 본 네모마다 폈지만(charts.ts), 수직 벽은 위에서 보면 선이다
 * → 이어진 삼각형을 면 방향으로 모아 그 방향에서 정면으로 편다. 세로는 언제나 세계의 위쪽이라 지층과 물 자국이 곧게 담긴다.
 */
export interface Patch {
  axis: V3;
  /** axis를 담는 꼴(가장 긴 성분이 127인 정수). */
  whole: V3;
  /** 그림의 가로·세로가 세계에서 가리키는 방향. */
  u: V3;
  v: V3;
  /** 그림 첫 칸 모서리(여백 포함)의 u·v 좌표(m). 언제나 칸 크기의 정수 배다. */
  u0: number;
  v0: number;
  /** 한 칸의 길이(m, stamp.ts의 눈금 위). */
  texel: number;
  /** 크기(칸, 여백 포함, 4의 배수 — 압축 블록). */
  w: number;
  h: number;
  /** 놓인 층과 그 안의 자리(칸) — packPatches가 채운다. */
  layer: number;
  px: number;
  py: number;
}

export interface PatchOptions {
  /** 조각 한 변의 상한(칸, 여백 포함). */
  maxPixels: number;
  /** 가장자리 여백(칸): 이웃 색이 밉맵으로 번지지 않게. */
  pad: number;
  /** 가장 촘촘한 한 칸(m). 자리마다 다르면 x·z(m)에서 묻는다. */
  finest: number | ((x: number, z: number) => number);
}

/** 절벽으로 치는 면(둘레를 고른 방향의 위쪽 성분). 이보다 누운 면은 땅이다. */
const STEEP = 0.68;
/** 면의 방향을 고르는 반지름(m): 턱의 디딤과 밑이 따로 놀지 않게. */
const CALM = 4;
/** 처음 모을 때 · 자투리를 붙일 때 (고른 방향과) 축과의 각(코사인). */
const FACE = 0.6;
const LOOSE = 0.35;
/** 제 방향이 축을 이보다 더 등지면 넣지 않는다. */
const BACK = -0.45;
/** 한 칸에 겹쳐도 되는 앞뒤 거리(m): 턱과 그 밑. */
const DEEP = 2.5;
/** 한 조각 안에서 필요한 촘촘함이 이보다 더 다르면(배) 나눈다. */
const SPREAD = 1.7;
/** 흙비탈에 홀로 선 가파른 자리가 이보다 작고 낮으면(m², m) 절벽이 아니라 비탈의 굴곡이다. */
const SPECK = { area: 150, tall: 7 };
/** 이보다 작은 조각(칸)은 이웃에 붙여 본다. */
const CRUMB = 900;

const dot = (a: V3, x: number, y: number, z: number): number => a[0] * x + a[1] * y + a[2] * z;

/** 삼각형마다 둘레 CALM(m)의 면을 넓이로 가중해 고른 방향. */
function calmFaces(m: Skin): Float32Array {
  const { position: p, index } = m;
  const { n, area } = faces(m);
  const near = neighbours(m);
  const count = area.length;
  const mid = new Float32Array(count * 3);
  for (let t = 0; t < count; t++) for (let e = 0; e < 3; e++) for (let c = 0; c < 3; c++) mid[t * 3 + c]! += p[index[t * 3 + e]! * 3 + c]! / 3;
  const out = new Float32Array(count * 3);
  const seen = new Int32Array(count).fill(-1);
  for (let t = 0; t < count; t++) {
    const queue = [t];
    seen[t] = t;
    let [x, y, z] = [0, 0, 0];
    for (let q = 0; q < queue.length; q++) {
      const k = queue[q]!;
      const w = area[k]! * (1.1 - Math.hypot(mid[k * 3]! - mid[t * 3]!, mid[k * 3 + 1]! - mid[t * 3 + 1]!, mid[k * 3 + 2]! - mid[t * 3 + 2]!) / CALM);
      x += n[k * 3]! * w;
      y += n[k * 3 + 1]! * w;
      z += n[k * 3 + 2]! * w;
      for (const o of near(k)) {
        if (seen[o] === t || Math.hypot(mid[o * 3]! - mid[t * 3]!, mid[o * 3 + 1]! - mid[t * 3 + 1]!, mid[o * 3 + 2]! - mid[t * 3 + 2]!) > CALM) continue;
        seen[o] = t;
        queue.push(o);
      }
    }
    const l = Math.hypot(x, y, z) || 1;
    out.set([x / l, y / l, z / l], t * 3);
  }
  return out;
}

/** 꼭짓점마다 둘레를 고른 방향(단위 벡터): 사진 조각이 턱 하나하나를 따라 돌지 않게. */
export function calmNormals(m: Skin): Float32Array {
  const faces = calmFaces(m);
  const out = new Float32Array(m.position.length);
  m.index.forEach((v, k) => {
    const t = Math.floor(k / 3) * 3;
    for (let c = 0; c < 3; c++) out[v * 3 + c]! += faces[t + c]!;
  });
  for (let v = 0; v < out.length; v += 3) {
    const l = Math.hypot(out[v]!, out[v + 1]!, out[v + 2]!) || 1;
    for (let c = 0; c < 3; c++) out[v + c]! /= l;
  }
  return out;
}

/** 삼각형마다 절벽인가(1). 홀로 떨어진 삼각형은 둘레를 따른다. steep = 그 자리에서 절벽으로 치는 면 방향의 위쪽 성분. */
export function cliffsOf(m: Skin, steep: (x: number, y: number, z: number) => number = () => STEEP): Uint8Array {
  const { position: p, index } = m;
  const n = calmFaces(m);
  const out = new Uint8Array(index.length / 3);
  for (let t = 0; t < out.length; t++) {
    const [x, y, z] = [0, 1, 2].map((c) => (p[index[t * 3]! * 3 + c]! + p[index[t * 3 + 1]! * 3 + c]! + p[index[t * 3 + 2]! * 3 + c]!) / 3) as [number, number, number];
    if (n[t * 3 + 1]! < steep(x, y, z)) out[t] = 1;
  }
  const next = neighbours(m);
  for (let round = 0; round < 2; round++) {
    const was = Uint8Array.from(out);
    for (let t = 0; t < out.length; t++) {
      const near = next(t);
      const same = near.filter((q) => was[q] === was[t]).length;
      if (near.length >= 2 && same === 0) out[t] = 1 - was[t]!;
    }
  }
  specks(m, out, next);
  return out;
}

/** 작고 낮은 절벽 덩어리를 땅으로 돌린다: 흙비탈 한가운데 바위색 조각이 박힌 것처럼 보인다. */
function specks(m: Skin, cliff: Uint8Array, near: (t: number) => number[]): void {
  const { area } = faces(m);
  const seen = new Uint8Array(cliff.length);
  for (let s = 0; s < cliff.length; s++) {
    if (!cliff[s] || seen[s]) continue;
    const lump = [s];
    seen[s] = 1;
    let sum = 0;
    let [lo, hi] = [Infinity, -Infinity];
    for (let q = 0; q < lump.length; q++) {
      const t = lump[q]!;
      sum += area[t]!;
      for (let e = 0; e < 3; e++) {
        const y = m.position[m.index[t * 3 + e]! * 3 + 1]!;
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
      }
      for (const o of near(t)) if (cliff[o] && !seen[o]) {
        seen[o] = 1;
        lump.push(o);
      }
    }
    if (sum < SPECK.area && hi - lo < SPECK.tall) for (const t of lump) cliff[t] = 0;
  }
}

/** 꼭짓점마다 흙과 만나는 선에 가까운 정도: 그 선에서 1, 벽을 따라 reach(그 꼭짓점, m)만큼 가면 0. */
export function footOf({ position: p, index }: Skin, cliff: Uint8Array, reach: (v: number) => number): Float32Array {
  const n = p.length / 3;
  const kind = new Uint8Array(n);
  const next: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < cliff.length; t++) for (let e = 0; e < 3; e++) {
    const a = index[t * 3 + e]!;
    kind[a]! |= cliff[t] ? 1 : 2;
    if (cliff[t]) next[a]!.push(index[t * 3 + ((e + 1) % 3)]!, index[t * 3 + ((e + 2) % 3)]!);
  }
  const far = new Float32Array(n).fill(Infinity);
  let front: number[] = [];
  for (let v = 0; v < n; v++) if (kind[v] === 3) {
    far[v] = 0;
    front.push(v);
  }
  while (front.length > 0) {
    const then = new Set<number>();
    for (const a of front) for (const b of next[a]!) {
      const d = far[a]! + Math.hypot(p[a * 3]! - p[b * 3]!, p[a * 3 + 1]! - p[b * 3 + 1]!, p[a * 3 + 2]! - p[b * 3 + 2]!);
      if (d >= far[b]! || d > reach(b)) continue;
      far[b] = d;
      then.add(b);
    }
    front = [...then];
  }
  return Float32Array.from(far, (d, v) => (d === Infinity ? 0 : Math.max(0, 1 - d / reach(v))));
}

/** 삼각형의 방향(단위)과 넓이. */
function faces({ position: p, index }: Skin): { n: Float32Array; area: Float32Array } {
  const count = index.length / 3;
  const n = new Float32Array(count * 3);
  const area = new Float32Array(count);
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [index[t * 3]! * 3, index[t * 3 + 1]! * 3, index[t * 3 + 2]! * 3];
    const [ux, uy, uz] = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!];
    const [vx, vy, vz] = [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!];
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    const l = Math.hypot(x, y, z) || 1e-12;
    n.set([x / l, y / l, z / l], t * 3);
    area[t] = l / 2;
  }
  return { n, area };
}

/** 변을 나눠 쓰는 삼각형들. */
function neighbours({ index }: Skin): (t: number) => number[] {
  const edge = new Map<number, number[]>();
  const size = 2 ** 24;
  const key = (a: number, b: number): number => (a < b ? a * size + b : b * size + a);
  for (let t = 0; t < index.length / 3; t++) for (let e = 0; e < 3; e++) {
    const k = key(index[t * 3 + e]!, index[t * 3 + ((e + 1) % 3)]!);
    const list = edge.get(k);
    if (list) list.push(t);
    else edge.set(k, [t]);
  }
  return (t) => {
    const out: number[] = [];
    for (let e = 0; e < 3; e++) for (const q of edge.get(key(index[t * 3 + e]!, index[t * 3 + ((e + 1) % 3)]!))!) if (q !== t) out.push(q);
    return out;
  };
}

/** 세계 점 → 조각 그림의 자리(칸). */
export function patchUv(p: Pick<Patch, 'u' | 'v' | 'u0' | 'v0' | 'texel'>, at: V3): [number, number] {
  return [(dot(p.u, at[0], at[1], at[2]) - p.u0) / p.texel, (dot(p.v, at[0], at[1], at[2]) - p.v0) / p.texel];
}

/** 칸 가운데가 든 칸마다 부른다(변 위의 칸은 이웃 가운데 한 삼각형만 — 위·왼쪽 변 규칙). w0·w1·w2 = 꼭짓점의 몫. */
export function rasterize(uv: readonly [readonly number[], readonly number[], readonly number[]], w: number, h: number, hit: (i: number, j: number, w0: number, w1: number, w2: number) => void): void {
  let [a, b, c] = uv;
  let area = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (c[0]! - a[0]!) * (b[1]! - a[1]!);
  if (area === 0) return;
  const flip = area < 0;
  if (flip) {
    [b, c] = [c, b];
    area = -area;
  }
  const edge = (p: readonly number[], q: readonly number[]): [number, number, number, boolean] => {
    const dx = q[0]! - p[0]!;
    const dy = q[1]! - p[1]!;
    return [-dy, dx, dy * p[0]! - dx * p[1]!, dy < 0 || (dy === 0 && dx > 0)];
  };
  const [e0, e1, e2] = [edge(b, c), edge(c, a), edge(a, b)];
  const i0 = Math.max(0, Math.floor(Math.min(a[0]!, b[0]!, c[0]!) - 0.5));
  const i1 = Math.min(w - 1, Math.ceil(Math.max(a[0]!, b[0]!, c[0]!) - 0.5));
  const j0 = Math.max(0, Math.floor(Math.min(a[1]!, b[1]!, c[1]!) - 0.5));
  const j1 = Math.min(h - 1, Math.ceil(Math.max(a[1]!, b[1]!, c[1]!) - 0.5));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = i + 0.5;
    const y = j + 0.5;
    const f0 = e0[0] * x + e0[1] * y + e0[2];
    const f1 = e1[0] * x + e1[1] * y + e1[2];
    const f2 = e2[0] * x + e2[1] * y + e2[2];
    if (f0 < 0 || f1 < 0 || f2 < 0 || (f0 === 0 && !e0[3]) || (f1 === 0 && !e1[3]) || (f2 === 0 && !e2[3])) continue;
    if (flip) hit(i, j, f0 / area, f2 / area, f1 / area);
    else hit(i, j, f0 / area, f1 / area, f2 / area);
  }
}

export function planPatches(m: Skin, cliff: Uint8Array, o: PatchOptions): { patches: Patch[]; owner: Int32Array } {
  const { position: p, index, need } = m;
  const count = index.length / 3;
  const { n, area } = faces(m);
  const calm = calmFaces(m);
  const near = neighbours(m);
  const at = (t: number, e: number): V3 => {
    const v = index[t * 3 + e]! * 3;
    return [p[v]!, p[v + 1]!, p[v + 2]!];
  };
  const { finest } = o;
  const limit = (t: number): number => (typeof finest === 'number' ? finest : Math.min(...[0, 1, 2].map((e) => finest(p[index[t * 3 + e]! * 3]!, p[index[t * 3 + e]! * 3 + 2]!))));
  const wants = Float64Array.from({ length: count }, (_, t) => texelOf(stampOf(Math.max(limit(t), Math.min(need[index[t * 3]!]!, need[index[t * 3 + 1]!]!, need[index[t * 3 + 2]!]!)))));
  const owner = new Int32Array(count).fill(-1);
  const inside = o.maxPixels - 2 * o.pad - 4;
  // 겹침을 보는 도장판: 조각마다 새 번호를 찍는다.
  const S = inside * 2 + 8;
  const stamp = new Int32Array(S * S).fill(-1);
  const depth = new Float32Array(S * S);
  interface Draft extends Pick<Patch, 'axis' | 'whole' | 'u' | 'v' | 'texel'> {
    lo: [number, number];
    hi: [number, number];
    /** 도장판 첫 칸의 u·v(칸). */
    org: [number, number];
    tris: number[];
  }
  const drafts: Draft[] = [];

  /** 도장판에 찍는다. 이미 찍힌 면과 앞뒤로 DEEP 넘게 떨어져 겹치면(다른 벽이다) 찍지 않고 거짓. */
  const press = (local: [number[], number[], number[]], uv: [number[], number[], number[]], id: number): boolean => {
    let clash = 0;
    const cells: number[] = [];
    const deep: number[] = [];
    rasterize(local, S, S, (i, j, a, b, c) => {
      const k = j * S + i;
      const d = a * uv[0][2]! + b * uv[1][2]! + c * uv[2][2]!;
      if (stamp[k] === id && Math.abs(depth[k]! - d) > DEEP) clash++;
      cells.push(k);
      deep.push(d);
    });
    if (clash > cells.length * 0.02) return false;
    cells.forEach((k, q) => {
      depth[k] = stamp[k] === id ? Math.max(depth[k]!, deep[q]!) : deep[q]!;
      stamp[k] = id;
    });
    return true;
  };

  /** 이 삼각형을 조각에 넣을 수 있으면 넣는다. */
  const take = (d: Draft, id: number, t: number, cos: number): boolean => {
    if (dot(d.axis, calm[t * 3]!, calm[t * 3 + 1]!, calm[t * 3 + 2]!) < cos || dot(d.axis, n[t * 3]!, n[t * 3 + 1]!, n[t * 3 + 2]!) < Math.min(cos, BACK)) return false;
    const uv = [0, 1, 2].map((e) => {
      const q = at(t, e);
      return [dot(d.u, q[0], q[1], q[2]) / d.texel, dot(d.v, q[0], q[1], q[2]) / d.texel, dot(d.axis, q[0], q[1], q[2])];
    }) as [number[], number[], number[]];
    const lo = [0, 1].map((c) => Math.min(d.lo[c]!, uv[0][c]!, uv[1][c]!, uv[2][c]!)) as [number, number];
    const hi = [0, 1].map((c) => Math.max(d.hi[c]!, uv[0][c]!, uv[1][c]!, uv[2][c]!)) as [number, number];
    if (hi[0] - lo[0] > inside || hi[1] - lo[1] > inside) return false;
    const local = uv.map((q) => [q[0]! - d.org[0], q[1]! - d.org[1]]) as [number[], number[], number[]];
    if (!press(local, uv, id)) return false;
    d.lo = lo;
    d.hi = hi;
    d.tris.push(t);
    owner[t] = id;
    return true;
  };

  // 촘촘해야 하는 곳부터: 조각의 칸 크기는 씨앗이 정하고, 덜 촘촘해도 되는 이웃만 붙는다.
  const seeds = Array.from({ length: count }, (_, t) => t).filter((t) => cliff[t]).sort((a, b) => wants[a]! - wants[b]! || area[b]! - area[a]!);
  const grow = (d: Draft, id: number, start: number[], cos: number, open: (t: number) => boolean): void => {
    const queue = [...start];
    const tried = new Set(start);
    for (let q = 0; q < queue.length; q++) for (const t of near(queue[q]!)) {
      if (tried.has(t) || !open(t)) continue;
      tried.add(t);
      if (wants[t]! > d.texel * SPREAD * (cos < FACE ? 3 : 1) || wants[t]! < d.texel * 0.999) continue;
      if (take(d, id, t, cos)) queue.push(t);
    }
  };
  for (const s of seeds) {
    if (owner[s]! >= 0) continue;
    const [x, y, z] = [calm[s * 3]!, calm[s * 3 + 1]!, calm[s * 3 + 2]!];
    // 둘레를 따라 절벽이 된 평평한 삼각형은 볼 방향이 없다 → 아무 쪽에서나 비스듬히 본다.
    const whole = Math.hypot(x, z) < 1e-3 ? wholeAxis(0, 0.75, 1) : wholeAxis(x, Math.min(0.75 * Math.hypot(x, z), Math.max(0, y)), z);
    const f = frameOf(...whole);
    const c = at(s, 0);
    const texel = wants[s]!;
    const org: [number, number] = [Math.floor(dot(f.u, c[0], c[1], c[2]) / texel) - S / 2, Math.floor(dot(f.v, c[0], c[1], c[2]) / texel) - S / 2];
    const d: Draft = { ...f, whole, texel, lo: [Infinity, Infinity], hi: [-Infinity, -Infinity], org, tris: [] };
    const id = drafts.length;
    if (!take(d, id, s, -1)) {
      // 상한보다 큰 삼각형: 칸을 키워 담는다.
      const uv = [0, 1, 2].map((e) => at(s, e)).map((q) => [dot(f.u, q[0], q[1], q[2]), dot(f.v, q[0], q[1], q[2])]);
      const span = Math.max(...[0, 1].map((k) => Math.max(...uv.map((q) => q[k]!)) - Math.min(...uv.map((q) => q[k]!))));
      d.texel = texelOf(stampOf((span / inside) * 1.01) + 1);
      d.org = [Math.floor(dot(f.u, c[0], c[1], c[2]) / d.texel) - S / 2, Math.floor(dot(f.v, c[0], c[1], c[2]) / d.texel) - S / 2];
      if (!take(d, id, s, -1)) throw new Error(`조각에 담지 못한 삼각형 ${s}`);
    }
    drafts.push(d);
    grow(d, id, [s], FACE, (t) => cliff[t] === 1 && owner[t]! < 0);
  }

  // 자투리(모서리 · 턱 밑의 작은 조각)를 이웃 조각에 붙인다: 조금 늘어지더라도 조각 수가 크게 준다.
  const pixels = (d: Draft): number => (d.hi[0] - d.lo[0]) * (d.hi[1] - d.lo[1]);
  const crumb = drafts.map((d) => pixels(d) < CRUMB);
  drafts.forEach((d, id) => {
    if (crumb[id]) return;
    stamp.fill(-1);
    for (const t of d.tris) {
      const uv = [0, 1, 2].map((e) => {
        const q = at(t, e);
        return [dot(d.u, q[0], q[1], q[2]) / d.texel - d.org[0], dot(d.v, q[0], q[1], q[2]) / d.texel - d.org[1], dot(d.axis, q[0], q[1], q[2])];
      }) as [number[], number[], number[]];
      press(uv, uv, id);
    }
    grow(d, id, [...d.tris], LOOSE, (t) => cliff[t] === 1 && crumb[owner[t]!] === true);
  });

  // 다 빼앗긴 자투리를 지우고 번호를 다시 매긴다.
  const lists = new Map<number, number[]>();
  for (let t = 0; t < count; t++) if (owner[t]! >= 0) (lists.get(owner[t]!) ?? lists.set(owner[t]!, []).get(owner[t]!)!).push(t);
  const patches: Patch[] = [];
  for (const [id, tris] of [...lists].sort((a, b) => a[0] - b[0])) {
    const d = drafts[id]!;
    let [ax, ay, bx, by] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const t of tris) {
      owner[t] = patches.length;
      for (let e = 0; e < 3; e++) {
        const q = at(t, e);
        const a = dot(d.u, q[0], q[1], q[2]);
        const b = dot(d.v, q[0], q[1], q[2]);
        ax = Math.min(ax, a);
        bx = Math.max(bx, a);
        ay = Math.min(ay, b);
        by = Math.max(by, b);
      }
    }
    // 첫 칸은 정수 자리에: 왼쪽·위에 여백을 두고, 오른쪽·아래는 여백을 넘겨 4칸 단위로 맞춘다.
    const [u0, v0] = [ax, ay].map((lo) => Math.floor(lo / d.texel) - o.pad) as [number, number];
    const block = (hi: number, from: number): number => Math.ceil((hi / d.texel - from + o.pad) / 4) * 4;
    patches.push({ axis: d.axis, whole: d.whole, u: d.u, v: d.v, texel: d.texel, w: block(bx, u0), h: block(by, v0), u0: u0 * d.texel, v0: v0 * d.texel, layer: 0, px: 0, py: 0 });
  }
  return { patches, owner };
}

const CELL = PIECE_CELL;

/**
 * 조각을 모양대로 채워 넣는다(layer·px·py). 네모째 놓으면 절반 넘게 빈다 → 실제로 읽는 칸(여백 포함)만 겹치지 않게, 큰 것부터 들어가는 첫 자리에 놓는다.
 * 돌려주는 것 = 층 수.
 */
export function packPatches(m: Skin, patches: Patch[], owner: Int32Array, side: number, pad: number): number {
  const { position: p, index } = m;
  const lists = patches.map((): number[] => []);
  owner.forEach((k, t) => k >= 0 && lists[k]!.push(t));
  const N = side / CELL;
  const words = Math.ceil(N / 32) + 1;
  const layers: Uint32Array[] = [];
  const shapes = patches.map((q, k) => {
    const cw = Math.ceil(q.w / CELL);
    const ch = Math.ceil(q.h / CELL);
    const cells = new Uint8Array(cw * ch);
    for (const t of lists[k]!) {
      const uv = [0, 1, 2].map((e) => {
        const v = index[t * 3 + e]! * 3;
        return patchUv(q, [p[v]!, p[v + 1]!, p[v + 2]!]);
      }) as unknown as [number[], number[], number[]];
      touch(uv, pad, cw, ch, cells);
    }
    const w = Math.ceil(cw / 32);
    const bits = new Uint32Array(w * ch);
    let area = 0;
    cells.forEach((on, c) => {
      if (!on) return;
      area++;
      const i = c % cw;
      bits[((c - i) / cw) * w + (i >> 5)]! |= 1 << (i & 31);
    });
    return { k, cw, ch, w, bits, area };
  });
  shapes.sort((a, b) => b.area - a.area || b.ch - a.ch || a.k - b.k);
  for (const s of shapes) {
    let spot: [number, number, number] | undefined;
    for (let l = 0; !spot; l++) {
      if (l === layers.length) layers.push(new Uint32Array(words * N));
      const at = fit(layers[l]!, words, N, s);
      if (at) spot = [l, ...at];
      else if (l > 64) throw new Error('조각이 층보다 크다');
    }
    const [l, x, y] = spot;
    each(s, x, (row, word, v) => (layers[l]![(y + row) * words + word]! |= v));
    Object.assign(patches[s.k]!, { layer: l, px: x * CELL, py: y * CELL });
  }
  return layers.length;
}

interface Shape {
  cw: number;
  ch: number;
  w: number;
  bits: Uint32Array;
}

/** 모양을 x칸 옮긴 비트를 줄·낱말마다 내놓는다. */
function each({ ch, w, bits }: Shape, x: number, use: (row: number, word: number, v: number) => void): void {
  const s = x & 31;
  const o = x >> 5;
  for (let r = 0; r < ch; r++) for (let k = 0; k <= w; k++) {
    const v = ((k < w ? bits[r * w + k]! << s : 0) | (k > 0 && s > 0 ? bits[r * w + k - 1]! >>> (32 - s) : 0)) >>> 0;
    if (v) use(r, o + k, v);
  }
}

/** 들어가는 첫 자리 [x, y]. */
function fit(layer: Uint32Array, words: number, n: number, s: Shape): [number, number] | undefined {
  const { cw, ch, w, bits } = s;
  for (let y = 0; y + ch <= n; y++) for (let x = 0; x + cw <= n; x++) {
    const sh = x & 31;
    const o = x >> 5;
    let ok = true;
    for (let r = 0; r < ch && ok; r++) {
      const row = (y + r) * words + o;
      for (let k = 0; k <= w && ok; k++) {
        const v = (k < w ? bits[r * w + k]! << sh : 0) | (k > 0 && sh > 0 ? bits[r * w + k - 1]! >>> (32 - sh) : 0);
        if (v & layer[row + k]!) ok = false;
      }
    }
    if (ok) return [x, y];
  }
  return undefined;
}

/** 삼각형(여백 pad칸 포함)이 닿는 눈금을 표시한다. */
function touch(uv: readonly [readonly number[], readonly number[], readonly number[]], pad: number, cw: number, ch: number, out: Uint8Array): void {
  const turn = (uv[1][0]! - uv[0][0]!) * (uv[2][1]! - uv[0][1]!) - (uv[2][0]! - uv[0][0]!) * (uv[1][1]! - uv[0][1]!) < 0 ? -1 : 1;
  const edges = [0, 1, 2].map((e) => {
    const a = uv[e]!;
    const b = uv[(e + 1) % 3]!;
    const nx = -(b[1]! - a[1]!) * turn;
    const ny = (b[0]! - a[0]!) * turn;
    const l = Math.hypot(nx, ny) || 1;
    return [nx / l, ny / l, -(a[0]! * nx + a[1]! * ny) / l] as const;
  });
  const clamp = (v: number, n: number): number => Math.min(n - 1, Math.max(0, Math.floor(v / CELL)));
  const xs = uv.map((q) => q[0]!);
  const ys = uv.map((q) => q[1]!);
  const half = CELL / 2;
  for (let j = clamp(Math.min(...ys) - pad, ch); j <= clamp(Math.max(...ys) + pad, ch); j++) for (let i = clamp(Math.min(...xs) - pad, cw); i <= clamp(Math.max(...xs) + pad, cw); i++) {
    const x = i * CELL + half;
    const y = j * CELL + half;
    if (edges.every(([a, b, c]) => a * x + b * y + c + (Math.abs(a) + Math.abs(b)) * half >= -pad)) out[j * cw + i] = 1;
  }
}
