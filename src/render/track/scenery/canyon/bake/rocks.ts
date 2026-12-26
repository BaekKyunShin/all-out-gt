import type { Spot, SpotBox } from '../spotFile.ts';
import { hash2, noise2 } from './strata.ts';

/** 바위의 모양(차례 = scripts/assets/canyon/rocks.mjs의 SHAPES): 무너진 돌무더기 · 네모난 덩이 · 둥그스름한 큰 바위 · 납작한 판. */
export const ROCKS = ['rubble', 'block', 'boulder', 'slab'] as const;

export interface RockSite {
  /** 길 벽 바깥면까지의 거리(m, 벽 안은 0). */
  away(x: number, z: number): number;
  /** 땅의 기울기(1 = 45°). */
  slope(x: number, z: number): number;
  /** 가장 가까운 절벽의 발치까지 거리(m)와 그 절벽의 높이(m). */
  cliff(x: number, z: number): { away: number; tall: number };
  /** 비탈에 바위 턱이 드러난 정도(0~1): 턱에서 떨어져 나온 납작한 돌이 널려 있다. */
  ledge(x: number, z: number): number;
  /** 식생이 덮은 정도(0~1): 흙이 앉은 들에는 돌이 드물다. */
  cover(x: number, z: number): number;
}

/** 벽 바깥면에서 바위까지 비워 두는 폭(m). */
export const ROCK_CLEAR = 1.6;
const CELL = 1.9;
/** 굴러 내려가 멈추는 거리(m). */
const RUNOUT = 48;
/** 길에서 이보다 먼 들의 잔돌은 보이지 않는다(m). */
const FIELD = 130;

const clamp = (v: number): number => Math.min(1, Math.max(0, v));

/** 절벽 밑의 무너진 돌(몇 군데에 몰린다) · 턱 아래의 납작한 돌 · 들에 드문드문한 돌. h = 가장 긴 변(m). */
export function scatterRocks(site: RockSite, box: SpotBox): Spot[] {
  const out: Spot[] = [];
  const n = Math.floor((box.x1 - box.x0) / CELL);
  const m = Math.floor((box.z1 - box.z0) / CELL);
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const x = box.x0 + (i + 0.05 + 0.9 * hash2(i, j, 201)) * CELL;
    const z = box.z0 + (j + 0.05 + 0.9 * hash2(i, j, 202)) * CELL;
    const d = site.away(x, z);
    if (d <= ROCK_CLEAR) continue;
    const slope = site.slope(x, z);
    if (slope > 0.95) continue;
    const c = site.cliff(x, z);
    // 무너진 돌은 고르게 깔리지 않고 벽이 떨어져 나온 자리 밑에 쌓인다.
    const pile = clamp(0.35 + 0.9 * noise2(x / 26, z / 26, 203) + 0.5 * noise2(x / 9, z / 9, 204));
    const fall = clamp(1 - c.away / RUNOUT) ** 1.5 * clamp((c.tall - 4) / 14) * pile;
    const shelf = site.ledge(x, z) * clamp(0.4 + noise2(x / 13, z / 13, 205));
    const field = 0.03 * (1.4 - site.cover(x, z)) * clamp((FIELD - d) / 60);
    const roll = hash2(i, j, 206);
    const [a, b] = [0.85 * fall, 0.26 * shelf];
    if (roll >= a + b + field) continue;
    const u = hash2(i, j, 207);
    // 큰 것일수록 드물다. 절벽 밑이 가장 크고, 들의 것은 작다.
    const h = roll < a ? 0.24 + 3.2 * u ** 5 * (0.5 + 0.5 * fall) + 0.35 * u : roll < a + b ? 0.22 + 1.3 * u ** 3 : 0.18 + 0.75 * u ** 4;
    if (d <= ROCK_CLEAR + h * 0.5 || (h > 1.5 && d < 4.5)) continue;
    const k = hash2(i, j, 208);
    const kind = h > 0.85 ? (k < 0.45 ? 1 : k < 0.68 ? 2 : 3) : k < 0.34 ? 0 : k < 0.58 ? 1 : 3;
    out.push({ x, z, h, kind });
  }
  return out;
}
