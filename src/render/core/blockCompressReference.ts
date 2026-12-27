/**
 * 블록 압축의 기준 셈(시험에서만 쓴다): 읽기 쉽게 쓴 처음 판이다. 게임이 쓰는 blockCompress.ts는 같은 값을 더 빨리 내도록 풀어 쓴 것이라, 둘이 바이트까지 같은지 시험이 견준다.
 */
const STEPS = 4096;
const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
const SRGB = Uint8Array.from({ length: STEPS + 1 }, (_, k) => Math.round(255 * (k / STEPS <= 0.0031308 ? (k / STEPS) * 12.92 : 1.055 * (k / STEPS) ** (1 / 2.4) - 0.055)));

/** 가로세로 반으로(RGBA) — 빛의 양으로 평균한다. */
function halve(src: Uint8Array | Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let j = 0; j < h / 2; j++) for (let i = 0; i < w / 2; i++) for (let c = 0; c < 4; c++) {
    const k = (j * 2 * w + i * 2) * 4 + c;
    out[((j * w) / 2 + i) * 4 + c] = SRGB[((LINEAR[src[k]!]! + LINEAR[src[k + 4]!]! + LINEAR[src[k + w * 4]!]! + LINEAR[src[k + w * 4 + 4]!]!) * (STEPS / 4) + 0.5) | 0]!;
  }
  return out;
}

export function encodeBC1(px: Uint8Array | Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array((w * h) / 2);
  const r = new Float32Array(16);
  const g = new Float32Array(16);
  const b = new Float32Array(16);
  let o = 0;
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      let mr = 0;
      let mg = 0;
      let mb = 0;
      for (let k = 0; k < 16; k++) {
        const p = ((y + (k >> 2)) * w + x + (k & 3)) * 4;
        mr += r[k] = px[p]!;
        mg += g[k] = px[p + 1]!;
        mb += b[k] = px[p + 2]!;
      }
      mr /= 16;
      mg /= 16;
      mb /= 16;
      // 색이 가장 넓게 퍼진 축(거듭제곱법 세 번).
      let rr = 0;
      let rg = 0;
      let rb = 0;
      let gg = 0;
      let gb = 0;
      let bb = 0;
      for (let k = 0; k < 16; k++) {
        const dr = (r[k]! -= mr);
        const dg = (g[k]! -= mg);
        const db = (b[k]! -= mb);
        rr += dr * dr;
        rg += dr * dg;
        rb += dr * db;
        gg += dg * dg;
        gb += dg * db;
        bb += db * db;
      }
      let ar = 0.6;
      let ag = 0.7;
      let ab = 0.4;
      for (let q = 0; q < 3; q++) {
        const nr = rr * ar + rg * ag + rb * ab;
        const ng = rg * ar + gg * ag + gb * ab;
        const nb = rb * ar + gb * ag + bb * ab;
        const l = Math.sqrt(nr * nr + ng * ng + nb * nb);
        if (l < 1e-6) break;
        ar = nr / l;
        ag = ng / l;
        ab = nb / l;
      }
      let lo = 0;
      let hi = 0;
      for (let k = 0; k < 16; k++) {
        const t = (r[k] = r[k]! * ar + g[k]! * ag + b[k]! * ab);
        if (t < lo) lo = t;
        if (t > hi) hi = t;
      }
      // 양끝을 조금 안으로: 눈금 네 개가 고르게 쓰인다.
      const inset = (hi - lo) / 20;
      lo += inset;
      hi -= inset;
      let c0 = to565(mr + ar * hi, mg + ag * hi, mb + ab * hi);
      let c1 = to565(mr + ar * lo, mg + ag * lo, mb + ab * lo);
      let a = hi;
      let z = lo;
      if (c0 < c1) {
        [c0, c1] = [c1, c0];
        [a, z] = [z, a];
      }
      let bits = 0;
      if (c0 !== c1) {
        const scale = 3 / (z - a);
        for (let k = 15; k >= 0; k--) {
          const s = Math.min(3, Math.max(0, Math.round((r[k]! - a) * scale)));
          bits = (bits << 2) | (s === 0 ? 0 : s === 3 ? 1 : s + 1);
        }
      }
      out[o] = c0 & 255;
      out[o + 1] = c0 >> 8;
      out[o + 2] = c1 & 255;
      out[o + 3] = c1 >> 8;
      out[o + 4] = bits & 255;
      out[o + 5] = (bits >> 8) & 255;
      out[o + 6] = (bits >> 16) & 255;
      out[o + 7] = bits >>> 24;
      o += 8;
    }
  }
  return out;
}

function to565(r: number, g: number, b: number): number {
  const q = (v: number, n: number): number => Math.min(n, Math.max(0, Math.round((v * n) / 255)));
  return (q(r, 31) << 11) | (q(g, 63) << 5) | q(b, 31);
}

export function encodeBC4(src: Uint8Array, w: number, h: number, out = new Uint8Array((w * h) / 2), stride = 8, at = 0): Uint8Array {
  let o = at;
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      let lo = 255;
      let hi = 0;
      for (let k = 0; k < 16; k++) {
        const v = src[(y + (k >> 2)) * w + x + (k & 3)]!;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      out[o] = hi;
      out[o + 1] = lo;
      if (hi > lo) {
        const scale = 7 / (hi - lo);
        // 3비트 × 16칸을 24비트씩 두 번.
        for (let half = 0; half < 2; half++) {
          let bits = 0;
          for (let k = 7; k >= 0; k--) {
            const q = half * 8 + k;
            const s = Math.round((hi - src[(y + (q >> 2)) * w + x + (q & 3)]!) * scale);
            bits = (bits << 3) | (s === 0 ? 0 : s === 7 ? 1 : s + 1);
          }
          out[o + 2 + half * 3] = bits & 255;
          out[o + 3 + half * 3] = (bits >> 8) & 255;
          out[o + 4 + half * 3] = (bits >> 16) & 255;
        }
      }
      o += stride;
    }
  }
  return out;
}

/** 색 그림(RGBA) → 밉 단계마다 BC1. */
export function compressColor(px: Uint8Array | Uint8ClampedArray, w: number, h = w): Uint8Array[] {
  const out: Uint8Array[] = [];
  let a = px;
  for (let [x, y] = [w, h]; x >= 4 && y >= 4; x >>= 1, y >>= 1) {
    out.push(encodeBC1(a, x, y));
    a = halve(a, x, y);
  }
  return out;
}

/** 면의 기울기 둘 → 밉 단계마다 BC5. */
export function compressSlopes(x: Uint8Array, y: Uint8Array, w: number, h = w): Uint8Array[] {
  const out: Uint8Array[] = [];
  let [a, b] = [x, y];
  const half = (src: Uint8Array, sw: number, sh: number): Uint8Array => {
    const d = new Uint8Array((sw * sh) / 4);
    for (let j = 0; j < sh / 2; j++) for (let i = 0; i < sw / 2; i++) {
      const k = j * 2 * sw + i * 2;
      d[(j * sw) / 2 + i] = (src[k]! + src[k + 1]! + src[k + sw]! + src[k + sw + 1]! + 2) >> 2;
    }
    return d;
  };
  for (let [sw, sh] = [w, h]; sw >= 4 && sh >= 4; sw >>= 1, sh >>= 1) {
    const d = new Uint8Array(sw * sh);
    encodeBC4(a, sw, sh, d, 16, 0);
    encodeBC4(b, sw, sh, d, 16, 8);
    out.push(d);
    [a, b] = [half(a, sw, sh), half(b, sw, sh)];
  }
  return out;
}
