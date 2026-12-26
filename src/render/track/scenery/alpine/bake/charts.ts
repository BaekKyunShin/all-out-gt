import { sample, type Raster } from '../../land/bake/raster.ts';

type V3 = readonly [number, number, number];

/**
 * 조각: 위에서 본 정사각 땅 하나를, 그 땅이 평균으로 보는 방향(axis)에서 정면으로 편 텍스처 네모.
 * 위에서 찍은 대로 입히면 벽에서 세로로 늘어지지만, 면을 마주 보고 펴면 벽도 바닥도 고르게 담긴다.
 */
export interface Chart {
  x0: number;
  z0: number;
  size: number;
  axis: V3;
  /** 텍스처 가로·세로가 세계에서 가리키는 방향(단위 벡터). */
  u: V3;
  v: V3;
  /** 텍스처 첫 칸 모서리(여백 포함)의 u·v 좌표(m). */
  u0: number;
  v0: number;
  /** 텍스처 한 칸의 길이(m). */
  texel: number;
  /** 텍스처 네모의 크기(칸, 여백 포함 — 압축 블록과 밉맵에 맞게 8의 배수). */
  w: number;
  h: number;
  /** 땅이 axis 방향으로 놓인 범위(m) — 면을 찾을 때 훑는 구간. */
  near: number;
  far: number;
  /** 놓인 층과 그 안의 자리(칸) — packCharts가 채운다. */
  layer: number;
  px: number;
  py: number;
}

export interface ChartOptions {
  /** 텍스처 네모 한 변의 상한(칸). */
  maxPixels: number;
  /** 이웃 땅까지 채우는 가장자리(칸) — 밉맵이 번지지 않게. */
  pad: number;
  /** 정사각 땅 한 변의 하한·상한(m). */
  minSize: number;
  maxSize: number;
}

const dot = (a: V3, x: number, y: number, z: number): number => a[0] * x + a[1] * y + a[2] * z;
const norm = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};

/** 면이 axis에서 이보다 비스듬하면(코사인) 접힌 것으로 센다. */
const FOLD_COS = 0.2;
const FOLD_SHARE = 0.06;
/** 한 조각 안에서 필요한 촘촘함이 이보다 더 다르면(배) 나눈다 — 먼 쪽까지 촘촘하게 펴는 낭비를 막는다. */
const NEED_SPREAD = 1.9;

/** need: 자리마다 필요한 텍스처 한 칸의 길이(m, 안 보이면 무한대). 높이와 같은 격자가 아니어도 된다. */
export function planCharts(h: Raster, need: Raster, o: ChartOptions): Chart[] {
  const out: Chart[] = [];
  const x1 = h.x0 + (h.w - 1) * h.step;
  const z1 = h.z0 + (h.h - 1) * h.step;
  const visit = (x0: number, z0: number, size: number): void => {
    const step = Math.max(h.step, size / 128);
    const n = Math.round(size / step);
    const pts: number[] = [];
    const nor: number[] = [];
    const needs: number[] = [];
    let ax = 0;
    let ay = 0;
    let az = 0;
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const x = x0 + i * step;
        const z = z0 + j * step;
        const t = nearest(need, x, z);
        if (!(t < Infinity)) continue;
        const e = h.step;
        const dx = (sample(h, x + e, z) - sample(h, x - e, z)) / (2 * e);
        const dz = (sample(h, x, z + e) - sample(h, x, z - e)) / (2 * e);
        // (−∂x, 1, −∂z)는 땅 넓이 1m²가 실제로 갖는 면 넓이만큼 길다 → 그대로 더하면 면 넓이로 가중한 평균이다.
        ax -= dx;
        ay += 1;
        az -= dz;
        const l = Math.hypot(dx, 1, dz);
        pts.push(x, sample(h, x, z), z);
        nor.push(-dx / l, 1 / l, -dz / l);
        needs.push(t);
      }
    }
    if (needs.length === 0) return;
    const split = (): void => {
      const s = size / 2;
      visit(x0, z0, s);
      visit(x0 + s, z0, s);
      visit(x0, z0 + s, s);
      visit(x0 + s, z0 + s, s);
    };
    if (size > o.maxSize) return split();
    const axis = norm(ax, ay, az);
    // 세로 = 비탈 위쪽(평평하면 북쪽).
    const v = orthogonal(axis, axis[1] > 0.98 ? [0, 0, -1] : [0, 1, 0]);
    const u: V3 = [v[1] * axis[2] - v[2] * axis[1], v[2] * axis[0] - v[0] * axis[2], v[0] * axis[1] - v[1] * axis[0]];
    let folded = 0;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < pts.length; k += 3) {
      if (dot(axis, nor[k]!, nor[k + 1]!, nor[k + 2]!) < FOLD_COS) folded++;
      const q = [dot(u, pts[k]!, pts[k + 1]!, pts[k + 2]!), dot(v, pts[k]!, pts[k + 1]!, pts[k + 2]!), dot(axis, pts[k]!, pts[k + 1]!, pts[k + 2]!)];
      for (let c = 0; c < 3; c++) {
        lo[c] = Math.min(lo[c]!, q[c]!);
        hi[c] = Math.max(hi[c]!, q[c]!);
      }
    }
    needs.sort((a, b) => a - b);
    const want = needs[Math.floor(needs.length * 0.03)]!;
    const block = (m: number): number => Math.ceil((m / want + 2 * o.pad) / 8) * 8;
    const w = block(hi[0]! - lo[0]!);
    const tall = block(hi[1]! - lo[1]!);
    const uneven = needs[Math.floor(needs.length * 0.6)]! / want > NEED_SPREAD;
    if (size > o.minSize && (Math.max(w, tall) > o.maxPixels || folded / needs.length > FOLD_SHARE || uneven)) return split();
    out.push({
      x0, z0, size, axis, u, v, texel: want, w, h: tall, near: hi[2]! + 4, far: lo[2]! - 4, layer: 0, px: 0, py: 0,
      u0: (lo[0]! + hi[0]!) / 2 - (w * want) / 2, v0: (lo[1]! + hi[1]!) / 2 - (tall * want) / 2,
    });
  };
  const top = 2 ** Math.ceil(Math.log2(Math.max(x1 - h.x0, z1 - h.z0)));
  visit(h.x0, h.z0, top);
  return out;
}

