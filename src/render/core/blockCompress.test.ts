import { describe, expect, it } from 'vitest';
import { compressColor, compressCutout, compressLight, compressSlopes, encodeBC1, encodeBC4, halveGamma, mipCount } from './blockCompress';
import * as reference from './blockCompressReference';

const rgb565 = (v: number): [number, number, number] => [((v >> 11) * 255) / 31, (((v >> 5) & 63) * 255) / 63, ((v & 31) * 255) / 31];

/** 블록 하나씩 풀기(시험용 — 규격 그대로). */
function decodeBC1(d: Uint8Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h * 3);
  for (let b = 0; b < d.length / 8; b++) {
    const c0 = d[b * 8]! | (d[b * 8 + 1]! << 8);
    const c1 = d[b * 8 + 2]! | (d[b * 8 + 3]! << 8);
    const p = [rgb565(c0), rgb565(c1)];
    const mix = (s: number): [number, number, number] => [0, 1, 2].map((k) => p[0]![k]! * (1 - s) + p[1]![k]! * s) as [number, number, number];
    const table = c0 > c1 ? [p[0]!, p[1]!, mix(1 / 3), mix(2 / 3)] : [p[0]!, p[1]!, mix(0.5), [0, 0, 0]];
    for (let k = 0; k < 16; k++) {
      const x = (b % (w / 4)) * 4 + (k & 3);
      const y = Math.floor(b / (w / 4)) * 4 + (k >> 2);
      out.set(table[(d[b * 8 + 4 + (k >> 2)]! >> ((k & 3) * 2)) & 3]!, (y * w + x) * 3);
    }
  }
  return out;
}

function decodeBC4(d: Uint8Array, w: number, h: number, stride = 8, at = 0): Float32Array {
  const out = new Float32Array(w * h);
  for (let b = 0; b < d.length / stride; b++) {
    const o = b * stride + at;
    const a = d[o]!;
    const z = d[o + 1]!;
    const table = a > z ? [a, z, ...[1, 2, 3, 4, 5, 6].map((k) => (a * (7 - k) + z * k) / 7)] : [a, z, ...[1, 2, 3, 4].map((k) => (a * (5 - k) + z * k) / 5), 0, 255];
    let bits = 0n;
    for (let k = 0; k < 6; k++) bits |= BigInt(d[o + 2 + k]!) << BigInt(8 * k);
    for (let k = 0; k < 16; k++) out[(Math.floor(b / (w / 4)) * 4 + (k >> 2)) * w + (b % (w / 4)) * 4 + (k & 3)] = table[Number((bits >> BigInt(3 * k)) & 7n)]!;
  }
  return out;
}

const psnr = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let e = 0;
  for (let k = 0; k < a.length; k++) e += (a[k]! - b[k]!) ** 2;
  return 10 * Math.log10((255 * 255) / Math.max(1e-9, e / a.length));
};

const N = 64;
/** 잔디·바위 같은 결: 밝기가 크게, 색은 조금 흔들린다. */
const photo = new Uint8Array(N * N * 4);
for (let k = 0; k < N * N; k++) {
  const s = Math.abs(Math.sin(k * 12.9898) * 43758.5453) % 1;
  const l = 90 + 50 * Math.sin((k % N) * 0.09) * Math.cos(Math.floor(k / N) * 0.07) + 24 * s;
  photo.set([l * 0.9, l, l * 0.7, 255], k * 4);
}
const rgbOf = (px: Uint8Array): number[] => Array.from(px).filter((_, k) => k % 4 !== 3);

