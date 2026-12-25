import type { Raster } from '../../land/bake/raster.ts';

/**
 * 높이 격자 → 메시. 높이 격자를 그대로 삼각형으로 이으면 수직 벽이 긴 삼각형 두 개가 된다 → 부피(칸마다 바위 속인가)로 바꿔 겉면을 뽑는다.
 * 벽에도 바닥처럼 고르게 꼭짓점이 생겨, 벽을 따라 무늬와 턱을 넣을 수 있다. 방법은 surface nets(칸마다 꼭짓점 하나, 칸을 가르는 변마다 네모 하나).
 */
export interface Shell {
  /** x·y·z. */
  position: Float32Array;
  /** 바깥에서 보아 반시계 방향인 삼각형. */
  index: Uint32Array;
}

export interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** 둘레 표본(높이 격자 5 × 5칸)의 가우스 폭(칸). */
const SPREAD = 1.1;

const KERNEL = (() => {
  const k: { di: number; dj: number; w: number }[] = [];
  for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) k.push({ di, dj, w: Math.exp(-(di * di + dj * dj) / (2 * SPREAD * SPREAD)) });
  const total = k.reduce((a, q) => a + q.w, 0);
  for (const q of k) q.w /= total;
  return k;
})();

/** 기둥마다 값이 있는 구간만 담은 표. 아래는 below, 위는 above. */
class Columns<T extends Float32Array | Int32Array> {
  readonly from: Int32Array;
  readonly at: Uint32Array;
  readonly size: Uint16Array;
  data: T;

  constructor(n: number, data: T) {
    this.from = new Int32Array(n);
    this.at = new Uint32Array(n);
    this.size = new Uint16Array(n);
    this.data = data;
  }

  get(column: number, k: number, below: number, above: number): number {
    const q = k - this.from[column]!;
    return q < 0 ? below : q >= this.size[column]! ? above : this.data[this.at[column]! + q]!;
  }
}

/**
 * box 안의 겉면을 칸 크기 s(m)로 뽑는다(box의 모서리는 s의 배수). soft(m) 위아래에서 속(+1)과 밖(−1)이 갈린다 — s의 절반보다 커야 평지의 높이가 맞는다. 가장자리는 열려 있고, 맞닿은 상자끼리는 가장자리 꼭짓점이 비트까지 같아 그대로 이어진다.
 */
export function isosurface(h: Raster, box: Box, s: number, soft = 1): Shell {
  // 앞쪽(x0·z0) 한 칸을 더 본다: 이웃 상자의 마지막 칸과 같은 칸이라 이음매의 꼭짓점이 같다.
  const i0 = Math.round(box.x0 / s) - 1;
  const j0 = Math.round(box.z0 / s) - 1;
  const nx = Math.round(box.x1 / s) - i0 + 1;
  const nz = Math.round(box.z1 / s) - j0 + 1;
  const field = density(h, i0, j0, s, nx, nz, soft);

  // 칸마다 꼭짓점: 부호가 갈리는 변들의 교점 평균.
  const cw = nx - 1;
  const ids = new Columns(cw * (nz - 1), new Int32Array(0));
  const position: number[] = [];
  const idData: number[] = [];
  const corner = new Float32Array(8);
  for (let j = 0; j + 1 < nz; j++) for (let i = 0; i < cw; i++) {
    const c = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i, (j + 1) * nx + i + 1] as const;
    let lo = Infinity;
    let hi = -Infinity;
    for (const q of c) {
      lo = Math.min(lo, field.from[q]!);
      hi = Math.max(hi, field.from[q]! + field.size[q]!);
    }
    const cell = j * cw + i;
    ids.from[cell] = lo - 1;
    ids.at[cell] = idData.length;
    ids.size[cell] = hi - lo + 2;
    for (let k = lo - 1; k <= hi; k++) {
      let inside = 0;
      for (let q = 0; q < 8; q++) if ((corner[q] = field.get(c[q & 3]!, k + (q >> 2), 1, -1)) > 0) inside++;
      if (inside === 0 || inside === 8) {
        idData.push(-1);
        continue;
      }
      let [x, y, z, n] = [0, 0, 0, 0];
      for (const [a, b, ax] of CUBE_EDGES) {
        const p = corner[a]!;
        const q = corner[b]!;
        if (p > 0 === q > 0) continue;
        const t = p / (p - q);
        x += (a & 1) + (ax === 0 ? t : 0);
        z += ((a >> 1) & 1) + (ax === 2 ? t : 0);
        y += (a >> 2) + (ax === 1 ? t : 0);
        n++;
      }
      idData.push(position.length / 3);
      position.push((i0 + i + x / n) * s, (k + y / n) * s, (j0 + j + z / n) * s);
    }
  }
  ids.data = Int32Array.from(idData);

  // 부호가 갈리는 격자 변마다 둘레 네 칸을 잇는 네모.
  const index: number[] = [];
  const id = (i: number, k: number, j: number): number => ids.get(j * cw + i, k, -1, -1);
  const quad = (a: number, b: number, c: number, d: number, flip: boolean): void => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    // 짧은 대각선으로 가른다.
    const far = (p: number, q: number): number => (position[p * 3]! - position[q * 3]!) ** 2 + (position[p * 3 + 1]! - position[q * 3 + 1]!) ** 2 + (position[p * 3 + 2]! - position[q * 3 + 2]!) ** 2;
    const t = far(a, c) <= far(b, d) ? [a, b, c, a, c, d] : [b, c, d, b, d, a];
    if (flip) index.push(t[0]!, t[2]!, t[1]!, t[3]!, t[5]!, t[4]!);
    else index.push(...t);
  };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const n = j * nx + i;
    const lo = field.from[n]! - 1;
    const hi = field.from[n]! + field.size[n]!;
    for (let k = lo; k <= hi; k++) {
      const here = field.get(n, k, 1, -1) > 0;
      if (i > 0 && j > 0 && i < nx - 1 && j < nz - 1 && here !== field.get(n, k + 1, 1, -1) > 0) quad(id(i - 1, k, j - 1), id(i - 1, k, j), id(i, k, j), id(i, k, j - 1), !here);
    }
    if (i > 0 && i + 1 < nx && j > 0 && j < nz - 1) {
      const m = n + 1;
      for (let k = Math.min(lo, field.from[m]! - 1); k <= Math.max(hi, field.from[m]! + field.size[m]!); k++) {
        const here = field.get(n, k, 1, -1) > 0;
        if (here !== field.get(m, k, 1, -1) > 0) quad(id(i, k - 1, j - 1), id(i, k, j - 1), id(i, k, j), id(i, k - 1, j), !here);
      }
    }
    if (j > 0 && j + 1 < nz && i > 0 && i < nx - 1) {
      const m = n + nx;
      for (let k = Math.min(lo, field.from[m]! - 1); k <= Math.max(hi, field.from[m]! + field.size[m]!); k++) {
        const here = field.get(n, k, 1, -1) > 0;
        if (here !== field.get(m, k, 1, -1) > 0) quad(id(i - 1, k - 1, j), id(i, k - 1, j), id(i, k, j), id(i - 1, k, j), !here);
      }
    }
  }
  return compact(position, index);
}

