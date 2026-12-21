import { SURFACES, surfaceOf, type Surface } from '../../../data/challenge';
import type { Weather } from '../../../data/conditions';
import { isChallengeTrack, trackById } from '../../../data/tracks';
import type { BoardCourse, BoardQuery } from '../../../online/api';
import type { GhostStore } from '../../../save/ghostStore';
import type { Prompt } from '../../kit/promptBar';
import { CLASS_TABS, type ClassTab } from '../../online/boardModel';

/**
 * 랭킹 화면(메뉴 화면 `leaderboard`)의 순수 규칙: 코스·탭 → 요청, 등급 탭 옮기기, 들어가는 곳의 코스, 고른 코스의 날씨. DOM을 모른다.
 * 판의 줄은 src/ui/online/boardModel(서버 답 → 화면 줄), 판 그리기는 leaderboardView.
 */

/** 그 탭의 순위표 요청: 「전체」 탭은 등급 없이(코스 전체), 등급 탭은 그 등급만. */
export function boardQuery(course: BoardCourse, tab: ClassTab): BoardQuery {
  const q: BoardQuery = { trackId: course.trackId, surface: course.surface };
  if (tab !== 'all') q.carClass = tab;
  return q;
}

/**
 * 줄을 골라 겨루기(1-c 설계 2-1, 시안 lab/leaderboard.html 「상대 겨루기」 — UI/UX 검토 문구): 조작 안내 줄의 두 칸 「↑↓ 상대 · Enter 겨루기」.
 * 남의 줄의 Enter는 그 사람과, 내 줄의 Enter는 내 최고 기록과 겨룬다(같은 낱말).
 */
export const PICK_MOVE: Prompt = { keys: ['↑', '↓'], label: '상대' };
export const PICK_ENTER: Prompt = { keys: ['Enter'], label: '겨루기' };

/**
 * 랭킹에서 줄을 고른 코스의 날씨(1-c 설계 2-1): 그 코스의 기록 도전 설정을 열 때 날씨를 노면에 맞춘다(기록 화면에서 다른 노면의 랭킹을 연 경우 등).
 * 지금 날씨가 그 노면이면 그대로(마름이면 맑음·안개 둘 다), 아니면 그 노면의 날씨 — 마름 = 맑음 · 젖음 = 비 · 눈 = 눈.
 */
export function weatherFor(surface: Surface, now: Weather): Weather {
  if (surfaceOf(now) === surface) return now;
  return surface === 'wet' ? 'rain' : surface === 'snow' ? 'snow' : 'clear';
}

/** 등급 탭 ←→(Q/E): 전체 · S · A · B 차례로 옮기고 끝에서 멈춘다(메뉴의 좌우는 돌지 않는다). 끝이면 undefined. */
export function stepTab(tab: ClassTab, dir: -1 | 1): ClassTab | undefined {
  const i = CLASS_TABS.findIndex((t) => t.value === tab);
  return CLASS_TABS[i + dir]?.value;
}

/**
 * 기록 도전 설정에서 여는 코스: 그 트랙 × 지금 고른 날씨의 노면(기록 도전 칸과 같다 — 안개는 마른 노면).
 * 기록 도전 트랙이 아니면(주소로만 여는 시험 트랙) 서버에 순위표가 없어 undefined — 그 줄에는 L이 없다.
 */
export function boardCourse(trackId: string, weather: Weather): BoardCourse | undefined {
  const def = trackById(trackId);
  return def && isChallengeTrack(def) ? { trackId, surface: surfaceOf(weather) } : undefined;
}

/**
 * 기록 화면의 기록 도전 줄에서 여는 코스: 그 트랙에서 내 기록(계정 사본의 기록 도전 기록 — 줄에 시각이 찍힌 칸)이 있는 노면.
 * 지금 고른 날씨의 노면에 있으면 그 노면, 없으면 기록이 있는 첫 칸(마름 → 젖음 → 눈), 하나도 없으면 지금 날씨의 노면(boardCourse와 같다).
 * 줄은 노면 세 칸을 한 줄로 가져 칸을 고를 수 없다 — 젖은 노면 기록만 있는 사람이 맑음에서 L을 눌러 자기 줄 없는 마른 노면 순위를 보지 않게(5.8 검토).
 */
export function recordsBoardCourse(trackId: string, weather: Weather, mine: Pick<GhostStore, 'slot'>): BoardCourse | undefined {
  const course = boardCourse(trackId, weather);
  if (!course) return undefined;
  const has = (surface: (typeof SURFACES)[number]): boolean => mine.slot(trackId, surface)?.best !== undefined;
  if (has(course.surface)) return course;
  const surface = SURFACES.find(has);
  return surface ? { trackId, surface } : course;
}
