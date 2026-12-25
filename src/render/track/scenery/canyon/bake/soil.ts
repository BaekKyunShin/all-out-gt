import { fillHoles } from '../../land/bake/fill.ts';
import { blur as wide } from '../../land/bake/blur.ts';
import { blur as gauss } from './restore.ts';

/** σ = s칸의 번짐. 넓으면 상자 평균 세 번으로 셈한다(폭과 상관없이 빠르다). */
const blur = (src: ArrayLike<number>, w: number, h: number, s: number): Float32Array => (s < 4 ? gauss(src, w, h, s) : wide(Float32Array.from(src), w, h, Math.round(s)));

/** 항공사진 → 흙의 색: 촬영 때의 햇빛과 그늘을 걷고, 덤불과 옛 도로를 지워 메우고, 바랜 색을 붉은 흙으로 맞춘다. 색은 모두 선형 RGB. */
const LUM = [0.2126, 0.7152, 0.0722] as const;

/** 그늘 ÷ 볕(채널마다): 그늘의 경계에서 reach칸 안쪽과 바깥쪽의 흙을 견준다 — 같은 흙이 이어지는 자리라 땅의 색이 달라 생기는 오차가 작다. */
export function shadeRatio(rgb: Float32Array, shade: ArrayLike<number>, w: number, h: number, reach: number): [number, number, number] {
  const near = blur(shade, w, h, reach);
  const sums = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  const lit = new Float32Array(w * h);
  const dark = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) {
    if (near[k]! < 0.03 || near[k]! > 0.97) continue;
    if (shade[k]! < 0.002) lit[k] = 1;
    else if (shade[k]! > 0.998) dark[k] = 1;
  }
  const L = blur(lit, w, h, reach);
  const D = blur(dark, w, h, reach);
  const pairs: number[][] = [[], [], []];
  for (let c = 0; c < 3; c++) {
    const a = Float32Array.from(sums[c]!, (_, k) => rgb[k * 3 + c]! * lit[k]!);
    const b = Float32Array.from(sums[c]!, (_, k) => rgb[k * 3 + c]! * dark[k]!);
    const A = blur(a, w, h, reach);
    const B = blur(b, w, h, reach);
    for (let k = 0; k < w * h; k += 7) if (L[k]! > 0.12 && D[k]! > 0.12) pairs[c]!.push(B[k]! / D[k]! / (A[k]! / L[k]!));
  }
  return pairs.map((p) => p.sort((a, b) => a - b)[p.length >> 1] ?? 1) as [number, number, number];
}

/** 빛으로 나눠 땅의 색만 남긴다. facing = 볕을 받는 정도(평지 1). */
export function unlight(rgb: Float32Array, shade: ArrayLike<number>, facing: ArrayLike<number>, ratio: readonly [number, number, number]): Float32Array {
  const out = new Float32Array(rgb.length);
  for (let k = 0; k < rgb.length / 3; k++) for (let c = 0; c < 3; c++) {
    const r = ratio[c]!;
    out[k * 3 + c] = rgb[k * 3 + c]! / Math.max(r * 0.8, (1 - r) * Math.max(0.4, facing[k]!) * (1 - shade[k]!) + r);
  }
  return out;
}

/**
 * 그늘 속에 남은 어둠과 푸른 기를 고른다: 골짜기 안쪽은 하늘이 덜 보여 배율 하나로는 다 걷히지 않는다.
 * reach칸 둘레의 그늘 평균을, 그 바깥 볕의 평균에 much(0~1)만큼 맞춘다. skip = 셈에서 뺄 칸.
 */
export function level(rgb: Float32Array, shade: ArrayLike<number>, skip: Uint8Array, w: number, h: number, reach: number, much: number): Float32Array {
  const n = w * h;
  const dark = Float32Array.from({ length: n }, (_, k) => (skip[k] || shade[k]! < 0.98 ? 0 : 1));
  const lit = Float32Array.from({ length: n }, (_, k) => (skip[k] || shade[k]! > 0.02 ? 0 : 1));
  const D = blur(dark, w, h, reach);
  const L = blur(lit, w, h, reach * 2.5);
  const out = Float32Array.from(rgb);
  for (let c = 0; c < 3; c++) {
    const a = blur(Float32Array.from(dark, (v, k) => v * rgb[k * 3 + c]!), w, h, reach);
    const b = blur(Float32Array.from(lit, (v, k) => v * rgb[k * 3 + c]!), w, h, reach * 2.5);
    for (let k = 0; k < n; k++) {
      if (shade[k]! <= 0.02 || D[k]! < 1e-3 || L[k]! < 1e-4) continue;
      const gain = Math.min(4, Math.max(0.4, b[k]! / L[k]! / Math.max(1e-4, a[k]! / D[k]!)));
      out[k * 3 + c]! *= gain ** (much * shade[k]!);
    }
  }
  return out;
}

/** 그늘 속 한 칸의 밝기가 둘레 평균에서 벗어나도 되는 폭(배). */
const CALM = [0.55, 1.6] as const;

