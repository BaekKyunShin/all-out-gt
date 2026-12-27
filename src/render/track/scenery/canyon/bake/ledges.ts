import { halve, sample, slopeAt, type Raster } from '../../land/bake/raster.ts';
import { bedAt, bedded, foldOf, hash2, noise2 } from './strata.ts';

/**
 * 벽의 잔 턱과 틈: 높이 격자로는 담지 못하는 처마 · 패인 층 · 세로로 갈라진 틈을 메시의 꼭짓점을 벽 앞뒤로 밀어 만든다.
 * 단단한 층은 튀어나오고 무른 층은 들어가며, 같은 층도 덩어리마다 드나드는 정도가 다르다.
 */
const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** u = 벽을 따라 잰 자리(m), rel = 층 경계에서 잰 높이(m) → −1(패임) ~ 1(튀어나옴). 층은 벽을 따라 길게 이어진다 — 덩어리마다 따로 놀면 구겨진 천이 된다. */
export function ledge(u: number, rel: number): number {
  const { k, t, thick } = bedAt(rel);
  const hard = hash2(k, 3, 17) * 1.6 - 0.8;
  const sway = noise2(u / 21, k * 5.3, 12);
  // 한 층은 폭 5~16m 덩어리로 갈라져 있고, 덩어리마다 조금씩 드나든다.
  const width = 5 + 11 * hash2(k, 5, 23);
  const v = u / width + hash2(k, 9, 41) * 50;
  const block = Math.floor(v);
  const f = v - block;
  const own = (hash2(block, k, 29) * 1.2 - 0.6) * smooth(0, 0.8 / width, Math.min(f, 1 - f));
  // 층의 위아래 경계는 패여 있다(무른 틈).
  const notch = 1 - smooth(0, Math.min(0.4, 0.35 / thick), Math.min(t, 1 - t));
  return Math.min(1, Math.max(-1, 0.75 * hard + 0.4 * sway + 0.35 * own - 0.35 * notch));
}

/** 얇은 층이 드러나는 두께(경계 아래 m). */
export const BAND = { top: 1.5, bottom: -17 } as const;

/** 얇은 층의 띠 안인 정도 0~1. */
export const inBand = (rel: number): number => smooth(BAND.bottom - 3, BAND.bottom, rel) * (1 - smooth(0, BAND.top + 1.5, rel));

/** 띠 아래로도 같은 얇은 층이 이어져, 비탈에서 흙을 뚫고 군데군데 드러난다(경계 아래 m). */
const LOWER = -45;

/** 비탈에 얇은 층이 드러난 정도 0~1. */
export function bareAt(x: number, z: number, rel: number): number {
  const zone = smooth(LOWER - 6, LOWER, rel) * (1 - smooth(0, 3, rel));
  if (zone === 0) return 0;
  return Math.max(inBand(rel), zone * smooth(-0.45, 0.05, noise2(x / 38, z / 38, 93) + 0.45 * noise2(x / 14, z / 14, 94)));
}

/** 바위로 치는 면 방향(위쪽 성분): 이보다 누운 면은 흙이다. 드러난 비탈은 조금 더 누운 면까지 바위다. */
export const steepAt = (x: number, z: number, rel: number): number => 0.68 + 0.1 * bareAt(x, z, rel);

/** 턱 앞면의 기울기. 비탈이 완만할수록 디딤이 넓어진다. */
const FRONT = 1.9;

/** 드러난 비탈을 층마다 턱지게 깎는다(높이 격자를 고쳐 쓴다): 단단한 층은 바위 턱으로 서고 무른 층은 비탈로 남는다. contact = 층의 경계 높이, away = 길 벽까지의 거리(m) — 길 곁은 두고 멀어지며 턱진다. */
export function terrace(h: Raster, contact: Raster, away: Raster): void {
  const calm = halve(halve(halve(h)));
  for (let j = 0; j < h.h; j++) for (let i = 0; i < h.w; i++) {
    const k = j * h.w + i;
    const far = smooth(2, 7, away.data[k]!);
    if (far === 0) continue;
    const x = h.x0 + i * h.step;
    const z = h.z0 + j * h.step;
    const rel = h.data[k]! - sample(contact, x, z);
    const bare = bareAt(x, z, rel);
    if (bare === 0) continue;
    const [a, b] = slopeAt(calm, x, z, 4);
    const slope = Math.hypot(a, b);
    const y = rel + foldOf(x, z);
    const hard = 0.15 + 0.85 * smooth(0.3, 0.55, hash2(bedAt(y).k, 3, 17));
    const w = far * bare * hard * smooth(0.15, 0.27, slope) * (1 - smooth(1.4, 2, slope));
    if (w < 0.01) continue;
    h.data[k]! += w * (bedded(y, Math.min(0.86, Math.max(0.4, 1 - slope / FRONT))) - y);
  }
}

/** up = 면 방향의 위쪽 성분, cut = 길을 내며 깎은 벽인 정도 0~1, seam = 층리면의 틈인 정도 0~1(strata.ts), bare = 비탈에 드러난 정도 0~1. 돌려주는 것 = 벽 바깥쪽으로 미는 거리(m). */
export function wallSetback(up: number, u: number, rel: number, cut: number, seam = 0, bare = 0): number {
  const wall = 1 - smooth(0.55 + 0.15 * bare, 0.85 + 0.08 * bare, up);
  if (wall === 0) return 0;
  const size = 0.1 + 0.72 * Math.max(inBand(rel), 0.8 * cut, 0.7 * bare);
  return wall * (size * ledge(u, rel) - 0.55 * seam);
}
