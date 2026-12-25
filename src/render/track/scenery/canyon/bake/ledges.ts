import { bedAt, hash2, noise2 } from './strata.ts';

/**
 * 벽의 잔 턱과 틈: 높이 격자로는 담지 못하는 처마 · 패인 층 · 세로로 갈라진 틈을 메시의 꼭짓점을 벽 앞뒤로 밀어 만든다.
 * 단단한 층은 튀어나오고 무른 층은 들어가며, 같은 층도 덩어리마다 드나드는 정도가 다르다.
 */
const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** u = 벽을 따라 잰 자리(m), rel = 층 경계에서 잰 높이(m) → −1(패임) ~ 1(튀어나옴). */
export function ledge(u: number, rel: number): number {
  const { k, t, thick } = bedAt(rel);
  // 층마다 단단함이 다르고, 한 층은 폭 2~7m 덩어리로 갈라져 있다.
  const hard = hash2(k, 3, 17) * 1.7 - 0.85;
  const width = 2 + 5 * hash2(k, 5, 23);
  const v = u / width + hash2(k, 9, 41) * 50 + 0.35 * noise2(u / 5, k * 3.7, 12);
  const block = Math.floor(v);
  const f = v - block;
  const own = hash2(block, k, 29) * 1.2 - 0.6;
  const joint = 1 - smooth(0, 0.35 / width, Math.min(f, 1 - f));
  // 층의 위아래 경계는 패여 있다(무른 틈).
  const notch = 1 - smooth(0, Math.min(0.45, 0.35 / thick), Math.min(t, 1 - t));
  return Math.min(1, Math.max(-1, 0.6 * hard + 0.7 * own - 0.4 * joint - 0.45 * notch));
}

/** 얇은 층이 드러나는 두께(경계 아래 m). */
export const BAND = { top: 1.5, bottom: -17 } as const;

/** 얇은 층의 띠 안인 정도 0~1. */
export const inBand = (rel: number): number => smooth(BAND.bottom - 3, BAND.bottom, rel) * (1 - smooth(0, BAND.top + 1.5, rel));

/** up = 면 방향의 위쪽 성분, cut = 길을 내며 깎은 벽인 정도 0~1. 돌려주는 것 = 벽 바깥쪽으로 미는 거리(m). */
export function wallSetback(up: number, u: number, rel: number, cut: number): number {
  const wall = 1 - smooth(0.55, 0.85, up);
  if (wall === 0) return 0;
  const size = 0.14 + 0.62 * Math.max(inBand(rel), 0.75 * cut);
  return wall * size * ledge(u, rel);
}
