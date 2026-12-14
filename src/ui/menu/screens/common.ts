import type { BoardCourse } from '../../../online/api';
import { h } from '../../kit/dom';
import { isSelectCode } from '../../kit/focusNav';
import type { Prompt } from '../../kit/promptBar';
import type { MenuContext, MenuHandlers } from '../types';
import { BOARD_TEXT } from './leaderboardModel';

/** 화면 제목 + 본문 틀: 제목은 모든 화면에서 같은 자리(왼쪽 정렬선, 위 안전 여백). */
export function frame(root: HTMLElement, title: string): HTMLElement {
  h('h1', 'k-title mn-head k-enter', root, title);
  return h('div', 'mn-body', root);
}

/**
 * 조작 안내 줄에 자주 쓰는 칸. ↑↓로 줄(항목)을 옮기는 것은 모든 화면에서 「항목」(레이스 설정·설정과 같다) —
 * 「이동」은 한 줄 안의 단추를 ←→로 옮길 때 쓴다(5.8 검토: 같은 키에 화면마다 다른 이름을 쓰지 않는다).
 */
export const MOVE_V: Prompt = { keys: ['↑', '↓'], label: '항목' };
export const MOVE_ALL: Prompt = { keys: ['↑', '↓', '←', '→'], label: '이동' };
export const SELECT: Prompt = { keys: ['Enter'], label: '선택' };

export function backPrompt(ctx: MenuContext, label = '뒤로'): Prompt {
  return { keys: ['Esc'], label, action: () => ctx.back() };
}

/**
 * 「F 전체 화면」(타이틀·메인·일시정지 조작 안내 줄의 끝 칸). F 키 자체는 App이 어디서나 듣는다.
 * 지원하지 않는 브라우저(아이폰 사파리)면 빈 목록.
 */
export function fullscreenPrompt(ctx: MenuContext): Prompt[] {
  const toggle = ctx.on.toggleFullscreen;
  if (!toggle || !ctx.on.canFullscreen?.()) return [];
  return [{ keys: ['F'], label: '전체 화면', action: () => toggle() }];
}

/** 선택 키(Enter·숫자판 Enter·Space). */
export function isSelectKey(e: KeyboardEvent): boolean {
  return isSelectCode(e.code);
}

/**
 * 손님(온라인 기록판이 있고 로그인 전 — 계정 기록 설계 4절: 레이스만 하고 기록은 남지 않는다). 온라인 기록판이 없으면(시험·옛 경로) 로그인할 길이
 * 없으니 손님으로 치지 않는다(로그인 문 · 「L 로그인」 · 다음 레이스 카드의 손님 꼴이 모두 이것으로 가른다).
 */
export function isGuest(on: Pick<MenuHandlers, 'online'>): boolean {
  return on.online !== undefined && on.online.account.nickname === undefined;
}

/** 「L 로그인」(손님 레이스 결과): 손님일 때만 — 누르면 계정 화면(로그인 · 이 기기가 처음이면 계정 만들기 탭), Esc로 온 화면에. */
export function loginPrompt(ctx: MenuContext): Prompt[] {
  if (!isGuest(ctx.on)) return [];
  return [{ keys: ['L'], label: '로그인', action: () => ctx.openAccount({ kind: 'login' }) }];
}

/** L 키(loginPrompt와 같은 조건): 받았으면 true. 꾹 누른 L(반복 입력)은 삼키기만 한다. */
export function loginKey(ctx: MenuContext, e: KeyboardEvent): boolean {
  if (e.code !== 'KeyL' || !isGuest(ctx.on)) return false;
  if (!e.repeat) ctx.openAccount({ kind: 'login' });
  return true;
}

/**
 * 「L 랭킹」(기록 도전 설정 · 기록 화면의 기록 도전 줄 · 기록 도전 결과): 온라인 기록판이 있고 볼 코스가 있을 때만.
 * course는 누르는 순간에 다시 읽는다(화면에서 트랙·날씨를 바꿨으면 바꾼 코스로). 로그인 전이면 메뉴의 로그인 문이 계정 화면을 먼저 연다.
 */
export function boardPrompt(ctx: MenuContext, course: () => BoardCourse | undefined): Prompt[] {
  if (!ctx.on.online || !course()) return [];
  return [{ keys: ['L'], label: BOARD_TEXT.open, action: () => openBoard(ctx, course) }];
}

/** L 키(boardPrompt와 같은 조건): 받았으면 true. 꾹 누른 L(반복 입력)은 삼키기만 한다. */
export function boardKey(ctx: MenuContext, e: KeyboardEvent, course: () => BoardCourse | undefined): boolean {
  if (e.code !== 'KeyL' || !ctx.on.online || !course()) return false;
  if (!e.repeat) openBoard(ctx, course);
  return true;
}

function openBoard(ctx: MenuContext, course: () => BoardCourse | undefined): void {
  const c = course();
  if (c) ctx.openLeaderboard(c);
}
