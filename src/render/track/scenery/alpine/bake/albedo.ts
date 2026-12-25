import { direction, shadowLine, sunlit } from '../../land/bake/light.ts';
import { makeRaster, type Raster } from '../../land/bake/raster.ts';

/**
 * 항공사진에서 햇빛과 그늘을 걷어 내 땅의 색(반사율)만 남긴다.
 * 산에서 코스를 마주 보는 벽은 세 해 모두 그늘이라 「밝은 해 고르기」로는 못 메운다. 대신 같은 땅이 한 해는 볕·다른 해는 그늘인 화소를
 * 짝지어 그늘 → 볕 배율을 재고(fitShade), 그늘 사진을 그 배율로 밝혀 쓴다. 그늘은 하늘빛만 고르게 받아 음영이 가장 덜 찍힌 원본이다.
 */

/** 면이 받는 빛 가운데 해의 몫(볕을 똑바로 받을 때). 채널 순서 R·G·B — 하늘빛은 파랗다. */
export const SUN_SHARE: readonly [number, number, number] = [0.87, 0.84, 0.77];

/** 볕 드는 면이 받는 빛(똑바로 받는 트인 면 = 1). */
export function litLight(ndl: number, sky: number, channel: number): number {
  const s = SUN_SHARE[channel]!;
  return s * Math.max(0, ndl) + (1 - s) * sky;
}

/**
 * 해가 (az, el)에 있었다고 볼 때의 음영·그림자와 사진 밝기(로그)의 상관. photo는 h와 같은 간격이고 h 안에 든다. NaN 칸은 건너뛴다.
 */
export function sunScore(h: Raster, photo: Raster, az: number, el: number): number {
  const { line, away } = shadowLine(h, az, el);
  const d = direction(az, el);
  const oi = Math.round((photo.x0 - h.x0) / h.step);
  const oj = Math.round((photo.z0 - h.z0) / h.step);
  const H = h.data;
  let n = 0;
  let a = 0;
  let b = 0;
  let aa = 0;
  let bb = 0;
  let ab = 0;
  for (let j = Math.max(0, 1 - oj); j < photo.h && j + oj < h.h - 1; j++) {
    for (let i = Math.max(0, 1 - oi); i < photo.w && i + oi < h.w - 1; i++) {
      const p = photo.data[j * photo.w + i]!;
      if (Number.isNaN(p)) continue;
      const k = (j + oj) * h.w + i + oi;
      const dx = (H[k + 1]! - H[k - 1]!) / (2 * h.step);
      const dz = (H[k + h.w]! - H[k - h.w]!) / (2 * h.step);
      const ndl = (-dx * d[0] + d[1] - dz * d[2]) / Math.sqrt(dx * dx + 1 + dz * dz);
      const g = Math.log(0.13 + Math.max(0, ndl) * sunlit(H[k]!, line.data[k]!, away.data[k]!));
      n++;
      a += p;
      b += g;
      aa += p * p;
      bb += g * g;
      ab += p * g;
    }
  }
  return (ab - (a * b) / n) / Math.sqrt(Math.max(1e-12, (aa - (a * a) / n) * (bb - (b * b) / n)));
}

/** 가로·세로 상자 평균을 세 번(가우스에 가깝다). */
export function blur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  let a = src;
  const run = (from: Float32Array, stride: number, count: number, lines: number, lineStride: number): Float32Array => {
    const to = new Float32Array(from.length);
    const width = 2 * radius + 1;
    for (let l = 0; l < lines; l++) {
      const base = l * lineStride;
      const at = (i: number): number => from[base + Math.min(count - 1, Math.max(0, i)) * stride]!;
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += at(i);
      for (let i = 0; i < count; i++) {
        to[base + i * stride] = sum / width;
        sum += at(i + radius + 1) - at(i - radius);
      }
    }
    return to;
  };
  for (let k = 0; k < 3; k++) a = run(run(a, 1, w, h, w), w, h, w, 1);
  return a;
}

/**
 * 그늘 정도(0 볕 ~ 1 그늘). 높이로 계산한 값(geo)은 해 자리·높이의 오차만큼 경계가 어긋난다 →
 * 불확실한 띠(band > 0) 안에서는 둘레의 확실한 볕·그늘 밝기와 견줘 사진으로 가른다.
 */
