import { filletLoop, type FilletVertex } from '../../sim/track/fillet';
import type { Overpass, TrackDef } from './types';

/**
 * Neo City Circuit — 도심 시가지 서킷(약 3.4km).
 * 메인 직선(그랜드스탠드) → T1 직각 → 시케인 → 고가도로 아래 직선 → T4 → 좌우 계단 코너
 * → 항구 쪽 직각 → 항구 헤어핀 → 해안 스위퍼(약한 뱅크) → 마지막 코너.
 * 벽이 가까운 시가지라 기본 런오프는 4m, 큰 코너 바깥만 넓다.
 */
const VERTICES: FilletVertex[] = [
  { x: 0, z: -360, r: 32, y: 0, width: 14, runoffLeft: 9, runoffRight: 9 },
  { x: 0, z: 470, r: 28, y: 3, width: 14, runoffLeft: 10, runoffRight: 10 },
  { x: 205, z: 470, r: 16, y: 3, width: 12 },
  { x: 240, z: 500, r: 16, y: 3, width: 12 },
  { x: 720, z: 500, r: 30, y: 5, width: 13, runoffLeft: 8, runoffRight: 8 },
  { x: 720, z: 170, r: 24, y: 6, width: 13 },
  { x: 600, z: 170, r: 24, y: 6, width: 13 },
  { x: 600, z: -200, r: 26, y: 2, width: 13, runoffLeft: 7, runoffRight: 7 },
  { x: 770, z: -200, r: 17, y: 0.5, width: 13, runoffLeft: 9, runoffRight: 9 },
  { x: 770, z: -250, r: 17, y: 0.5, width: 13, runoffLeft: 9, runoffRight: 9 },
  { x: 380, z: -330, r: 450, y: 0.5, width: 14, bank: 3 },
];

const fillet = filletLoop(VERTICES, { straightStep: 45, arcStep: 3.5 });

/** 고가도로: 트랙을 두 번 가로지르는 남북 방향 고가(장식). 시작·끝 점(x, z)과 상판 높이. */
export const CITY_OVERPASS: Overpass = { x0: 450, z0: -760, x1: 450, z1: 980, deckY: 10.5, width: 22 };

export const CITY_CIRCUIT: TrackDef = {
  id: 'city',
  name: { ko: '네오 시티 서킷', en: 'Neo City Circuit' },
  theme: 'city',
  laps: 3,
  startS: 330,
  scenery: { kind: 'city', zoning: 'city', overpass: CITY_OVERPASS },
  cornerSigns: 'led',
  layout: {
    points: fillet.points,
    defaultWidth: 13,
    defaultRunoff: 4,
    defaultRunoffSurface: 'asphalt',
  },
};
