import type { Skin } from './reduce.ts';

type V3 = readonly [number, number, number];

/**
 * 절벽을 마주 보는 조각으로 편다. 알프스의 산은 위에서 본 네모마다 폈지만(charts.ts), 수직 벽은 위에서 보면 선이다
 * → 이어진 삼각형을 면 방향으로 모아 그 방향에서 정면으로 편다. 세로는 언제나 세계의 위쪽이라 지층과 물 자국이 곧게 담긴다.
 */
export interface Patch {
  axis: V3;
  /** 그림의 가로·세로가 세계에서 가리키는 방향. */
  u: V3;
  v: V3;
  /** 그림 첫 칸 모서리(여백 포함)의 u·v 좌표(m). */
  u0: number;
  v0: number;
  /** 한 칸의 길이(m). */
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
  /** 가장 촘촘한 한 칸(m). */
  finest: number;
}

/** 절벽으로 치는 면(위쪽 성분). 이보다 누운 면은 땅이다. */
const STEEP = 0.68;
/** 처음 모을 때 · 자투리를 붙일 때 축과의 각(코사인). */
const FACE = 0.45;
const LOOSE = 0.2;
/** 한 조각 안에서 필요한 촘촘함이 이보다 더 다르면(배) 나눈다. */
const SPREAD = 2.4;
/** 이보다 작은 조각(칸)은 이웃에 붙여 본다. */
const CRUMB = 140;

const dot = (a: V3, x: number, y: number, z: number): number => a[0] * x + a[1] * y + a[2] * z;