/** 어두운 그늘을 밝히면 사진의 잡음이 푸르고 붉은 얼룩으로 커진다 → 색은 reach칸 둘레의 것을 쓰고 밝기의 결만 남긴다. */
export function quiet(rgb: Float32Array, shade: ArrayLike<number>, w: number, h: number, reach: number): Float32Array {
  const n = w * h;
  const s = Float32Array.from({ length: n }, (_, k) => shade[k]!);
  const S = blur(s, w, h, reach);
  const mean = [0, 1, 2].map((c) => blur(Float32Array.from(s, (v, k) => v * rgb[k * 3 + c]!), w, h, reach));
  const out = Float32Array.from(rgb);
  for (let k = 0; k < n; k++) {
    if (s[k]! <= 0 || S[k]! < 1e-4) continue;
    const m = LUM[0] * mean[0]![k]! + LUM[1] * mean[1]![k]! + LUM[2] * mean[2]![k]!;
    const l = ((LUM[0] * rgb[k * 3]! + LUM[1] * rgb[k * 3 + 1]! + LUM[2] * rgb[k * 3 + 2]!) * S[k]!) / Math.max(1e-6, m);
    const g = Math.min(CALM[1], Math.max(CALM[0], l)) / S[k]!;
    for (let c = 0; c < 3; c++) out[k * 3 + c]! += (mean[c]![k]! * g - rgb[k * 3 + c]!) * s[k]!;
  }
  return out;
}

/** reach칸 둘레 평균의 most배를 넘는 밝기를 눌러 담고 색도 둘레의 것으로 바꾼다: 그늘 사이로 든 볕 자국과 해를 비껴 선 비탈은 빛 셈이 어긋나 주황으로 튄다. */
export function tame(rgb: Float32Array, w: number, h: number, reach: number, most: number): Float32Array {
  const l = Float32Array.from({ length: w * h }, (_, k) => LUM[0] * rgb[k * 3]! + LUM[1] * rgb[k * 3 + 1]! + LUM[2] * rgb[k * 3 + 2]!);
  // 튀는 자리가 둘레 평균을 끌어올리거나 물들이지 않게, 덜 튀는 칸만으로 잰다.
  const first = blur(l, w, h, reach);
  const calm = l.map((v, k) => 1 / (1 + (v / (first[k]! * 1.2)) ** 6));
  const sum = blur(calm, w, h, reach);
  const mean = [0, 1, 2].map((c) => blur(calm.map((v, k) => v * rgb[k * 3 + c]!), w, h, reach));
  const out = Float32Array.from(rgb);
  for (let k = 0; k < l.length; k++) {
    const m = (LUM[0] * mean[0]![k]! + LUM[1] * mean[1]![k]! + LUM[2] * mean[2]![k]!) / sum[k]!;
    const over = l[k]! / (m * most);
    if (over <= 0.85) continue;
    const t = Math.min(1, (over - 0.85) / 0.45);
    const to = over > 1 ? over ** -0.75 : 1;
    for (let c = 0; c < 3; c++) out[k * 3 + c] = (rgb[k * 3 + c]! * (1 - t) + (mean[c]![k]! / sum[k]! / m) * l[k]! * t) * to;
  }
  return out;
}

/** 옮겨 올 잔결의 자리(칸, reach의 배수). */
const FROM = [[3, 1], [-3, -1], [1, 3], [-1, -3], [5, -2], [-5, 2], [2, -5], [-2, 5], [8, 3], [-8, -3]] as const;

/** hole을 메운다: 넓은 색은 둘레에서 번져 오고, 잔결은 가까운 성한 땅에서 옮겨 온다(번진 색만으로는 뭉개진 띠가 된다). */
export function patchHoles(rgb: Float32Array, hole: Uint8Array, w: number, h: number, reach: number): Float32Array {
  const keep = Float32Array.from(hole, (v) => (v ? 0 : 1));
  const base = fillHoles(rgb, keep, w, h);
  const out = Float32Array.from(base);
  const l = Float32Array.from(hole, (_, k) => LUM[0] * base[k * 3]! + LUM[1] * base[k * 3 + 1]! + LUM[2] * base[k * 3 + 2]!);
  const mean = blur(l, w, h, reach / 2);
  for (let k = 0; k < hole.length; k++) {
    if (!hole[k]) continue;
    const i = k % w;
    const j = (k - i) / w;
    for (const [a, b] of FROM) {
      const x = i + Math.round(a * reach);
      const y = j + Math.round(b * reach);
      if (x < 0 || y < 0 || x >= w || y >= h || hole[y * w + x]) continue;
      const q = y * w + x;
      const f = Math.min(1.8, Math.max(0.5, l[q]! / mean[q]!));
      for (let c = 0; c < 3; c++) out[k * 3 + c] = base[k * 3 + c]! * f;
      break;
    }
  }
  return out;
}

/** 가운데 색을 target으로 옮기고, 밝기의 차이는 light배 · 색의 차이는 color배로 벌린다. */
export function tone(rgb: Float32Array, target: readonly [number, number, number], { light, color }: { light: number; color: number }): Float32Array {
  const n = rgb.length / 3;
  const step = Math.max(1, Math.floor(n / 20_000));
  const mid = [0, 1, 2].map((c) => {
    const v: number[] = [];
    for (let k = 0; k < n; k += step) v.push(rgb[k * 3 + c]!);
    return v.sort((a, b) => a - b)[v.length >> 1]!;
  });
  const out = new Float32Array(rgb.length);
  const q = [0, 0, 0];
  for (let k = 0; k < n; k++) {
    let l = 0;
    for (let c = 0; c < 3; c++) l += LUM[c]! * (q[c] = Math.log(Math.max(0.01, rgb[k * 3 + c]!) / mid[c]!));
    for (let c = 0; c < 3; c++) out[k * 3 + c] = Math.min(1, target[c]! * Math.exp(l * light + (q[c]! - l) * color));
  }
  return out;
}
