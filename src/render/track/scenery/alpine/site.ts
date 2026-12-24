import type { Track } from '../../../../sim/track/track';
import type { BuildingSpot, StandSpot } from '../cityPlan';
import type { Apron } from '../venue';
import { standDepth } from '../venueLayout';

/**
 * 출발 직선의 부지. from·to는 출발선 기준(m, 진행 방향이 +), side 1 = 왼쪽(산비탈), −1 = 오른쪽(골짜기).
 * 피트는 출발선 앞에서 끝난다: 신호등이 꺼지면 정면의 산과 골짜기가 바로 트인다.
 * 고치면 땅을 다시 굽는다(scripts/assets/alps.mjs — src/data/alpsMeta.test.ts가 알려 준다).
 */
export const ALPINE_SITE = {
  stand: { from: -140, to: 20, side: 1, depth: 18.5 },
  pit: { from: -100, to: -10, side: -1, depth: 27, setback: 3, width: 22 },
  /** 고른 땅이 양 끝에서 원래 비탈로 좁아지는 길이. */
  fade: 26,
} as const;

/** 출발선에서 s(m) 떨어진 곳에서 벽 바깥으로 평평하게 고른 깊이(m). 땅을 깎는 쪽(scripts/assets/alps/ground.mjs)이 쓴다. */
export function padDepth(s: number, side: 1 | -1): number {
  const p = side > 0 ? ALPINE_SITE.stand : ALPINE_SITE.pit;
  const t = Math.min(1, Math.max(0, 1 - Math.max(p.from - 4 - s, s - p.to - 4, 0) / ALPINE_SITE.fade));
  return p.depth * t * t * (3 - 2 * t);
}

export interface AlpineSite {
  grandstands: StandSpot[];
  pit: BuildingSpot;
  aprons: Apron[];
  /** 풀이 서면 안 되는 바닥(벽 바깥 depth까지). */
  floors: Apron[];
}

export function alpineSite(track: Track, startS: number): AlpineSite {
  const idx = (s: number): number => ((Math.round((startS + s) / track.spacing) % track.count) + track.count) % track.count;
  const { stand, pit } = ALPINE_SITE;
  const [a, b, m] = [idx(pit.from), idx(pit.to), idx((pit.from + pit.to) / 2)];
  const off = track.wallRight[m]! + pit.setback + pit.width / 2;
  return {
    grandstands: [{ index0: idx(stand.from), index1: idx(stand.to), side: stand.side }],
    pit: {
      x: track.px[m]! - track.lx[m]! * off,
      z: track.pz[m]! - track.lz[m]! * off,
      // 차고 바닥은 직선에서 높은 쪽 끝에 맞춘다(낮은 쪽은 기초가 드러난다).
      y: Math.max(track.py[a]!, track.py[b]!) - 0.62,
      yaw: Math.atan2(-track.tx[m]!, -track.tz[m]!),
      w: pit.width,
      d: Math.hypot(track.px[b]! - track.px[a]!, track.pz[b]! - track.pz[a]!),
      h: 10.5,
      style: 4,
      seed: 0.5,
      tint: [1, 1, 1],
      floorH: 4.5,
    },
    aprons: [
      { index0: a, index1: b, side: -1, depth: pit.setback + 0.4 },
      { index0: idx(stand.from), index1: idx(stand.to), side: 1, depth: standDepth() },
    ],
    floors: [
      { index0: a, index1: b, side: -1, depth: pit.setback + pit.width + 0.6 },
      { index0: idx(stand.from), index1: idx(stand.to), side: 1, depth: standDepth() + 0.8 },
    ],
  };
}
