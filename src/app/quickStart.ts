import { isRoomCode } from '../online/room/ticket';
import type { StorageLike } from '../save/store';

/**
 * 바로 출발 표시: 품질을 낮추고 다시 열 때, 다시 열린 실행 한 번만 메뉴를 건너뛰고 마지막 설정(save.last)으로 출발한다.
 * 무엇으로 출발할지(레이스 · 기록 도전)도 남긴다 — 기록 도전 설정에서 낮췄으면 기록 도전으로.
 * 친구 방에서 낮췄으면 출발하지 않고 그 방으로 돌아가므로 방 코드를 남긴다(markQuickRoom).
 * 주소창에 남지 않게 세션 저장소에 두고, 읽자마자 지운다. 저장소를 못 쓰면 그냥 메뉴로 연다.
 */
export const QUICK_START_KEY = 'apex-overdrive:quick-start';

export type QuickStart = 'race' | 'challenge';

/** 저장 값: 레이스는 예전 그대로 '1'(배포 중에 다시 열린 실행과도 맞는다). */
const VALUE: Readonly<Record<QuickStart, string>> = { race: '1', challenge: 'challenge' };

/** 방 표시는 `room:482913`. */
const ROOM = 'room:';

export function markQuickStart(s: StorageLike | null, kind: QuickStart = 'race'): void {
  mark(s, VALUE[kind]);
}

/** 다시 열린 뒤 이 방으로 돌아간다. */
export function markQuickRoom(s: StorageLike | null, code: string): void {
  mark(s, ROOM + code);
}

/** 출발 표시가 있으면 그 종류를 돌려주고 지운다. 없거나 모르는 값이면 null(메뉴로 연다). 방 표시는 takeQuickRoom이 읽게 둔다. */
export function takeQuickStart(s: StorageLike | null): QuickStart | null {
  const v = take(s, (value) => !value.startsWith(ROOM));
  return v === VALUE.challenge ? 'challenge' : v === VALUE.race ? 'race' : null;
}

/** 방 표시가 있으면 그 코드를 돌려주고 지운다. 없거나 코드가 아니면 null. 출발 표시는 건드리지 않는다. */
export function takeQuickRoom(s: StorageLike | null): string | null {
  const code = take(s, (value) => value.startsWith(ROOM))?.slice(ROOM.length);
  return isRoomCode(code) ? code : null;
}

function mark(s: StorageLike | null, value: string): void {
  try {
    s?.setItem(QUICK_START_KEY, value);
  } catch {
    // 못 남기면 다시 열린 뒤 메뉴에서 출발하면 된다.
  }
}

/** 내가 읽을 표시(mine)면 꺼내면서 지운다. */
function take(s: StorageLike | null, mine: (value: string) => boolean): string | null {
  try {
    const v = s?.getItem(QUICK_START_KEY) ?? null;
    if (v === null || !mine(v)) return null;
    s!.removeItem(QUICK_START_KEY);
    return v;
  } catch {
    return null;
  }
}

/** 브라우저 sessionStorage(없거나 막혀 있으면 null). */
export function sessionStore(): StorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
