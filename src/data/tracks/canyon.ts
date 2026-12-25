import course from './canyonCourse.json';
import type { TrackDef } from './types';

/**
 * Red Canyon Circuit — 붉은 협곡 서킷(약 3.8km), 난이도는 알프스와 비슷하다.
 * 미국 유타 아치스 국립공원 파크 애비뉴 일대의 실제 지형 위에 놓았다: +x 동, +z 남, y = 해발 − 1320m, 실제 방위 그대로.
 * 출발 직선(오른쪽에 큰 절벽) → 바위 언덕을 깎은 협곡 입구 → 절벽 사이를 내려가는 S자 → 바위탑 헤어핀 → 사막 S자 오르막 → 홀로 선 바위 돌기 → 언덕 S자.
 * 제어점(canyonCourse.json)은 굳힌 값이다(설계 docs/plans/2026-12-25-canyon-track-design.md 3절). 고치면 땅과 절벽을 다시 굽는다.
 */
export const CANYON_ORIGIN: { utm12E: number; utm12N: number; elevation: number } = course.origin;

export const CANYON_CIRCUIT: TrackDef = {
  id: 'canyon',
  name: { ko: '레드 캐니언 서킷', en: 'Red Canyon Circuit' },
  theme: 'canyon',
  laps: 3,
  startS: 330,
  // 협곡 입구는 언덕 꼭대기에서 바로 꺾는다: 모르고 들어가면 길옆을 17m까지 넓혀도 벽에 닿았다.
  crests: true,
  scenery: { kind: 'canyon' },
  // 낮의 해는 남서쪽(출발 직선의 큰 벽과 협곡의 오른쪽 벽이 함께 밝다), 저녁 해는 동남동(서쪽 해는 절벽에 막혀 길에 들지 않는다).
  look: {
    sunAzimuthDeg: { day: 325, sunset: 60, night: 330 },
    sunElevationDeg: { sunset: 7 },
    moonIntensity: 1.1,
    nightSky: { gain: 1.9, flatten: 1.6, tint: [0.56, 0.88, 1.45], moon: [0.62, 0.66, 0.78] },
    exposureBias: 0.22,
    hazeM: 34000,
    countryside: true,
    airLight: { ground: [1, 0.92, 0.8], shade: { day: [0.24, 0.23, 0.225], sunset: [0.17, 0.15, 0.14] } },
    darkUnderside: true,
  },
  // 붉은 흙이 바퀴 뒤로 크게 피어오르고, 길 가장자리의 모래도 스치면 옅게 인다.
  dust: { color: [0.62, 0.315, 0.215], plume: 1.5, verge: 1.3 },
  layout: { points: course.points, defaultWidth: 14, defaultRunoff: 6, defaultRunoffSurface: 'dirt' },
};
