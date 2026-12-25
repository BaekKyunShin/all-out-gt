/**
 * 사진에서 온 색의 밝기로 요철을 어림한다: 금과 틈은 어둡고 튀어나온 모서리는 밝다. 노멀 그림을 따로 받지 않아도 된다(워커에서 돈다).
 * 돌려주는 것 = 면 방향의 가로·세로 성분(128 = 0). 그림의 가로 = 벽을 따라, 세로 = 위쪽.
 */
const BUMP = 1.7;
/** 이보다 느린 밝기 차이(칸)는 색의 얼룩으로 보고 뺀다. */
const BROAD = 6;
const MUCH = 0.6;

const LOG = Float32Array.from({ length: 256 }, (_, v) => {
  const l = v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  return Math.log(Math.max(l, 1e-3));
});

export function reliefOf(px: Uint8Array | Uint8ClampedArray, side: number): { x: Uint8Array; y: Uint8Array } {
  const n = side * side;
  const l = new Float32Array(n);
  for (let k = 0; k < n; k++) l[k] = 0.25 * LOG[px[k * 4]!]! + 0.55 * LOG[px[k * 4 + 1]!]! + 0.2 * LOG[px[k * 4 + 2]!]!;
  const wide = box(box(l, side, BROAD), side, BROAD);
  const h = soft(l, side);
  for (let k = 0; k < n; k++) h[k]! -= MUCH * wide[k]!;
  const x = new Uint8Array(n);
  const y = new Uint8Array(n);
  for (let j = 0; j < side; j++) {
    const up = Math.min(side - 1, j + 1) * side;
    const down = Math.max(0, j - 1) * side;
    for (let i = 0; i < side; i++) {
      const gx = (h[j * side + Math.min(side - 1, i + 1)]! - h[j * side + Math.max(0, i - 1)]!) * BUMP;
      const gy = (h[up + i]! - h[down + i]!) * BUMP;
      const s = 127 / Math.sqrt(gx * gx + gy * gy + 1);
      x[j * side + i] = 128.5 - gx * s;
      y[j * side + i] = 128.5 - gy * s;
    }
  }
  return { x, y };
}

/** 이웃 셋의 1·2·1 평균(가로·세로). */
function soft(src: Float32Array, w: number): Float32Array {
  const n = src.length;
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i;
    a[k] = (src[i > 0 ? k - 1 : k]! + 2 * src[k]! + src[i < w - 1 ? k + 1 : k]!) / 4;
  }
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i;
    b[k] = (a[j > 0 ? k - w : k]! + 2 * a[k]! + a[j < w - 1 ? k + w : k]!) / 4;
  }
  return b;
}

/** 한 변 2r + 1칸의 평균(칸 수와 상관없이 빠르다). */
function box(src: Float32Array, w: number, r: number): Float32Array {
  const pass = (from: Float32Array, stride: number, hop: number): Float32Array => {
    const out = new Float32Array(from.length);
    for (let l = 0; l < w; l++) {
      const o = l * hop;
      let sum = 0;
      for (let q = -r; q <= r; q++) sum += from[o + Math.min(w - 1, Math.max(0, q)) * stride]!;
      for (let i = 0; i < w; i++) {
        out[o + i * stride] = sum / (2 * r + 1);
        sum += from[o + Math.min(w - 1, i + r + 1) * stride]! - from[o + Math.max(0, i - r) * stride]!;
      }
    }
    return out;
  };
  return pass(pass(src, 1, w), w, 1);
}
