import course from './alpineCourse.json';
import type { TrackDef } from './types';

/**
 * Alps Valley Circuit — 알프스 산악 서킷(약 3.7km), 난이도는 해안과 도심의 중간.
 * 스위스 그린델발트 북쪽 비탈의 실제 지형 위에 놓았다: +x 동, +z 남, y = 해발 − 1240m, 실제 방위 그대로.
 * 출발 직선(거의 평지) → 베터호른을 마주 보는 내리막 → 계곡 헤어핀 → 숲 오르막·헤어핀 → 초원 S자 → 정상 굽이 → 아이거 내리막 → 암벽 굽이.
 * 제어점(alpineCourse.json)은 굳힌 값이다: 평면은 fillet, 높이는 실제 땅에 가장 가깝게 하면서 차가 뜨지 않게 계산한 것
 * (설계 docs/plans/2026-12-23-alpine-track-design.md 3절). 고치면 땅을 다시 굽는다(scripts/assets/alps.mjs — src/data/alpsMeta.test.ts가 알려 준다).
 */
export const ALPINE_ORIGIN: { lv95E: number; lv95N: number; elevation: number } = course.origin;

export const ALPINE_CIRCUIT: TrackDef = {
  id: 'alpine',
  name: { ko: '알프스 밸리 서킷', en: 'Alps Valley Circuit' },
  theme: 'alpine',
  laps: 3,
  startS: 330,
  scenery: { kind: 'alpine' },
  cornerSigns: 'swiss',
  // 해는 능선이 막지 않으면서 정면의 산(베터호른·메텐베르크)이 밝게 보이는 쪽. 고치면 땅의 빛을 다시 굽는다(scripts/assets/alps.mjs).
  look: { sunAzimuthDeg: { day: 300, sunset: 285, night: 40 }, sunElevationDeg: { sunset: 7 }, moonIntensity: 0.9, exposureBias: 0.45, hazeM: 25000, countryside: true, airLight: { ground: [0.95, 1, 0.9] }, darkUnderside: true },
  // 서쪽 계곡 위에서 베터호른 쪽으로 날아들며 헤어핀과 출발 직선을 내려다본다(꼭대기는 위쪽 검은 띠에 잘리지 않고, 출발 직선은 제목 오른쪽에 선다).
  // 이 높이에서만 보이는 땅도 구워 둔다 → 카메라 길을 바꾸면 산을 다시 굽는다(src/data/alpsMeta.test.ts가 알려 준다).
  introAerial: { from: [-400, 138, 185], to: [-215, 92, 152], lookFrom: [600, 222, -70], lookTo: [600, 162, -20], fov: [60, 59], blind: ['fog'] },
  layout: { points: course.points, defaultWidth: 14, defaultRunoff: 6, defaultRunoffSurface: 'grass' },
};