function orthogonal(axis: V3, want: V3): V3 {
  const d = dot(axis, want[0], want[1], want[2]);
  return norm(want[0] - axis[0] * d, want[1] - axis[1] * d, want[2] - axis[2] * d);
}

function nearest(r: Raster, x: number, z: number): number {
  const i = Math.round((x - r.x0) / r.step);
  const j = Math.round((z - r.z0) / r.step);
  return i < 0 || j < 0 || i >= r.w || j >= r.h ? Infinity : r.data[j * r.w + i]!;
}

/** 조각들을 정사각 층(한 변 side칸)에 겹치지 않게 채운다(높은 것부터 선반에). 층 수를 돌려준다. */
export function packCharts(charts: readonly Chart[], side: number): number {
  const shelves: { layer: number; y: number; h: number; x: number }[] = [];
  let layers = 0;
  let floor = side;
  for (const c of [...charts].sort((a, b) => b.h - a.h || b.w - a.w)) {
    if (c.w > side || c.h > side) throw new Error(`조각이 층보다 크다: ${c.w} × ${c.h}`);
    let s = shelves.find((q) => q.h >= c.h && q.x + c.w <= side);
    if (!s) {
      if (floor + c.h > side) {
        layers++;
        floor = 0;
      }
      s = { layer: layers - 1, y: floor, h: c.h, x: 0 };
      shelves.push(s);
      floor += c.h;
    }
    c.layer = s.layer;
    c.px = s.x;
    c.py = s.y;
    s.x += c.w;
  }
  return layers;
}

/** 세계 점 → 조각 안 좌표(0~1). */
export function chartUv(c: Chart, x: number, y: number, z: number): [number, number] {
  return [(dot(c.u, x, y, z) - c.u0) / (c.texel * c.w), (dot(c.v, x, y, z) - c.v0) / (c.texel * c.h)];
}

/** 조각 안 좌표(0~1) → 땅 위의 점: axis 앞쪽(보이는 쪽)에서 처음 만나는 면. */
export function chartPoint(c: Chart, h: Raster | ((x: number, z: number) => number), u: number, v: number, march = 3): [number, number, number] {
  const height = typeof h === 'function' ? h : (x: number, z: number): number => sample(h, x, z);
  const a = c.u0 + u * c.texel * c.w;
  const b = c.v0 + v * c.texel * c.h;
  const ox = c.u[0] * a + c.v[0] * b;
  const oy = c.u[1] * a + c.v[1] * b;
  const oz = c.u[2] * a + c.v[2] * b;
  const [nx, ny, nz] = c.axis;
  const above = (t: number): number => oy + ny * t - height(ox + nx * t, oz + nz * t);
  // 위를 보는 조각일수록 한 걸음에 높이가 많이 바뀐다 → 옆으로 march(m)씩 가게 걸음을 정한다.
  const stride = Math.max(march, Math.min(40, march / Math.max(0.05, Math.hypot(nx, nz))));
  let hi = c.near;
  let lo = hi;
  while (lo > c.far && above(lo) > 0) {
    hi = lo;
    lo -= stride;
  }
  for (let k = 0; k < 14; k++) {
    const m = (hi + lo) / 2;
    if (above(m) > 0) hi = m;
    else lo = m;
  }
  const t = (hi + lo) / 2;
  const x = ox + nx * t;
  const z = oz + nz * t;
  return [x, height(x, z), z];
}