describe('블록 압축(그림을 GPU가 바로 읽는 꼴로)', () => {
  it('BC1: 칸 하나에 반 바이트, 결 있는 그림이 33dB 넘게 남는다', () => {
    const d = encodeBC1(photo, N, N);
    expect(d.length).toBe((N * N) / 2);
    expect(psnr(decodeBC1(d, N, N), rgbOf(photo))).toBeGreaterThan(33);
  });

  it('BC1: 한 색 블록은 565 눈금 안에서 같고 검정(투명) 자리를 쓰지 않는다', () => {
    const flat = new Uint8Array(16 * 4).map((_, k) => [40, 90, 30, 255][k & 3]!);
    const out = decodeBC1(encodeBC1(flat, 4, 4), 4, 4);
    for (let k = 0; k < 16; k++) [40, 90, 30].forEach((v, c) => expect(Math.abs(out[k * 3 + c]! - v)).toBeLessThan(5));
  });

  it('BC4: 부드러운 한 채널은 45dB 넘고, 0과 255가 섞인 블록도 양끝이 정확하다', () => {
    const ramp = new Uint8Array(N * N).map((_, k) => 128 + 100 * Math.sin((k % N) * 0.06) * Math.cos(Math.floor(k / N) * 0.05));
    expect(psnr(decodeBC4(encodeBC4(ramp, N, N), N, N), ramp)).toBeGreaterThan(45);
    const edge = new Uint8Array(16).map((_, k) => (k % 4 < 2 ? 0 : 255));
    expect([...decodeBC4(encodeBC4(edge, 4, 4), 4, 4)]).toEqual([...edge]);
  });

  it('밉맵은 빛의 양으로 평균한다: 검정·하양 반반은 sRGB 188, 제곱근 저장값은 180', () => {
    const half = new Uint8Array(16).map((_, k) => (k % 2 ? 255 : 0));
    expect([...halveGamma(half, 4, 4, 1, 'srgb')].every((v) => Math.abs(v - 188) <= 1)).toBe(true);
    expect([...halveGamma(half, 4, 4, 1, 'sqrt')].every((v) => Math.abs(v - 180) <= 1)).toBe(true);
  });

  it('compressColor·compressLight: 4칸까지 줄인 밉 묶음을 크기대로 돌려준다', () => {
    const c = compressColor(photo, N);
    expect(mipCount(N)).toBe(5);
    expect(c.map((m) => m.length)).toEqual([2048, 512, 128, 32, 8]);
    const gray = new Uint8Array(N * N).fill(200);
    const sky = new Uint8Array((N / 2) ** 2).fill(100);
    const l = compressLight(gray, sky, N);
    expect(l.map((m) => m.length)).toEqual([4096, 1024, 256, 64, 16]);
    expect(decodeBC4(l[0]!, N, N, 16, 0)[5]).toBeCloseTo(200, 0);
    expect(decodeBC4(l[0]!, N, N, 16, 8)[5]).toBeCloseTo(100, 0);
  });

  it('compressSlopes: 평평한 면(128)은 모든 밉에서 평평하고, 크기는 칸당 1바이트다', () => {
    const flat = new Uint8Array(32 * 32).fill(128);
    const mips = compressSlopes(flat, flat, 32);
    expect(mips.map((m) => m.length)).toEqual([1024, 256, 64, 16]);
    for (const m of mips) for (let b = 0; b < m.length; b += 8) expect([m[b], m[b + 1]]).toEqual([128, 128]);
  });

  it('compressCutout: 오려 낸 그림은 칸당 1바이트(BC3)이고, 밉에서 투명한 자리의 색이 번지지 않는다', () => {
    const w = 32;
    const h = 64;
    const px = new Uint8ClampedArray(w * h * 4);
    for (let k = 0; k < w * h; k++) px.set(k % w < 16 ? [40, 160, 30, 255] : [255, 0, 255, 0], k * 4);
    const mips = compressCutout(px, w, h);
    expect(mips.map((m) => m.length)).toEqual([2048, 512, 128, 32]);
    for (const m of mips.slice(0, 3)) {
      // 왼쪽 첫 블록: 알파 양끝 255, 색은 초록 그대로. 오른쪽 첫 블록: 알파 0.
      expect(m[0]).toBe(255);
      const c = m[8]! | (m[9]! << 8);
      expect(((c >> 5) & 63) / 63).toBeCloseTo(160 / 255, 1);
      expect((c >> 11) / 31).toBeCloseTo(40 / 255, 1);
    }
    // 넷째 밉(4 × 8, 한 블록이 반반): 알파는 0과 255, 색은 여전히 초록이다.
    const c = mips[3]![8]! | (mips[3]![9]! << 8);
    expect([mips[3]![0], mips[3]![1]]).toEqual([255, 0]);
    expect(((c >> 5) & 63) / 63).toBeGreaterThan(0.5);
  });
});

describe('빠르게 풀어 쓴 셈은 기준 셈과 바이트까지 같다', () => {
  let seed = 7;
  const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  /** 바위 결 · 매끈한 번짐 · 거의 한 색 · 끝값이 섞인 잡음. */
  const looks: Record<string, (x: number, y: number, c: number) => number> = {
    rock: (x, y, c) => 120 + 60 * Math.sin(x * 0.21 + y * 0.07) * (c === 2 ? 0.6 : 1) + 50 * (rand() - 0.5),
    smooth: (x, y, c) => 40 + x * 0.7 + y * 0.5 + c * 9,
    flat: (x, y, c) => 128 + c + (x === 9 && y === 5 ? 1 : 0),
    noise: () => (rand() < 0.2 ? 0 : rand() < 0.2 ? 255 : rand() * 255),
  };
  const make = (look: string, w: number, h: number): Uint8Array => {
    const px = new Uint8Array(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) px[(y * w + x) * 4 + c] = Math.min(255, Math.max(0, looks[look]!(x, y, c)));
    return px;
  };
  const plane = (px: Uint8Array, c: number): Uint8Array => Uint8Array.from({ length: px.length / 4 }, (_, k) => px[k * 4 + c]!);

  for (const look of Object.keys(looks)) for (const [w, h] of [[64, 64], [128, 32]] as const) it(`${look} ${w} × ${h}`, () => {
    const px = make(look, w, h);
    expect(encodeBC1(px, w, h)).toEqual(reference.encodeBC1(px, w, h));
    expect(encodeBC4(plane(px, 0), w, h)).toEqual(reference.encodeBC4(plane(px, 0), w, h));
    expect(compressColor(px, w, h)).toEqual(reference.compressColor(px, w, h));
    expect(compressSlopes(plane(px, 0), plane(px, 1), w, h)).toEqual(reference.compressSlopes(plane(px, 0), plane(px, 1), w, h));
  });
});
