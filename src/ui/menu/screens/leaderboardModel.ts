import { surfaceOf } from '../../../data/challenge';
import type { Weather } from '../../../data/conditions';
import { isChallengeTrack, trackById } from '../../../data/tracks';
import type { BoardCourse, BoardQuery } from '../../../online/api';
import { CLASS_TABS, type ClassTab } from '../../online/boardModel';

/**
 * 전체 순위 화면(메뉴 화면 `leaderboard`)의 순수 규칙: 코스·탭 → 요청, 등급 탭 옮기기, 들어가는 곳의 코스. DOM을 모른다.
 * 판의 줄은 src/ui/online/boardModel(서버 답 → 화면 줄), 판 그리기는 leaderboardView.
 */

export const BOARD_TEXT = {
  /** 들어가는 키(L)의 이름: 결과 화면(로그인 뒤) · 기록 도전 설정 · 기록 화면의 기록 도전 줄. */
  open: '전체 순위',
} as const;

/** 그 탭의 순위표 요청: 「전체」 탭은 등급 없이(코스 전체), 등급 탭은 그 등급만. */
export function boardQuery(course: BoardCourse, tab: ClassTab): BoardQuery {
  const q: BoardQuery = { trackId: course.trackId, surface: course.surface };
  if (tab !== 'all') q.carClass = tab;
  return q;
}

/** 등급 탭 ←→(Q/E): 전체 · S · A · B 차례로 옮기고 끝에서 멈춘다(메뉴의 좌우는 돌지 않는다). 끝이면 undefined. */
export function stepTab(tab: ClassTab, dir: -1 | 1): ClassTab | undefined {
  const i = CLASS_TABS.findIndex((t) => t.value === tab);
  return CLASS_TABS[i + dir]?.value;
}

/**
 * 기록 도전 설정 · 기록 화면에서 여는 코스: 그 트랙 × 지금 고른 날씨의 노면(기록 도전 칸과 같다 — 안개는 마른 노면).
 * 기록 도전 트랙이 아니면(주소로만 여는 시험 트랙) 서버에 순위표가 없어 undefined — 그 줄에는 L이 없다.
 */
export function boardCourse(trackId: string, weather: Weather): BoardCourse | undefined {
  const def = trackById(trackId);
  return def && isChallengeTrack(def) ? { trackId, surface: surfaceOf(weather) } : undefined;
}
