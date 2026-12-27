import type { Track } from '../../../../sim/track/track';
import type { BuildingSpot, StandSpot } from '../cityPlan';
import type { Apron } from '../venue';
import { standDepth } from '../venueLayout';

type Side = 1 | -1;

/** 실제 지형 위 출발 직선의 부지. from·to는 출발선 기준(m, 진행 방향이 +), side 1 = 왼쪽, −1 = 오른쪽. 관중석과 피트는 서로 건너편이다. */
export interface StraightPlan {
  stand: { from: number; to: number; side: Side; depth: number };
  pit: { from: number; to: number; side: Side; depth: number; setback: number; width: number };
  /** 고른 땅이 양 끝에서 원래 비탈로 좁아지는 길이. */
  fade: number;
}

export interface LandSite {
  grandstands: StandSpot[];
  pit: BuildingSpot;
  aprons: Apron[];
  /** 풀이나 돌이 서면 안 되는 바닥(벽 바깥 depth까지). */
  floors: Apron[];
}

/** 출발선에서 s(m) 떨어진 곳에서 벽 바깥으로 평평하게 고른 깊이(m). 땅을 깎는 쪽(scripts/assets)이 쓴다. */
export function padDepth(plan: StraightPlan, s: number, side: Side): number {
  const p = side === plan.stand.side ? plan.stand : plan.pit;
  const t = Math.min(1, Math.max(0, 1 - Math.max(p.from - 4 - s, s - p.to - 4, 0) / plan.fade));
  return p.depth * t * t * (3 - 2 * t);
}

export function landSite(track: Track, startS: number, { stand, pit }: StraightPlan): LandSite {
  const idx = (s: number): number => ((Math.round((startS + s) / track.spacing) % track.count) + track.count) % track.count;
  const [a, b, m] = [idx(pit.from), idx(pit.to), idx((pit.from + pit.to) / 2)];
  const off = pit.side * ((pit.side > 0 ? track.wallLeft : track.wallRight)[m]! + pit.setback + pit.width / 2);
  const [stand0, stand1] = [idx(stand.from), idx(stand.to)];
  return {
    grandstands: [{ index0: stand0, index1: stand1, side: stand.side }],
    pit: {
      x: track.px[m]! + track.lx[m]! * off,
      z: track.pz[m]! + track.lz[m]! * off,
      // 차고 바닥은 직선에서 높은 쪽 끝에 맞춘다(낮은 쪽은 기초가 드러난다).
      y: Math.max(track.py[a]!, track.py[b]!) - 0.62,
      yaw: Math.atan2(pit.side * track.tx[m]!, pit.side * track.tz[m]!),
      w: pit.width,
      d: Math.hypot(track.px[b]! - track.px[a]!, track.pz[b]! - track.pz[a]!),
      h: 10.5,
      style: 4,
      seed: 0.5,
      tint: [1, 1, 1],
      floorH: 4.5,
    },
    aprons: [
      { index0: a, index1: b, side: pit.side, depth: pit.setback + 0.4 },
      { index0: stand0, index1: stand1, side: stand.side, depth: standDepth() },
    ],
    floors: [
      { index0: a, index1: b, side: pit.side, depth: pit.setback + pit.width + 0.6 },
      { index0: stand0, index1: stand1, side: stand.side, depth: standDepth() + 0.8 },
    ],
  };
}