export function shadeMask(logPhoto: Raster, geo: Raster, band: Raster, o: { reach: number }): Raster {
  const { w, h } = logPhoto;
  const n = w * h;
  const r = Math.max(1, Math.round(o.reach / logPhoto.step / 2));
  const lit = new Float32Array(n);
  const litN = new Float32Array(n);
  const dark = new Float32Array(n);
  const darkN = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const v = logPhoto.data[k]!;
    if (band.data[k]! > 0 || Number.isNaN(v)) continue;
    if (geo.data[k]! < 0.5) {
      lit[k] = v;
      litN[k] = 1;
    } else {
      dark[k] = v;
      darkN[k] = 1;
    }
  }
  const [L, LN, D, DN] = [lit, litN, dark, darkN].map((q) => blur(q, w, h, r)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  const out = makeRaster(w, h, logPhoto.step, logPhoto.x0, logPhoto.z0);
  for (let k = 0; k < n; k++) {
    out.data[k] = geo.data[k]!;
    const v = logPhoto.data[k]!;
    if (!(band.data[k]! > 0) || LN[k]! < 1e-3 || DN[k]! < 1e-3 || Number.isNaN(v)) continue;
    const hi = L[k]! / LN[k]!;
    const lo = D[k]! / DN[k]!;
    if (hi - lo < 0.5) continue;
    const t = Math.min(1, Math.max(0, ((hi + lo) / 2 - v) / (0.5 * (hi - lo)) + 0.5));
    out.data[k] = t * t * (3 - 2 * t);
  }
  return out;
}

/**
 * 그늘 사진에 깔린 공기빛을 해발마다 잰다(골짜기일수록 비행기까지 공기가 두껍다): 해발 칸마다 가장 어두운 3%의 값.
 * 빼지 않으면 그늘 속 숲이 풀밭만큼 밝게 되살아난다. 돌려주는 표는 y0부터 step(m)마다의 값.
 */
export function hazeByHeight(y: ArrayLike<number>, value: ArrayLike<number>, o: { y0: number; step: number; bins: number }): Float64Array {
  const parts: number[][] = Array.from({ length: o.bins }, () => []);
  for (let k = 0; k < y.length; k++) {
    const b = Math.floor((y[k]! - o.y0) / o.step + 0.5);
    if (b >= 0 && b < o.bins) parts[b]!.push(value[k]!);
  }
  const raw = parts.map((p) => (p.length < 200 ? NaN : p.sort((a, b) => a - b)[Math.floor(p.length * 0.03)]! * 0.95));
  const known = raw.map((v, k) => (Number.isNaN(v) ? -1 : k)).filter((k) => k >= 0);
  const full = raw.map((_, k) => raw[known.reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a), known[0]!)]!);
  return Float64Array.from(full, (_, k) => (full[Math.max(0, k - 1)]! + 2 * full[k]! + full[Math.min(o.bins - 1, k + 1)]!) / 4);
}

/** 사진 한 화소(선형 RGB)만 보고 확실한 그늘 1 · 볕 0 · 모름 −1. 그늘은 하늘빛만 받아 어둡고 푸르다. */
export function photoShade(r: number, g: number, b: number): 0 | 1 | -1 {
  const l = luminance(r, g, b);
  const blue = b / Math.max(r, 1e-4);
  if (l < 0.035 && blue > 1.3 && b > g * 1.05) return 1;
  if (l > 0.42 || (l > 0.1 && blue < 1.15)) return 0;
  return -1;
}

/** 꺾은선(x 오름차순). 밖은 끝 기울기를 이어 간다. */
export interface Curve {
  x: number[];
  y: number[];
}

export function evalCurve(c: Curve, x: number): number {
  const n = c.x.length;
  let k = 1;
  while (k < n - 1 && x > c.x[k]!) k++;
  const t = (x - c.x[k - 1]!) / (c.x[k]! - c.x[k - 1]!);
  return c.y[k - 1]! + (c.y[k]! - c.y[k - 1]!) * t;
}

