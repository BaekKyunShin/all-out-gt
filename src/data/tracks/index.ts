import { ALPINE_CIRCUIT } from './alpine';
import { CANYON_CIRCUIT } from './canyon';
import { CITY_CIRCUIT } from './city';
import { COAST_CIRCUIT } from './coast';
import { PROVING_GROUND } from './proving';
import type { TrackDef } from './types';

/** 트랙 목록(메뉴·기록 화면·랜딩의 순서 — 사용자 결정 2026-12-26). 맨 앞이 기본 트랙: 1번 해안, 2번 알프스, 3번 협곡, 4번 도심. */
export const TRACKS: readonly TrackDef[] = [COAST_CIRCUIT, ALPINE_CIRCUIT, CANYON_CIRCUIT, CITY_CIRCUIT, PROVING_GROUND];

export function trackById(id: string): TrackDef | undefined {
  return TRACKS.find((t) => t.id === id);
}

/** 그 트랙. 목록에 없으면(이제 없는 트랙 · 버전이 다른 방) 첫째다. */
export const trackOrFirst = (id: string): TrackDef => trackById(id) ?? TRACKS[0]!;

/**
 * 기록 도전(과 메뉴)에서 고를 수 있는 트랙인가: 개발용 시험 트랙(proving)만 뺀다.
 * 메뉴 목록(`selectableTracks`)과 온라인 기록 검증 서버(`server/verify.ts` — 이 밖의 트랙 기록은 받지 않는다)가 같은 규칙을 쓴다.
 */
export function isChallengeTrack(def: TrackDef): boolean {
  return def.theme !== 'proving';
}
