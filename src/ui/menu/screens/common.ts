import type { BoardCourse } from '../../../online/api';
import { BOARD_LABEL, FULLSCREEN_LABEL } from '../../copy';
import { h } from '../../kit/dom';
import { isSelectCode } from '../../kit/focusNav';
import type { Prompt } from '../../kit/promptBar';
import type { AccountIntent, MenuContext, MenuHandlers, MenuRecords } from '../types';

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
export const SELECT: Prompt = { keys: ['Enter'], label: '선택' };

export function backPrompt(ctx: MenuContext, label = '뒤로'): Prompt {
  return { keys: ['Esc'], label, action: () => ctx.back() };
}

/**
 * 「F 전체 화면」(타이틀·메인·일시정지 조작 안내 줄의 끝 칸). 켜져 있으면 「전체 화면 끄기」 — 랜딩의 「게임 시작」으로 온 사람은 처음부터 켜져 있다.
 * 이름은 그릴 때마다 읽는다(켜고 끄면 메뉴가 안내 줄을 다시 그린다). F 키 자체는 App이 어디서나 듣는다. 지원하지 않는 브라우저(아이폰 사파리)면 빈 목록.
 */
export function fullscreenPrompt(ctx: MenuContext): Prompt[] {
  const toggle = ctx.on.toggleFullscreen;
  if (!toggle || !ctx.on.canFullscreen?.()) return [];
  return [
    {
      keys: ['F'],
      get label() {
        return FULLSCREEN_LABEL[ctx.on.isFullscreen?.() ? 'on' : 'off'];
      },
      action: () => toggle(),
    },
  ];
}

/** 값이 달라졌을 때만 그리는 함수로 만든다: 방의 소식마다 화면을 통째로 다시 그리지 않아 포커스 · 전환 · 읽던 자리가 남는다. */
export function painter<T>(draw: (value: T) => void): (value: T) => void {
  let was: string | undefined;
  return (value) => {
    const now = JSON.stringify(value);
    if (now === was) return;
    was = now;
    draw(value);
  };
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

/**
 * 사본 값을 보이는 칸(메인 「다음 레이스」 카드 · 레이스 설정의 최고 랩 · 기록 도전 설정의 목표)의 꼴(계정 기록 설계 4절): 손님(기록을 남기지 않는다)이거나
 * 「내 기록」을 못 받았는데 이 PC에 사본도 없으면 없음(모르는 것을 「아직 없음」이라 하지 않는다), 처음 받는 중이면 빈 막대, 아니면 사본.
 */
export type RecordCell = 'none' | 'loading' | 'copy';

export function recordCell(ctx: Pick<MenuContext, 'on'>): RecordCell {
  if (isGuest(ctx.on)) return 'none';
  const state = ctx.on.recordsLoad?.()?.state;
  return state === 'loading' ? 'loading' : state === 'failed' ? 'none' : 'copy';
}

/**
 * 로그인 상태(계정 번호·닉네임)가 바뀌면 draw(다른 탭의 로그인·로그아웃 · 받은 기록의 계정으로 바로잡기 — 앞 계정의 기록이 화면에 남지 않게).
 * 보이는 계정이 지난번과 같으면 부르지 않는다: draw가 화면을 다시 그리면(ctx.redraw) 새 화면의 구독도 같은 알림 안에서 불린다(구독 목록은 도는 중에
 * 더한 것도 돈다 — 이 확인이 없으면 알림 하나에 끝없이 다시 그린다). 온라인 기록판이 없으면 듣지 않는다. 돌려주는 함수로 끊는다(화면의 dispose).
 */
export function watchAccount(ctx: Pick<MenuContext, 'on'>, draw: () => void): () => void {
  const account = ctx.on.online?.account;
  if (!account) return () => {};
  const who = (): string => (account.nickname === undefined ? '' : `${account.id}:${account.nickname}`);
  let shown = who();
  return account.subscribe(() => {
    if (who() === shown) return;
    shown = who();
    draw();
  });
}

/**
 * 「L 로그인」(손님 레이스 결과): 손님일 때만 — 누르면 계정 화면(로그인 · 이 기기가 처음이면 계정 만들기 탭, 맨 위 까닭 줄은 결과표 아래 한 줄 —
 * 카드가 떠 있는 동안 결과표는 감춘다), Esc로 온 화면에.
 */
export function loginPrompt(ctx: MenuContext): Prompt[] {
  if (!isGuest(ctx.on)) return [];
  return [{ keys: ['L'], label: '로그인', action: () => ctx.openAccount(RACE_RESULT_LOGIN) }];
}

/** L 키(loginPrompt와 같은 조건): 받았으면 true. 꾹 누른 L(반복 입력)은 삼키기만 한다. */
export function loginKey(ctx: MenuContext, e: KeyboardEvent): boolean {
  if (e.code !== 'KeyL' || !isGuest(ctx.on)) return false;
  if (!e.repeat) ctx.openAccount(RACE_RESULT_LOGIN);
  return true;
}

const RACE_RESULT_LOGIN: AccountIntent = { kind: 'login', from: 'raceResult' };

/**
 * 「L 랭킹」(기록 도전 설정 · 기록 화면의 기록 도전 줄 · 기록 도전 결과): 온라인 기록판이 있고 볼 코스가 있을 때만.
 * course는 누르는 순간에 다시 읽는다(화면에서 트랙·날씨를 바꿨으면 바꾼 코스로). 로그인 전이면 메뉴의 로그인 문이 계정 화면을 먼저 연다.
 */
export function boardPrompt(ctx: MenuContext, course: () => BoardCourse | undefined): Prompt[] {
  if (!ctx.on.online || !course()) return [];
  return [{ keys: ['L'], label: BOARD_LABEL, action: () => openBoard(ctx, course) }];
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

/**
 * 「내 기록」 받기(on.recordsLoad — 이 PC에 그 계정의 사본이 없을 때만 받는 중 · 못 받음)를 보이는 화면이 바뀐 것을 다시 그리게 듣는다(on.onRecordsLoad):
 * 받기 상태(받는 중 · 못 받음 · 없음 = 사본)가 지난번과 다르거나, 사본을 보는 중이면 그 화면에 보이는 사본 값의 지문(print)이 달라졌을 때만 draw
 * (기본 ctx.redraw — 진입 연출 없이 스크롤·포커스 자리 그대로. 화면 안의 몇 칸만 고치면 그 함수). 같은 상태로 다시 알려도 그대로다.
 * 사본을 보다 사본이 없어지면(다른 탭 로그아웃) 보던 것 그대로 둔다. 돌려주는 함수로 끊는다(화면의 dispose).
 */
export function watchRecordsLoad(ctx: MenuContext, print: (copy: MenuRecords | undefined) => string, draw: () => void = () => ctx.redraw()): () => void {
  let state = ctx.on.recordsLoad?.()?.state;
  let shown = print(ctx.on.records?.());
  const off = ctx.on.onRecordsLoad?.(() => {
    const now = ctx.on.recordsLoad?.()?.state;
    const copy = ctx.on.records?.();
    if (now === state && (now !== undefined || !copy || print(copy) === shown)) return;
    state = now;
    shown = print(copy);
    draw();
  });
  return () => off?.();
}
