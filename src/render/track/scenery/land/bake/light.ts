import { makeRaster, sample, type Raster } from './raster.ts';

const RAD = Math.PI / 180;

/** 방위(게임 규칙: 0 = +z 남, 90 = +x 동)·고도(도) → 해 쪽 단위 벡터(src/data/conditions.ts sunDirection과 같다). */
export function direction(azimuthDeg: number, elevationDeg: number): [number, number, number] {
  const a = azimuthDeg * RAD;
  const e = elevationDeg * RAD;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
}

export interface ShadowLine {
  /** 이 높이 아래는 그늘(m). 그 땅 높이보다 높으면 그늘 속이다. */
  line: Raster;
  /** 그 그늘을 드리우는 능선까지의 수평 거리(m). */
  away: Raster;
}

/** 해가 한 자리일 때 자리마다 그늘이 닿는 높이. 해 쪽 이웃에서 한 줄씩 넘겨받으므로 칸 수만큼만 계산한다. */
export function shadowLine(h: Raster, azimuthDeg: number, elevationDeg: number): ShadowLine {
  const [dx, , dz] = direction(azimuthDeg, 0);
  const { w, h: rows } = h;
  const H = h.data;
  const out = makeRaster(w, rows, h.step, h.x0, h.z0);
  const S = out.data;
  S.fill(-Infinity);
  const away = makeRaster(w, rows, h.step, h.x0, h.z0);
  const A = away.data;
  const alongX = Math.abs(dx) >= Math.abs(dz);
  const major = alongX ? dx : dz;
  const minor = alongX ? dz : dx;
  const lines = alongX ? w : rows;
  const count = alongX ? rows : w;
  const toward = major > 0 ? 1 : -1;
  const shift = minor / Math.abs(major);
  const run = h.step / Math.abs(major);
  const drop = run * Math.tan(elevationDeg * RAD);
  const index = (line: number, k: number): number => (alongX ? k * w + line : line * w + k);
  const whole = Math.floor(shift);
  const f = shift - whole;
  for (let n = 1; n < lines; n++) {
    const line = toward > 0 ? lines - 1 - n : n;
    const from = line + toward;
    for (let k = 0; k < count; k++) {
      const a = Math.min(count - 1, Math.max(0, k + whole));
      const b = Math.min(count - 1, Math.max(0, k + whole + 1));
      const ia = index(from, a);
      const ib = index(from, b);
      const ya = Math.max(H[ia]!, S[ia]!);
      const yb = Math.max(H[ib]!, S[ib]!);
      const i = index(line, k);
      S[i] = ya * (1 - f) + yb * f - drop;
      A[i] = (H[ia]! >= S[ia]! ? 0 : A[ia]!) * (1 - f) + (H[ib]! >= S[ib]! ? 0 : A[ib]!) * f + run;
    }
  }
  return { line: out, away };
}

/** 해의 겉보기 반지름(라디안)보다 조금 넉넉히 — 자료의 거친 정도까지 감춘다. */
const SUN_RADIUS = 0.0075;

/**
 * 땅 높이 y가 그늘 높이 line보다 얼마나 위인지 → 해가 닿는 정도 0~1. away: 그늘을 드리운 능선까지의 거리(m) —
 * 멀수록 경계가 넓게 번진다. 모르면 0(경계 ±0.7m).
 */
export function sunlit(y: number, line: number, away: number): number {
  const half = Math.max(0.7, away * SUN_RADIUS);
  const t = Math.min(1, Math.max(0, (y - line) / (2 * half) + 0.5));
  return t * t * (3 - 2 * t);
}

export interface SkyOptions {
  /** 둘레를 몇 방향으로 볼지. */
  dirs: number;
  /** 어디까지 볼지(m). */
  reach: number;
  /** 처음 걸음(m, 기본 = 격자 간격, 함수면 1). */
  first?: number;
}

/** 하늘이 보이는 정도(면 방향의 코사인으로 가중, 트인 평지 = 1). 방향마다 지평선 앙각을 찾아 그 위 하늘을 식으로 적분한다. */
export function skyShare(h: Raster | ((x: number, z: number) => number), x: number, z: number, n: readonly [number, number, number], o: SkyOptions): number {
  const height = typeof h === 'function' ? h : (a: number, b: number): number => sample(h, a, b);
  const y = height(x, z);
  const first = o.first ?? (typeof h === 'function' ? 1 : h.step);
  let sum = 0;
  for (let k = 0; k < o.dirs; k++) {
    const a = ((k + 0.5) / o.dirs) * 2 * Math.PI;
    const sx = Math.sin(a);
    const sz = Math.cos(a);
    let t = 0;
    for (let d = first; d <= o.reach; d *= 1.35) t = Math.max(t, (height(x + sx * d, z + sz * d) - y) / d);
    const side = n[0] * sx + n[2] * sz;
    // 면 뒤쪽 하늘은 세지 않는다: n·ω ≥ 0인 앙각부터.
    const lo = Math.max(Math.atan(t), side < 0 ? Math.atan2(-side, n[1]) : 0);
    const s = Math.sin(lo);
    sum += n[1] * (1 - s * s) + side * (Math.PI / 2 - lo - s * Math.cos(lo));
  }
  return Math.max(0, sum / o.dirs);
}

/** 눈이 얹히는 정도(0~1): 평평할수록 덮이고 바위 턱마다 끊긴다. ny = 면 방향의 위쪽 성분, sky = 하늘이 보이는 정도(처마 밑에는 안 쌓인다). */
export function snowCover(ny: number, sky: number): number {
  const t = Math.min(1, Math.max(0, (ny - 0.48) / 0.26));
  return t * t * (3 - 2 * t) * Math.min(1, sky * 1.6);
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