/** 어느 삼각형도 쓰지 않는 꼭짓점(더 본 가장자리 칸)을 뺀다. */
function compact(position: readonly number[], index: readonly number[]): Shell {
  const map = new Int32Array(position.length / 3).fill(-1);
  const kept: number[] = [];
  const out = new Uint32Array(index.length);
  index.forEach((v, k) => {
    if (map[v]! < 0) {
      map[v] = kept.length / 3;
      kept.push(position[v * 3]!, position[v * 3 + 1]!, position[v * 3 + 2]!);
    }
    out[k] = map[v]!;
  });
  return { position: Float32Array.from(kept), index: out };
}

/** 정육면체의 변(꼭짓점 번호 = x + 2z + 4y): [시작, 끝, 축(0 x · 1 y · 2 z)]. */
const CUBE_EDGES: readonly (readonly [number, number, number])[] = [
  [0, 1, 0], [2, 3, 0], [4, 5, 0], [6, 7, 0],
  [0, 2, 2], [1, 3, 2], [4, 6, 2], [5, 7, 2],
  [0, 4, 1], [1, 5, 1], [2, 6, 1], [3, 7, 1],
];

/** 격자점마다 바위 속인 정도(+1 속 ~ −1 밖): 둘레 높이들이 그 높이를 얼마나 넘는지의 가중 평균. */
function density(h: Raster, i0: number, j0: number, s: number, nx: number, nz: number, soft: number): Columns<Float32Array> {
  const out = new Columns(nx * nz, new Float32Array(0));
  const data: number[] = [];
  const near = new Float32Array(KERNEL.length);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const u = Math.round(((i0 + i) * s - h.x0) / h.step);
    const v = Math.round(((j0 + j) * s - h.z0) / h.step);
    let lo = Infinity;
    let hi = -Infinity;
    KERNEL.forEach(({ di, dj }, q) => {
      const y = h.data[Math.min(h.h - 1, Math.max(0, v + dj)) * h.w + Math.min(h.w - 1, Math.max(0, u + di))]!;
      near[q] = y;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    });
    const n = j * nx + i;
    const k0 = Math.floor((lo - soft) / s) + 1;
    const k1 = Math.ceil((hi + soft) / s) - 1;
    out.from[n] = k0;
    out.at[n] = data.length;
    out.size[n] = Math.max(0, k1 - k0 + 1);
    for (let k = k0; k <= k1; k++) {
      let f = 0;
      for (let q = 0; q < KERNEL.length; q++) {
        const d = (near[q]! - k * s) / soft;
        f += KERNEL[q]!.w * (d > 1 ? 1 : d < -1 ? -1 : d);
      }
      data.push(f === 0 ? 1e-6 : f);
    }
  }
  out.data = Float32Array.from(data);
  return out;
}
