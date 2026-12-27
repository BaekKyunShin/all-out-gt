import type { Track } from '../../../../sim/track/track';
import { landSite, padDepth as depthOf, type LandSite, type StraightPlan } from '../land/site';

/**
 * 출발 직선의 부지: 왼쪽(산비탈) 관중석, 오른쪽(골짜기) 피트.
 * 피트는 출발선 앞에서 끝난다: 신호등이 꺼지면 정면의 산과 골짜기가 바로 트인다.
 * 고치면 땅을 다시 굽는다(scripts/assets/alps.mjs — src/data/alpsMeta.test.ts가 알려 준다).
 */
export const ALPINE_SITE = {
  stand: { from: -140, to: 20, side: 1, depth: 18.5 },
  pit: { from: -100, to: -10, side: -1, depth: 27, setback: 3, width: 22 },
  fade: 26,
} as const satisfies StraightPlan;

export const padDepth = (s: number, side: 1 | -1): number => depthOf(ALPINE_SITE, s, side);
export const alpineSite = (track: Track, startS: number): LandSite => landSite(track, startS, ALPINE_SITE);