/** 밖은 끝값(색 배율은 이어 가지 않는다). */
function evalInside(c: Curve, x: number): number {
  return c.x.length < 2 ? c.y[0]! : evalCurve(c, Math.min(c.x.at(-1)!, Math.max(c.x[0]!, x)));
}

const KNOTS = [0.02, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.98];
/** 배율 곡선의 기울기 범위(로그–로그). */
const SLOPE: readonly [number, number] = [0.35, 2];

/**
 * x → y 단조 곡선: 두 분포의 같은 순위끼리 잇는다(한쪽 회귀는 x의 잡음만큼 기울기가 눌려 되찾은 바위의 대비가 죽는다).
 * 먼저 대강 맞춘 선에서 크게 벗어난 짝(그사이 눈이 오거나 녹은 곳)은 버린다.
 */
export function fitCurve(x: Float64Array, y: Float64Array): Curve {
  const at = (sorted: Float64Array, q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  let keep = Array.from(x.keys());
  for (const limit of [1.2, 0.8]) {
    const sx = Float64Array.from(keep, (k) => x[k]!).sort();
    const sy = Float64Array.from(keep, (k) => y[k]!).sort();
    const diff = Float64Array.from(keep, (k) => y[k]! - x[k]!).sort();
    const slope = Math.min(SLOPE[1], Math.max(SLOPE[0], (at(sy, 0.75) - at(sy, 0.25)) / Math.max(1e-6, at(sx, 0.75) - at(sx, 0.25))));
    const mid = at(diff, 0.5) + (1 - slope) * at(sx, 0.5);
    const next = keep.filter((k) => Math.abs(y[k]! - mid - slope * x[k]!) < limit);
    if (next.length > keep.length * 0.4) keep = next;
  }
  const sx = Float64Array.from(keep, (k) => x[k]!).sort();
  const sy = Float64Array.from(keep, (k) => y[k]!).sort();
  const out: Curve = { x: [], y: [] };
  for (const q of KNOTS) {
    const px = at(sx, q);
    const last = out.x.length - 1;
    if (last >= 0 && px - out.x[last]! < 0.02) continue;
    let py = at(sy, q);
    if (last >= 0) {
      const d = px - out.x[last]!;
      py = Math.min(out.y[last]! + d * SLOPE[1], Math.max(out.y[last]! + d * SLOPE[0], py));
    }
    out.x.push(px);
    out.y.push(py);
  }
  return out;
}

export const luminance = (r: number, g: number, b: number): number => 0.25 * r + 0.65 * g + 0.1 * b;

/**
 * 그늘 → 반사율: 밝기는 곡선 하나(로그), 색은 채널 비율의 배율(gain, 로그 — 사진마다 어둠의 색이 달라 밝기에 따라 잰다).
 * 채널마다 곡선을 따로 맞추면 어둠 속 잡음이 보라·주황 얼룩이 된다.
 */
export interface ShadeFit {
  curve: Curve;
  gain: [Curve, Curve, Curve];
}

/** 그 화소의 색을 얼마나 따를지: 어두울수록 잡음이라 그 밝기의 대표색(gain)만 쓴다. x = 로그 밝기. */
function chromaOf(x: number): number {
  const t = Math.min(1, Math.max(0, (x - Math.log(0.004)) / Math.log(8)));
  return 0.8 * t * t * (3 - 2 * t);
}
const TINT_BINS = 7;

/** dark: 그늘 사진(선형 RGB가 이어진 배열), albedo: 같은 땅의 반사율 × 하늘빛(같은 꼴). */
export function fitShade(dark: ArrayLike<number>, albedo: ArrayLike<number>): ShadeFit {
  const n = dark.length / 3;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const tint = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  for (let k = 0; k < n; k++) {
    const l = Math.max(1e-4, luminance(dark[k * 3]!, dark[k * 3 + 1]!, dark[k * 3 + 2]!));
    const m = Math.max(1e-4, luminance(albedo[k * 3]!, albedo[k * 3 + 1]!, albedo[k * 3 + 2]!));
    x[k] = Math.log(l);
    y[k] = Math.log(m);
    for (let c = 0; c < 3; c++) tint[c]![k] = Math.log(Math.max(1e-4, albedo[k * 3 + c]!) / m) - chromaOf(x[k]!) * Math.log(Math.max(1e-4, dark[k * 3 + c]!) / l);
  }
  const order = Array.from(x.keys()).sort((p, q) => x[p]! - x[q]!);
  const byLight = (v: Float64Array): Curve => {
    const c: Curve = { x: [], y: [] };
    for (let b = 0; b < TINT_BINS; b++) {
      const part = order.slice(Math.floor((b * n) / TINT_BINS), Math.floor(((b + 1) * n) / TINT_BINS));
      const at = x[part[part.length >> 1]!]!;
      if (c.x.length > 0 && at - c.x.at(-1)! < 0.05) continue;
      c.x.push(at);
      c.y.push(part.map((k) => v[k]!).sort((p, q) => p - q)[part.length >> 1]!);
    }
    return c;
  };
  return { curve: fitCurve(x, y), gain: [byLight(tint[0]!), byLight(tint[1]!), byLight(tint[2]!)] };
}

/** 그늘에서 되찾은 값은 볕보다 덜 믿는다(어두워 잡음이 크다). */
const SHADE_TRUST = 0.35;

/**
 * 한 해의 사진 한 화소(선형 RGB) → 반사율(out)과 믿음(돌려주는 값).
 * shade: 그늘 정도, light: 볕일 때 채널마다 받는 빛(litLight), sky: 그늘일 때 받는 하늘빛의 비율.
 */
export function unlight(rgb: ArrayLike<number>, shade: number, light: ArrayLike<number>, sky: number, fit: ShadeFit, out: number[]): number {
  const l = Math.max(1e-4, luminance(rgb[0]!, rgb[1]!, rgb[2]!));
  const x = Math.log(l);
  const chroma = chromaOf(x);
  const lift = shade > 0 ? evalCurve(fit.curve, x) - Math.log(sky) : 0;
  for (let c = 0; c < 3; c++) {
    const p = Math.max(1e-4, rgb[c]!);
    if (shade <= 0) {
      out[c] = p / light[c]!;
      continue;
    }
    const dark = Math.exp(lift + evalInside(fit.gain[c]!, x) + chroma * Math.log(p / l));
    out[c] = p / ((1 - shade) * light[c]! + shade * (p / dark));
  }
  const sure = Math.abs(2 * shade - 1) ** 3;
  const g = Math.min(1, Math.max(0, (light[1]! - 0.12) / 0.4));
  if (shade > 0.5) return 0.002 + sure * SHADE_TRUST;
  // 볕이라는데 숯보다 검은 땅은 없다 → 놓친 그늘(좁은 골·구덩이)이다.
  const real = Math.min(1, Math.max(0, (luminance(out[0]!, out[1]!, out[2]!) - 0.03) / 0.05));
  return 0.002 + sure * (0.02 + g) * real;
}

const SPREAD = 0.45;

/** 해마다의 무게: 믿음 가중 가운데 값에서 멀리 벗어난 해(그해만 눈이 덮였거나 틈 그늘에 든 화소)를 덜어 낸다. 합이 1. */
export function mergeWeights(values: readonly number[], trust: readonly number[], out: number[] = []): number[] {
  const n = values.length;
  let total = 0;
  for (let k = 0; k < n; k++) total += trust[k]!;
  let ref = values[0]!;
  let below = -1;
  // 가운데 값: 자기보다 작은 것들의 믿음 합이 절반에 못 미치는 값 가운데 가장 큰 것.
  for (let k = 0; k < n; k++) {
    let b = 0;
    for (let q = 0; q < n; q++) if (values[q]! < values[k]! || (values[q] === values[k] && q < k)) b += trust[q]!;
    if (b < total / 2 && b > below) {
      below = b;
      ref = values[k]!;
    }
  }
  let sum = 0;
  for (let k = 0; k < n; k++) {
    const d = Math.log(Math.max(1e-4, values[k]!) / Math.max(1e-4, ref)) / SPREAD;
    out[k] = trust[k]! * Math.exp(-d * d);
    sum += out[k]!;
  }
  for (let k = 0; k < n; k++) out[k] = out[k]! / sum;
  return out;
}

export function mergeYears(values: readonly number[], trust: readonly number[]): number {
  return mergeWeights(values, trust).reduce((s, w, k) => s + w * values[k]!, 0);
}

/** 밝은 끝: KNEE부터 눌러 SNOW(새 눈의 반사율)를 넘지 않는다. */
const KNEE = 0.45;
const SNOW = 0.9;

/**
 * 되찾은 색 다듬기(제자리): 바위·눈에 남은 푸른 기운(하늘빛)을 걷고, 밝을수록(눈·얼음) 색을 빼 하얗게 한다.
 * 얼음은 아주 옅은 푸른빛만 남긴다.
 */
export function cleanTint(c: number[]): void {
  const l = luminance(c[0]!, c[1]!, c[2]!);
  const bluish = Math.max(0, c[2]! - Math.max(c[0]!, c[1]! * 0.94)) / Math.max(l, 1e-3);
  const white = Math.min(1, Math.max(0, (l - 0.42) / 0.3));
  const k = 1 - Math.max(Math.min(1, bluish * 6) * 0.8, white * 0.85);
  // 눈·얼음의 밝은 끝을 눌러 결을 남긴다(1에서 잘리면 빙하가 흰 종이가 된다).
  const soft = l > KNEE ? (KNEE + (SNOW - KNEE) * (1 - Math.exp(-(l - KNEE) / (SNOW - KNEE)))) / l : 1;
  for (let i = 0; i < 3; i++) c[i] = (l + (c[i]! - l) * k) * soft;
}

const ramp = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * 바위를 실제 석회암의 밝기와 색으로(제자리). 항공사진은 바위가 눈의 0.6배쯤으로 밝고 누렇게 남는데, 땅에서 찍은 맑은 날 사진은
 * 0.3배쯤인 무채색 회색이다(하늘빛·안개가 얹힐 몫을 빼고 0.2배로 둔다). 눈(밝고 무채색)과 풀(초록)은 그대로 둔다.
 */
export function gradeRock(c: number[]): void {
  const l = Math.max(1e-4, luminance(c[0]!, c[1]!, c[2]!));
  const green = ramp(0.08, 0.24, (c[1]! - Math.max(c[0]!, c[2]! * 1.15)) / Math.max(c[1]!, 1e-4));
  const w = (1 - green) * (1 - ramp(0.46, 0.72, l));
  if (w <= 0) return;
  const to = 0.145 * (l / 0.3) ** 1.3;
  for (let i = 0; i < 3; i++) {
    const grey = 1 + (c[i]! / l - 1) * 0.35;
    c[i] = c[i]! + (to * grey - c[i]!) * w;
  }
}

/** 가파른 비탈의 풀은 성기고 마르다: 사이로 흙과 바위가 비쳐 어둡고 누르스름하다(제자리). up = 면 노멀의 위쪽 성분. */
export function gradeAlp(c: number[], up: number): void {
  const green = ramp(0.03, 0.2, (c[1]! - Math.max(c[0]!, c[2]! * 1.15)) / Math.max(c[1]!, 1e-4));
  const w = green * (1 - ramp(0.68, 0.9, up));
  if (w <= 0) return;
  const l = luminance(c[0]!, c[1]!, c[2]!) * 0.62;
  const olive = [l * 1.0, l * 1.05, l * 0.58];
  for (let i = 0; i < 3; i++) c[i] = c[i]! + (c[i]! * 0.25 + olive[i]! * 0.75 - c[i]!) * w;
}

/** 침엽수 숲의 반사율(위에서 본 우듬지, 선형). */
const FOREST: readonly [number, number, number] = [0.05, 0.075, 0.03];

/** 나무가 선 곳(canopy = 나무 높이 m)의 색을 숲으로(제자리). 사진의 밝고 어두운 결은 반쯤 남긴다. */
export function paintForest(c: number[], canopy: number): void {
  const t = Math.min(1, Math.max(0, (canopy - 2) / 5)) * 0.9;
  if (t <= 0) return;
  const k = Math.min(1.7, Math.max(0.55, Math.sqrt(luminance(c[0]!, c[1]!, c[2]!) / 0.1)));
  for (let i = 0; i < 3; i++) c[i] = c[i]! + (FOREST[i]! * k - c[i]!) * t;
}
