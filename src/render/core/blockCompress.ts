/**
 * 그림을 GPU가 바로 읽는 블록 압축 꼴로 바꾼다(워커에서 돈다): 색 = BC1(칸당 반 바이트), 한 채널 둘 = BC5, 오려 낸 색 = BC3(칸당 1바이트).
 * 받는 파일은 작은 WebP로 두고 GPU 메모리와 읽는 양만 1/8~1/4로 줄인다. DOM·three에 기대지 않는 순수 계산이다.
 */

const TO_LINEAR = {
  srgb: Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)),
  /** 빛은 제곱근으로 담는다. */
  sqrt: Float32Array.from({ length: 256 }, (_, v) => (v / 255) ** 2),
};
export type Curve = keyof typeof TO_LINEAR;
const STEPS = 4096;
const FROM_LINEAR: Record<Curve, Uint8Array> = {
  srgb: Uint8Array.from({ length: STEPS + 1 }, (_, k) => Math.round(255 * (k / STEPS <= 0.0031308 ? (k / STEPS) * 12.92 : 1.055 * (k / STEPS) ** (1 / 2.4) - 0.055))),
  sqrt: Uint8Array.from({ length: STEPS + 1 }, (_, k) => Math.round(255 * Math.sqrt(k / STEPS))),
};

/** 가로세로 반으로(ch 채널) — 빛의 양으로 평균한다. */
export function halveGamma(src: Uint8Array | Uint8ClampedArray, w: number, h: number, ch: number, curve: Curve): Uint8Array {
  const lin = TO_LINEAR[curve];
  const back = FROM_LINEAR[curve];
  const w2 = w >> 1;
  const h2 = h >> 1;
  const out = new Uint8Array(w2 * h2 * ch);
  const row = w * ch;
  for (let j = 0; j < h2; j++) {
    for (let i = 0; i < w2; i++) {
      const k = (j * 2 * w + i * 2) * ch;
      const o = (j * w2 + i) * ch;
      for (let c = 0; c < ch; c++) {
        out[o + c] = back[((lin[src[k + c]!]! + lin[src[k + ch + c]!]! + lin[src[k + row + c]!]! + lin[src[k + row + ch + c]!]!) * (STEPS / 4) + 0.5) | 0]!;
      }
    }
  }
  return out;
}

/** 한 변 side에서 4칸(블록 하나)까지의 밉 단계 수. */
export function mipCount(side: number): number {
  return Math.log2(side) - 1;
}

/** RGBA(알파 무시) → BC1. w·h는 4의 배수. */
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

/** 한 채널 → BC4(여덟 눈금). stride·at을 주면 BC5의 반쪽을 채운다. */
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

/** 정사각 색 그림(RGBA, sRGB) → 밉 단계마다 BC1. */
export function compressColor(px: Uint8Array | Uint8ClampedArray, side: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let a = px;
  for (let s = side; s >= 4; s >>= 1) {
    out.push(encodeBC1(a, s, s));
    if (s > 4) a = halveGamma(a, s, s, 4, 'srgb');
  }
  return out;
}

/** 오려 낸 그림(RGBA)을 가로세로 반으로: 색은 덮인 만큼만 섞는다(투명한 자리의 색이 가장자리로 번지지 않게). */
function halveCutout(src: Uint8Array | Uint8ClampedArray, w: number, h: number): Uint8Array {
  const lin = TO_LINEAR.srgb;
  const back = FROM_LINEAR.srgb;
  const w2 = w >> 1;
  const h2 = h >> 1;
  const out = new Uint8Array(w2 * h2 * 4);
  const at = [0, 4, w * 4, w * 4 + 4];
  for (let j = 0; j < h2; j++) {
    for (let i = 0; i < w2; i++) {
      const k = (j * 2 * w + i * 2) * 4;
      const o = (j * w2 + i) * 4;
      let sum = 0;
      for (const d of at) sum += src[k + d + 3]!;
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (const d of at) v += lin[src[k + d + c]!]! * (sum > 0 ? src[k + d + 3]! / sum : 0.25);
        out[o + c] = back[(v * STEPS + 0.5) | 0]!;
      }
      out[o + 3] = (sum + 2) >> 2;
    }
  }
  return out;
}

