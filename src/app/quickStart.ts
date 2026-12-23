import { isRoomCode } from '../online/room/ticket';
import type { StorageLike } from '../save/store';

/**
 * 바로 출발 표시: 품질을 낮추고 다시 열 때, 다시 열린 실행 한 번만 메뉴를 건너뛰고 마지막 설정(save.last)으로 출발한다.
 * 무엇으로 출발할지(레이스 · 기록 도전)도 남긴다 — 기록 도전 설정에서 낮췄으면 기록 도전으로.
 * 친구 방에서 낮췄으면 출발하지 않고 그 방으로 돌아가므로 방 코드를 남긴다.
 * 주소창에 남지 않게 세션 저장소에 두고, 읽자마자 지운다. 저장소를 못 쓰면 그냥 메뉴로 연다.
 */
export const QUICK_START_KEY = 'apex-overdrive:quick-start';

export type QuickStart = 'race' | 'challenge';

/** 돌아갈 방. */
export interface QuickRoom {
  room: string;
}

/** 저장 값: 레이스는 예전 그대로 '1'(배포 중에 다시 열린 실행과도 맞는다), 방은 `room:482913`. */
const VALUE: Readonly<Record<QuickStart, string>> = { race: '1', challenge: 'challenge' };
const ROOM = 'room:';

export function markQuickStart(s: StorageLike | null, to: QuickStart | QuickRoom = 'race'): void {
  try {
    s?.setItem(QUICK_START_KEY, typeof to === 'string' ? VALUE[to] : ROOM + to.room);
  } catch {
    // 못 남기면 다시 열린 뒤 메뉴에서 출발하면 된다.
  }
}

/** 표시를 꺼내 지우고 무엇인지 돌려준다. 없거나 모르는 값이면 null(메뉴로 연다). */
export function takeQuickStart(s: StorageLike | null): QuickStart | QuickRoom | null {
  let v: string | null = null;
  try {
    v = s?.getItem(QUICK_START_KEY) ?? null;
    if (v !== null) s!.removeItem(QUICK_START_KEY);
  } catch {
    return null;
  }
  if (v === VALUE.race) return 'race';
  if (v === VALUE.challenge) return 'challenge';
  const room = v?.startsWith(ROOM) ? v.slice(ROOM.length) : null;
  return isRoomCode(room) ? { room } : null;
}

/** 브라우저 sessionStorage(없거나 막혀 있으면 null). */
export function sessionStore(): StorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
