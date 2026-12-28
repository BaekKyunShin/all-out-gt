import { filletLoop, type FilletVertex } from '../../sim/track/fillet';
import type { TrackDef } from './types';

/**
 * Crescent Bay Circuit — 해안 도로 서킷(약 3.5km), 쉬운 코스.
 * 서쪽 출발 직선(관중석·피트) → 북쪽 도심 S자 → 동쪽 내리막 → 남쪽 바다를 끼고 길게 휘는 해안 스위퍼.
 * 직각·헤어핀·시케인 없이 반지름 80m 이상의 곡선만. 도로 16m, 런오프 9m.
 * 해안 구간(동쪽 내리막 끝 코너부터 마지막 스위퍼까지)은 방파제 위 도로(노면 2.8m, 수면 −1.2m보다 4m 위)이고
 * 출발 직선(3m)까지 거의 평평하게 이어진다(추적 카메라 눈높이가 해안 구간 내내 같아 가까운 물이 고르게 보인다).
 * 바다 쪽(오른쪽) 해안 구간(동쪽 내리막 ~ 마지막 직선, s ≈ 2170~3440)은 런오프 2.8m: 연석 높이 방호벽이 도로 가까이 와서
 * 그 위 유리 너머로 바다가 넓게 보인다. 줄인 런오프의 시작·끝은 직선 위 같은 선의 점(r 0)으로 정해 바다 쪽 구간 안에 둔다.
 */
const W = { width: 16, runoffLeft: 9, runoffRight: 9 };
/** 바다 쪽(오른쪽) 해안 구간 런오프(m, 2.5m 안팎). 9m에서 바뀌는 곳은 Catmull-Rom 보간이 0.5m쯤 밑돈다(그래도 2.2m 이상). */
const SEA = { ...W, runoffRight: 2.8 };
const VERTICES: FilletVertex[] = [
  { x: 0, z: -300, r: 110, y: 2.8, ...W },
  { x: 0, z: 420, r: 120, y: 3, ...W },
  { x: 300, z: 560, r: 220, y: 6, ...W },
  { x: 620, z: 430, r: 180, y: 8, ...W },
  { x: 900, z: 560, r: 200, y: 6.5, ...W },
  { x: 1150, z: 300, r: 140, y: 3.4, ...W, bank: 2 },
  // V5 → V6 직선 위(코너 끝에서 50m): 여기부터 바다 쪽 런오프를 줄인다. 높이·뱅크는 직선을 따라 나눈 값.
  { x: 1113.754, z: 174.347, r: 0, y: 2.8, ...SEA, bank: 2.24 },
  { x: 1000, z: -220, r: 260, y: 2.8, ...SEA, bank: 3 },
  { x: 500, z: -420, r: 600, y: 2.8, ...SEA, bank: 2 },
  // V7 → V0 직선 위(코너 0 시작 70m 앞): 여기서부터 다시 9m(코너 0·출발 직선은 그대로).
  { x: 152.396, z: -336.575, r: 0, y: 2.8, ...SEA, bank: 2 },
];

const fillet = filletLoop(VERTICES, { straightStep: 45, arcStep: 5 });

export const COAST_CIRCUIT: TrackDef = {
  id: 'coast',
  name: { ko: '크레센트 베이 서킷', en: 'Crescent Bay Circuit' },
  theme: 'coastal',
  laps: 3,
  startS: 380,
  // 해안선은 해안 도로 바로 옆까지(남쪽 벽 + 10m): 낮춘 산책로 너머 가까운 물이 추적 카메라에 보인다.
  scenery: { kind: 'city', zoning: 'coast', seaside: true, shore: { margin: 10 } },
  cornerSigns: 'panel',
  // 출발 전 첫 컷: 마지막 해안 스위퍼 앞바다(수면 위 약 9~11m)에서 해안선을 따라 서쪽으로 흐르며
  // 해안 도로·안벽·바다와 만 건너편 스카이라인을 비춘다.
  introAerial: {
    from: [792.6, 8, -397.7],
    to: [755.5, 9.5, -412.5],
    lookFrom: [519, 2, -412],
    lookTo: [482, 2, -427],
    fov: [44, 40],
  },
  layout: { points: fillet.points, defaultWidth: 16, defaultRunoff: 9, defaultRunoffSurface: 'asphalt' },
};
