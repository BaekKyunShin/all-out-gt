/**
 * 사진에서 온 색의 밝기로 요철을 어림한다: 금과 틈은 어둡고 튀어나온 모서리는 밝다. 노멀 그림을 따로 받지 않아도 된다(워커에서 돈다).
 * 돌려주는 것 = 면 방향의 가로·세로 성분(128 = 0). 그림의 가로 = 벽을 따라, 세로 = 위쪽.
 * 쉽게 쓴 같은 셈은 reliefReference.ts — 둘이 바이트까지 같은지 시험이 견준다.
 */
export const RELIEF = {
  bump: 1.7,
  /** 이보다 느린 밝기 차이(칸)는 색의 얼룩으로 보고 뺀다. */
  broad: 6,
  much: 0.6,
  /** 한 칸의 값이 닿는 거리(칸): 띠로 나눠 셈할 때 위아래로 이만큼 더 읽는다. */
  reach: 14,
} as const;

const LOG = Float32Array.from({ length: 256 }, (_, v) => {
  const l = v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  return Math.log(Math.max(l, 1e-3));
});
const [RED, GREEN, BLUE] = [0.25, 0.55, 0.2].map((k) => Float64Array.from(LOG, (v) => k * v)) as [Float64Array, Float64Array, Float64Array];

export function reliefOf(px: Uint8Array | Uint8ClampedArray, w: number, h = w): { x: Uint8Array; y: Uint8Array } {
  const n = w * h;
  const l = new Float32Array(n);
  for (let k = 0, p = 0; k < n; k++, p += 4) l[k] = RED[px[p]!]! + GREEN[px[p + 1]!]! + BLUE[px[p + 2]!]!;
  // 큰 그림에서는 배열 하나가 16MB라 돌려 쓴다.
  const spare = new Float32Array(n);
  const wide = new Float32Array(n);
  box(l, wide, spare, w, h, RELIEF.broad);
  box(wide, wide, spare, w, h, RELIEF.broad);
  const f = soft(l, spare, w, h);
  for (let k = 0; k < n; k++) f[k]! -= RELIEF.much * wide[k]!;
  const x = new Uint8Array(n);
  const y = new Uint8Array(n);
  const tilt = (k: number, left: number, right: number, down: number, up: number): void => {
    const gx = (f[right]! - f[left]!) * RELIEF.bump;
    const gy = (f[up]! - f[down]!) * RELIEF.bump;
    const s = 127 / Math.sqrt(gx * gx + gy * gy + 1);
    x[k] = 128.5 - gx * s;
    y[k] = 128.5 - gy * s;
  };
  for (let j = 0; j < h; j++) {
    const at = j * w;
    const up = Math.min(h - 1, j + 1) * w;
    const down = Math.max(0, j - 1) * w;
    tilt(at, at, at + Math.min(w - 1, 1), down, up);
    for (let i = 1; i < w - 1; i++) tilt(at + i, at + i - 1, at + i + 1, down + i, up + i);
    if (w > 1) tilt(at + w - 1, at + w - 2, at + w - 1, down + w - 1, up + w - 1);
  }
  return { x, y };
}

/** 이웃 셋의 1·2·1 평균(가로·세로). a = 돌려 쓰는 빈 배열. */
function soft(src: Float32Array, a: Float32Array, w: number, h: number): Float32Array {
  const b = new Float32Array(src.length);
  for (let j = 0; j < h; j++) {
    const o = j * w;
    const e = o + w - 1;
    a[o] = (src[o]! + 2 * src[o]! + src[Math.min(e, o + 1)]!) / 4;
    for (let k = o + 1; k < e; k++) a[k] = (src[k - 1]! + 2 * src[k]! + src[k + 1]!) / 4;
    if (e > o) a[e] = (src[e - 1]! + 2 * src[e]! + src[e]!) / 4;
  }
  for (let j = 0; j < h; j++) {
    const o = j * w;
    const up = Math.max(0, j - 1) * w - o;
    const down = Math.min(h - 1, j + 1) * w - o;
    for (let k = o; k < o + w; k++) b[k] = (a[k + up]! + 2 * a[k]! + a[k + down]!) / 4;
  }
  return b;
}

/** 한 변 2r + 1칸의 평균을 out에(src와 같아도 된다. a = 돌려 쓰는 빈 배열). 세로도 줄 단위로 훑는다 — 한 칸씩 내려가면 메모리를 건너뛰느라 몇 배 느리다. */
function box(src: Float32Array, out: Float32Array, a: Float32Array, w: number, h: number, r: number): void {
  const size = 2 * r + 1;
  for (let j = 0; j < h; j++) {
    const o = j * w;
    const e = o + w - 1;
    let sum = 0;
    for (let q = -r; q <= r; q++) sum += src[Math.min(e, Math.max(o, o + q))]!;
    for (let k = o; k <= e; k++) {
      a[k] = sum / size;
      const into = k + r + 1;
      const from = k - r;
      sum += src[into > e ? e : into]! - src[from < o ? o : from]!;
    }
  }
  const sums = new Float64Array(w);
  for (let q = -r; q <= r; q++) {
    const o = Math.min(h - 1, Math.max(0, q)) * w;
    for (let i = 0; i < w; i++) sums[i]! += a[o + i]!;
  }
  for (let j = 0; j < h; j++) {
    const o = j * w;
    const into = Math.min(h - 1, j + r + 1) * w;
    const from = Math.max(0, j - r) * w;
    for (let i = 0; i < w; i++) {
      const sum = sums[i]!;
      out[o + i] = sum / size;
      sums[i] = sum + (a[into + i]! - a[from + i]!);
    }
  }
}
