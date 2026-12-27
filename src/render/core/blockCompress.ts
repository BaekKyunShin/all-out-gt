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

/** RGBA(알파 무시) → BC1. w·h는 4의 배수. 쉽게 쓴 같은 셈은 blockCompressReference.ts. */
export function encodeBC1(px: Uint8Array | Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array((w * h) / 2);
  // 평균과의 차이 × 16(정수). 2의 거듭제곱 배라 나누지 않고 끌고 가도 값이 비트까지 같다.
  const r = new Int32Array(16);
  const g = new Int32Array(16);
  const b = new Int32Array(16);
  const t = new Float32Array(16);
  const row = w * 4;
  let o = 0;
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      let mr = 0;
      let mg = 0;
      let mb = 0;
      let p = y * row + x * 4;
      for (let k = 0; k < 16; k += 4, p += row) {
        mr += (r[k] = px[p]!) + (r[k + 1] = px[p + 4]!) + (r[k + 2] = px[p + 8]!) + (r[k + 3] = px[p + 12]!);
        mg += (g[k] = px[p + 1]!) + (g[k + 1] = px[p + 5]!) + (g[k + 2] = px[p + 9]!) + (g[k + 3] = px[p + 13]!);
        mb += (b[k] = px[p + 2]!) + (b[k + 1] = px[p + 6]!) + (b[k + 2] = px[p + 10]!) + (b[k + 3] = px[p + 14]!);
      }
      // 색이 가장 넓게 퍼진 축(거듭제곱법 세 번).
      let rr = 0;
      let rg = 0;
      let rb = 0;
      let gg = 0;
      let gb = 0;
      let bb = 0;
      for (let k = 0; k < 16; k++) {
        const dr = (r[k] = r[k]! * 16 - mr);
        const dg = (g[k] = g[k]! * 16 - mg);
        const db = (b[k] = b[k]! * 16 - mb);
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
        if (l < 1e-6 * 256) break;
        ar = nr / l;
        ag = ng / l;
        ab = nb / l;
      }
      let lo = 0;
      let hi = 0;
      for (let k = 0; k < 16; k++) {
        const v = r[k]! * ar + g[k]! * ag + b[k]! * ab;
        t[k] = v;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      // 양끝을 조금 안으로: 눈금 네 개가 고르게 쓰인다.
      const inset = (hi - lo) / 20;
      lo += inset;
      hi -= inset;
      mr /= 16;
      mg /= 16;
      mb /= 16;
      const [top, low] = [hi / 16, lo / 16];
      let c0 = to565(mr + ar * top, mg + ag * top, mb + ab * top);
      let c1 = to565(mr + ar * low, mg + ag * low, mb + ab * low);
      let a = hi;
      let z = lo;
      if (c0 < c1) {
        const c = c0;
        c0 = c1;
        c1 = c;
        a = lo;
        z = hi;
      }
      let bits = 0;
      if (c0 !== c1) {
        const scale = 3 / (z - a);
        for (let k = 15; k >= 0; k--) {
          const v = (t[k]! - a) * scale;
          // 눈금 0 · 1 · 2 · 3(가장 가까운 것) → 번호 0 · 2 · 3 · 1.
          bits = (bits << 2) | (v < 0.5 ? 0 : v < 1.5 ? 2 : v < 2.5 ? 3 : 1);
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

const step5 = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 31 : Math.round((v * 31) / 255));
const step6 = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 63 : Math.round((v * 63) / 255));
const to565 = (r: number, g: number, b: number): number => (step5(r) << 11) | (step6(g) << 5) | step5(b);

/** BC4의 번호: (두 끝의 차 << 8 | 위 끝에서 내려온 만큼) → 3비트. */
const BC4_CODES = ((): Uint8Array => {
  const out = new Uint8Array(65536);
  for (let range = 1; range < 256; range++) for (let d = 0; d <= range; d++) {
    const s = Math.round(d * (7 / range));
    out[(range << 8) | d] = s === 0 ? 0 : s === 7 ? 1 : s + 1;
  }
  return out;
})();

/** 한 채널 → BC4(여덟 눈금). stride·at을 주면 BC5의 반쪽을 채운다. 쉽게 쓴 같은 셈은 blockCompressReference.ts. */
export function encodeBC4(src: Uint8Array, w: number, h: number, out = new Uint8Array((w * h) / 2), stride = 8, at = 0): Uint8Array {
  const code = BC4_CODES;
  const v = new Uint8Array(16);
  let o = at;
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      let lo = 255;
      let hi = 0;
      let p = y * w + x;
      for (let k = 0; k < 16; k += 4, p += w) {
        const a = (v[k] = src[p]!);
        const b = (v[k + 1] = src[p + 1]!);
        const c = (v[k + 2] = src[p + 2]!);
        const d = (v[k + 3] = src[p + 3]!);
        if (a < lo) lo = a;
        if (a > hi) hi = a;
        if (b < lo) lo = b;
        if (b > hi) hi = b;
        if (c < lo) lo = c;
        if (c > hi) hi = c;
        if (d < lo) lo = d;
        if (d > hi) hi = d;
      }
      out[o] = hi;
      out[o + 1] = lo;
      if (hi > lo) {
        const e = ((hi - lo) << 8) + hi;
        // 3비트 × 16칸을 24비트씩 두 번.
        const low = code[e - v[0]!]! | (code[e - v[1]!]! << 3) | (code[e - v[2]!]! << 6) | (code[e - v[3]!]! << 9) | (code[e - v[4]!]! << 12) | (code[e - v[5]!]! << 15) | (code[e - v[6]!]! << 18) | (code[e - v[7]!]! << 21);
        const top = code[e - v[8]!]! | (code[e - v[9]!]! << 3) | (code[e - v[10]!]! << 6) | (code[e - v[11]!]! << 9) | (code[e - v[12]!]! << 12) | (code[e - v[13]!]! << 15) | (code[e - v[14]!]! << 18) | (code[e - v[15]!]! << 21);
        out[o + 2] = low & 255;
        out[o + 3] = (low >> 8) & 255;
        out[o + 4] = low >> 16;
        out[o + 5] = top & 255;
        out[o + 6] = (top >> 8) & 255;
        out[o + 7] = top >> 16;
      }
      o += stride;
    }
  }
  return out;
}