/** 오려 낸 그림(RGBA, sRGB) → 밉 단계마다 BC3(칸당 1바이트: 알파 8 + 색 8). 두 변이 4의 배수인 동안. */
export function compressCutout(px: Uint8Array | Uint8ClampedArray, w: number, h: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let a: Uint8Array | Uint8ClampedArray = px;
  for (let [x, y] = [w, h]; x % 4 === 0 && y % 4 === 0 && x * y > 0; x >>= 1, y >>= 1) {
    const d = new Uint8Array(x * y);
    const alpha = new Uint8Array(x * y);
    for (let k = 0; k < alpha.length; k++) alpha[k] = a[k * 4 + 3]!;
    encodeBC4(alpha, x, y, d, 16, 0);
    const color = encodeBC1(fillClear(a, x, y), x, y);
    for (let b = 0; b < color.length; b += 8) d.set(color.subarray(b, b + 8), b * 2 + 8);
    out.push(d);
    a = halveCutout(a, x, y);
  }
  return out;
}

/** 블록(4 × 4)마다 투명한 칸의 색을 덮인 칸의 평균으로 — 보이지 않는 색이 블록의 두 끝 색을 빼앗지 않게. */
function fillClear(src: Uint8Array | Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = Uint8Array.from(src);
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const m = [0, 0, 0, 0];
      for (let k = 0; k < 16; k++) {
        const p = ((y + (k >> 2)) * w + x + (k & 3)) * 4;
        for (let c = 0; c < 3; c++) m[c]! += src[p + c]! * src[p + 3]!;
        m[3]! += src[p + 3]!;
      }
      if (m[3] === 0) continue;
      for (let k = 0; k < 16; k++) {
        const p = ((y + (k >> 2)) * w + x + (k & 3)) * 4;
        if (src[p + 3]! < 16) for (let c = 0; c < 3; c++) out[p + c] = m[c]! / m[3]!;
      }
    }
  }
  return out;
}

/** 정사각 한 채널 둘(sun은 side칸, sky는 절반 크기) → 밉 단계마다 BC5. */
export function compressLight(sun: Uint8Array, sky: Uint8Array, side: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let a = sun;
  let b = double(sky, side / 2);
  for (let s = side; s >= 4; s >>= 1) {
    const d = new Uint8Array(s * s);
    encodeBC4(a, s, s, d, 16, 0);
    encodeBC4(b, s, s, d, 16, 8);
    out.push(d);
    if (s > 4) {
      a = halveGamma(a, s, s, 1, 'sqrt');
      b = s === side ? sky : halveGamma(b, s, s, 1, 'sqrt');
    }
  }
  return out;
}

/** 정사각 한 채널 둘(면의 기울기, 128 = 0) → 밉 단계마다 BC5. 기울기는 값 그대로 평균한다. */
export function compressSlopes(x: Uint8Array, y: Uint8Array, side: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let [a, b] = [x, y];
  const half = (src: Uint8Array, s: number): Uint8Array => {
    const h = s >> 1;
    const d = new Uint8Array(h * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < h; i++) {
      const k = j * 2 * s + i * 2;
      d[j * h + i] = (src[k]! + src[k + 1]! + src[k + s]! + src[k + s + 1]! + 2) >> 2;
    }
    return d;
  };
  for (let s = side; s >= 4; s >>= 1) {
    const d = new Uint8Array(s * s);
    encodeBC4(a, s, s, d, 16, 0);
    encodeBC4(b, s, s, d, 16, 8);
    out.push(d);
    if (s > 4) [a, b] = [half(a, s), half(b, s)];
  }
  return out;
}

/** 가로세로 두 배로(사이를 잇는다). */
function double(src: Uint8Array, n: number): Uint8Array {
  const out = new Uint8Array(n * n * 4);
  for (let j = 0; j < n * 2; j++) {
    const y = (j - 0.5) / 2;
    const j0 = Math.max(0, Math.floor(y));
    const j1 = Math.min(n - 1, j0 + 1);
    const g = Math.max(0, y - j0);
    for (let i = 0; i < n * 2; i++) {
      const x = (i - 0.5) / 2;
      const i0 = Math.max(0, Math.floor(x));
      const i1 = Math.min(n - 1, i0 + 1);
      const f = Math.max(0, x - i0);
      out[j * n * 2 + i] = (src[j0 * n + i0]! * (1 - f) + src[j0 * n + i1]! * f) * (1 - g) + (src[j1 * n + i0]! * (1 - f) + src[j1 * n + i1]! * f) * g + 0.5;
    }
  }
  return out;
}