/** 삼각형마다 절벽인가(1). 홀로 떨어진 삼각형은 둘레를 따른다. */
export function cliffsOf(m: Skin): Uint8Array {
  const { n } = faces(m);
  const out = new Uint8Array(m.index.length / 3);
  for (let t = 0; t < out.length; t++) if (n[t * 3 + 1]! < STEEP) out[t] = 1;
  const next = neighbours(m);
  for (let round = 0; round < 2; round++) {
    const was = Uint8Array.from(out);
    for (let t = 0; t < out.length; t++) {
      const near = next(t);
      const same = near.filter((q) => was[q] === was[t]).length;
      if (near.length >= 2 && same === 0) out[t] = 1 - was[t]!;
    }
  }
  return out;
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

/** 벽 방향 → 조각의 세 축. 세로는 위쪽을 그 면에 눕힌 것. */
function frameOf(x: number, y: number, z: number): Pick<Patch, 'axis' | 'u' | 'v'> {
  const l = Math.hypot(x, y, z);
  const axis: V3 = [x / l, y / l, z / l];
  const k = Math.hypot(axis[0], axis[2]);
  const v: V3 = [(-axis[0] * axis[1]) / k, k, (-axis[2] * axis[1]) / k];
  return { axis, v, u: [v[1] * axis[2] - v[2] * axis[1], v[2] * axis[0] - v[0] * axis[2], v[0] * axis[1] - v[1] * axis[0]] };
}

export function planPatches(m: Skin, cliff: Uint8Array, o: PatchOptions): { patches: Patch[]; owner: Int32Array } {
  const { position: p, index, need } = m;
  const count = index.length / 3;
  const { n, area } = faces(m);
  const near = neighbours(m);
  const at = (t: number, e: number): V3 => {
    const v = index[t * 3 + e]! * 3;
    return [p[v]!, p[v + 1]!, p[v + 2]!];
  };
  const wants = Float32Array.from({ length: count }, (_, t) => Math.max(o.finest, Math.min(need[index[t * 3]!]!, need[index[t * 3 + 1]!]!, need[index[t * 3 + 2]!]!)));
  const owner = new Int32Array(count).fill(-1);
  const inside = o.maxPixels - 2 * o.pad - 4;
  // 겹침을 보는 도장판: 조각마다 새 번호를 찍는다.
  const S = inside * 2 + 8;
  const stamp = new Int32Array(S * S).fill(-1);
  interface Draft extends Pick<Patch, 'axis' | 'u' | 'v' | 'texel'> {
    lo: [number, number];
    hi: [number, number];
    /** 도장판 첫 칸의 u·v(칸). */
    org: [number, number];
    tris: number[];
  }
  const drafts: Draft[] = [];

  /** 이 삼각형을 조각에 넣을 수 있으면 넣는다. */
  const take = (d: Draft, id: number, t: number, cos: number): boolean => {
    if (dot(d.axis, n[t * 3]!, n[t * 3 + 1]!, n[t * 3 + 2]!) < cos) return false;
    const uv = [0, 1, 2].map((e) => {
      const q = at(t, e);
      return [dot(d.u, q[0], q[1], q[2]) / d.texel, dot(d.v, q[0], q[1], q[2]) / d.texel];
    }) as [number[], number[], number[]];
    const lo = [0, 1].map((c) => Math.min(d.lo[c]!, uv[0][c]!, uv[1][c]!, uv[2][c]!)) as [number, number];
    const hi = [0, 1].map((c) => Math.max(d.hi[c]!, uv[0][c]!, uv[1][c]!, uv[2][c]!)) as [number, number];
    if (hi[0] - lo[0] > inside || hi[1] - lo[1] > inside) return false;
    const local = uv.map((q) => [q[0]! - d.org[0], q[1]! - d.org[1]]) as [number[], number[], number[]];
    let over = 0;
    const cells: number[] = [];
    rasterize(local, S, S, (i, j) => {
      const c = j * S + i;
      if (stamp[c] === id) over++;
      else cells.push(c);
    });
    if (over > 0) return false;
    for (const c of cells) stamp[c] = id;
    d.lo = lo;
    d.hi = hi;
    d.tris.push(t);
    owner[t] = id;
    return true;
  };

  // 촘촘해야 하는 곳부터: 조각의 칸 크기는 씨앗이 정하고, 덜 촘촘해도 되는 이웃만 붙는다.
  const seeds = Array.from({ length: count }, (_, t) => t).filter((t) => cliff[t]).sort((a, b) => wants[a]! - wants[b]! || area[b]! - area[a]!);
  let stampId = 0;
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
    // 씨앗 둘레의 평균 방향(한 삼각형만 보면 턱 하나가 조각의 방향을 정한다).
    let [x, y, z] = [0, 0, 0];
    const around = new Set([s]);
    for (const a of near(s)) if (cliff[a]) for (const b of [a, ...near(a)]) if (cliff[b]) around.add(b);
    for (const t of around) {
      x += n[t * 3]! * area[t]!;
      y += n[t * 3 + 1]! * area[t]!;
      z += n[t * 3 + 2]! * area[t]!;
    }
    let f = frameOf(x, Math.min(0.75 * Math.hypot(x, z), Math.max(0, y)), z);
    if (!(Math.hypot(x, z) > 1e-9) || dot(f.axis, n[s * 3]!, n[s * 3 + 1]!, n[s * 3 + 2]!) < FACE) f = frameOf(n[s * 3]!, Math.max(0, n[s * 3 + 1]!), n[s * 3 + 2]!);
    const c = at(s, 0);
    const texel = wants[s]!;
    const org: [number, number] = [Math.floor(dot(f.u, c[0], c[1], c[2]) / texel) - S / 2, Math.floor(dot(f.v, c[0], c[1], c[2]) / texel) - S / 2];
    const d: Draft = { ...f, texel, lo: [Infinity, Infinity], hi: [-Infinity, -Infinity], org, tris: [] };
    const id = drafts.length;
    stampId = id;
    if (!take(d, id, s, -1)) {
      // 상한보다 큰 삼각형: 칸을 키워 담는다.
      const uv = [0, 1, 2].map((e) => at(s, e)).map((q) => [dot(f.u, q[0], q[1], q[2]), dot(f.v, q[0], q[1], q[2])]);
      const span = Math.max(...[0, 1].map((k) => Math.max(...uv.map((q) => q[k]!)) - Math.min(...uv.map((q) => q[k]!))));
      d.texel = (span / inside) * 1.01;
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
    stampId++;
    stamp.fill(-1);
    for (const t of d.tris) {
      const uv = [0, 1, 2].map((e) => {
        const q = at(t, e);
        return [dot(d.u, q[0], q[1], q[2]) / d.texel - d.org[0], dot(d.v, q[0], q[1], q[2]) / d.texel - d.org[1]];
      }) as [number[], number[], number[]];
      rasterize(uv, S, S, (i, j) => (stamp[j * S + i] = id));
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
    const block = (span: number): number => Math.ceil((span / d.texel + 2 * o.pad) / 4) * 4;
    const [w, hh] = [block(bx - ax), block(by - ay)];
    patches.push({ axis: d.axis, u: d.u, v: d.v, texel: d.texel, w, h: hh, u0: (ax + bx) / 2 - (w * d.texel) / 2, v0: (ay + by) / 2 - (hh * d.texel) / 2, layer: 0, px: 0, py: 0 });
  }
  return { patches, owner };
}
