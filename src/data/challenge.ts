import type { Weather } from './conditions';

/**
 * 기록 도전 칸의 노면: 접지력이 같은 날씨끼리 묶는다(맑음·안개 = 마름 · 비 = 젖음 · 눈 = 눈).
 * 시간대는 주행에 영향이 없어 칸을 나누지 않는다.
 */
export type Surface = 'dry' | 'wet' | 'snow';

export const SURFACES: readonly Surface[] = ['dry', 'wet', 'snow'];

/**
 * 노면 접지 배수(물리 `gripScale` — 타이어 마찰에 곱한다). 물리가 읽는 단 하나의 원본이다:
 * 날씨의 접지력(`resolveConditions().grip` — 레이스·AI·설정 화면)도 여기서 나오고, 기록 도전·검증은 기록의 노면으로 이것을 읽는다.
 * 바꾸면 저장된 조작 기록이 같은 주행을 내지 못한다 → `SIM_VERSION`을 올린다(`src/sim/simFingerprint.test.ts`가 알린다).
 */
export const SURFACE_GRIP: Readonly<Record<Surface, number>> = { dry: 1, wet: 0.82, snow: 0.68 };

export function surfaceOf(weather: Weather): Surface {
  return weather === 'rain' ? 'wet' : weather === 'snow' ? 'snow' : 'dry';
}

/**
 * 노면마다 대표 날씨 하나(surfaceOf를 거꾸로 — 마름은 맑음): 날씨를 모르는 서버 줄로 지은 기록의 날씨, 랭킹에서 고른 코스에 맞춘 설정의 날씨.
 */
export const SURFACE_WEATHER: Readonly<Record<Surface, Weather>> = { dry: 'clear', wet: 'rain', snow: 'snow' };

/** 저장 칸 이름: `<트랙 id>:<노면>`. */
export function slotKey(trackId: string, surface: Surface): string {
  return `${trackId}:${surface}`;
}

type CourseOf = { readonly trackId: string; readonly surface: Surface };

/** 같은 기록 도전 코스(트랙 × 노면 — 저장 칸 · 순위표 하나)인가. */
export function sameCourse(a: CourseOf, b: CourseOf): boolean {
  return a.trackId === b.trackId && a.surface === b.surface;
}

/** 설정 화면·기록 화면에서 어느 기록과 겨루는지 보여 주는 이름. */
export const SURFACE_RECORD_LABEL: Readonly<Record<Surface, string>> = {
  dry: '마른 노면 기록',
  wet: '젖은 노면 기록',
  snow: '눈 덮인 노면 기록',
};