/** 색만 가로세로 반으로(RGBA — 알파는 쓰지 않으므로 비워 둔다). halveGamma와 같은 셈이다. */
function halveColor(src: Uint8Array | Uint8ClampedArray, w: number, h: number): Uint8Array {
  const lin = TO_LINEAR.srgb;
  const back = FROM_LINEAR.srgb;
  const out = new Uint8Array(w * h);
  const row = w * 4;
  let o = 0;
  for (let j = 0; j < h >> 1; j++) {
    let k = j * 2 * row;
    for (let i = 0; i < w >> 1; i++, k += 8, o += 4) {
      const n = k + row;
      out[o] = back[((lin[src[k]!]! + lin[src[k + 4]!]! + lin[src[n]!]! + lin[src[n + 4]!]!) * (STEPS / 4) + 0.5) | 0]!;
      out[o + 1] = back[((lin[src[k + 1]!]! + lin[src[k + 5]!]! + lin[src[n + 1]!]! + lin[src[n + 5]!]!) * (STEPS / 4) + 0.5) | 0]!;
      out[o + 2] = back[((lin[src[k + 2]!]! + lin[src[k + 6]!]! + lin[src[n + 2]!]! + lin[src[n + 6]!]!) * (STEPS / 4) + 0.5) | 0]!;
    }
  }
  return out;
}

/** 색 그림(RGBA, sRGB) → 밉 단계마다 BC1(짧은 변이 4칸이 될 때까지). */
export function compressColor(px: Uint8Array | Uint8ClampedArray, w: number, h = w): Uint8Array[] {
  const out: Uint8Array[] = [];
  let a = px;
  for (let [x, y] = [w, h]; x >= 4 && y >= 4; x >>= 1, y >>= 1) {
    out.push(encodeBC1(a, x, y));
    if (Math.min(x, y) > 4) a = halveColor(a, x, y);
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

/** 한 채널을 가로세로 반으로(값 그대로 평균). */
function halvePlain(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array((w * h) / 4);
  let o = 0;
  for (let j = 0; j < h >> 1; j++) {
    let k = j * 2 * w;
    for (let i = 0; i < w >> 1; i++, k += 2) out[o++] = (src[k]! + src[k + 1]! + src[k + w]! + src[k + w + 1]! + 2) >> 2;
  }
  return out;
}

/** 한 채널 둘(면의 기울기, 128 = 0) → 밉 단계마다 BC5(짧은 변이 4칸이 될 때까지). 기울기는 값 그대로 평균한다. */
export function compressSlopes(x: Uint8Array, y: Uint8Array, w: number, h = w): Uint8Array[] {
  const out: Uint8Array[] = [];
  let [a, b] = [x, y];
  for (let [sw, sh] = [w, h]; sw >= 4 && sh >= 4; sw >>= 1, sh >>= 1) {
    const d = new Uint8Array(sw * sh);
    encodeBC4(a, sw, sh, d, 16, 0);
    encodeBC4(b, sw, sh, d, 16, 8);
    out.push(d);
    if (Math.min(sw, sh) > 4) [a, b] = [halvePlain(a, sw, sh), halvePlain(b, sw, sh)];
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
