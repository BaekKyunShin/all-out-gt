import type { BoardCourse } from '../../../online/api';
import { RETRY_LABEL } from '../../copy';
import { isRetryCode, retryKeyLabel } from '../../kit/platform';
import type { Prompt } from '../../kit/promptBar';
import type { MenuContext, RaceKind, ScreenHandle, ScreenRender } from '../types';
import { boardKey, boardPrompt, isGuest, loginKey, loginPrompt } from './common';

/** 결과가 막 떴을 때(위에 연 계정 카드가 막 닫혔을 때도) 이만큼(ms)은 Esc를 듣지 않는다: 결승 직전 일시정지하려던 Esc로 결과를 놓치지 않게. */
const ESC_DEAF_MS = 500;

/**
 * 결과: 결과 판은 HUD가 그린다. 여기서는 그 뒤의 행동만 — 두 종류가 같은 키다: ⌫ 다시 시작(맥 delete — platform.ts) · M 트랙·차 바꾸기(그 종류의
 * 설정으로) · Esc 메뉴로. 조작 안내 줄과 결과 판 맨 아래의 단추(on.resultActions — 안내 줄은 잘 보지 않는다)에 같이 놓는다.
 * Enter·Space는 쓰지 않는다(결승 직후 누르고 있던 주행 키로 잘못 넘어가지 않게). R도 쓰지 않는다 — 달릴 때 「트랙으로 복귀」다.
 *
 * 끝의 L은 종류마다 다르고 안내 줄에만 있다.
 * - 손님 레이스(로그인 전 — 기록이 남지 않는다, 결과표 아래 한 줄은 Game)면 「L 로그인」: 계정 화면이 결과 화면 위에 열려 Esc나 로그인하면
 *   결과 화면으로 돌아온다(그 판은 기록하지 않는다 — 로그인하면 L이 사라지고, 한 줄은 App이 Game.refreshResultNote로 걷는다).
 *   보는 동안 로그인 상태가 바뀌면(다른 탭) L 칸을 고친다.
 * - 기록 도전이면 「L 랭킹」: 온라인 기록판이 있고 결과 판이 있는 어떤 판이든(이 판의 코스 — 결과 판이 아니라 게임의 기록 도전 설정에서 읽는다:
 *   저장하지 못한 판에서도 맞게). 기록 도전 결과는 로그인한 판이다(그사이 로그아웃했으면 메뉴의 로그인 문이 계정 화면을 먼저 연다 — 손님도 달리는
 *   자동 주행의 다시 시작만 문 없이). 랭킹 화면은 결과 화면이 이력에 남아 닫으면(Esc) 돌아온다 — 게임을 메뉴로 돌리지 않아 결과 판·순위 줄 그대로.
 *   결과 판이 뜨거나 사라지면 L 칸을 고친다.
 */
export const results: ScreenRender = (ctx) => (ctx.on.raceKind?.() === 'challenge' ? challengeResults(ctx) : raceResults(ctx));

/** 두 종류가 같이 쓰는 행동 셋과 그 키. tail = 그 뒤의 L 칸, onTail = L 키(받았으면 true). */
function screen(ctx: MenuContext, kind: RaceKind, tail: () => Prompt[], onTail: (e: KeyboardEvent) => boolean): { handle: ScreenHandle; redraw(): void } {
  const restart = (): void => ctx.restart(), change = (): void => ctx.toSetup(kind), leave = (): void => ctx.toMenu();
  const actionOf = (code: string): (() => void) | undefined => (isRetryCode(code) ? restart : code === 'KeyM' ? change : code === 'Escape' ? leave : undefined);
  const actions: readonly Prompt[] = [
    { keys: [retryKeyLabel()], label: RETRY_LABEL, action: restart },
    { keys: ['M'], label: '트랙·차 바꾸기', action: change },
    { keys: ['Esc'], label: '메뉴로', action: leave },
  ];
  const prompts = (): Prompt[] => [...actions, ...tail()];
  const openedAt = performance.now();
  ctx.on.resultActions?.(actions);
  return {
    handle: {
      prompts: prompts(),
      onKey(e) {
        if (onTail(e)) return true;
        const act = actionOf(e.code);
        if (!act) return false;
        // 누른 때로 잰다: 화면이 멈칫한 사이 누른 Esc는 늦게 온다
        const deaf = act === leave && e.timeStamp - openedAt < ESC_DEAF_MS;
        if (!e.repeat && !deaf) act();
        return true;
      },
    },
    redraw: () => ctx.setPrompts(prompts()),
  };
}

function raceResults(ctx: MenuContext): ScreenHandle {
  const { handle, redraw } = screen(ctx, 'race', () => loginPrompt(ctx), (e) => loginKey(ctx, e));
  let guest = isGuest(ctx.on);
  const off = ctx.on.online?.account.subscribe(() => {
    if (isGuest(ctx.on) === guest) return;
    guest = !guest;
    redraw();
  });
  return { ...handle, dispose: () => off?.() };
}

function challengeResults(ctx: MenuContext): ScreenHandle {
  const online = ctx.on.online;
  /** L 랭킹이 볼 코스: 결과 판이 있고 게임이 이 판의 코스를 알 때만. */
  const course = (): BoardCourse | undefined => (online?.resultShown() ? online.challengeCourse() : undefined);
  const { handle, redraw } = screen(ctx, 'challenge', () => boardPrompt(ctx, course), (e) => boardKey(ctx, e, course));
  let shown = course() !== undefined;
  // 결과 판이 뜨거나 사라지면 L 칸만 고친다(같으면 그대로).
  const off = online?.onResult(() => {
    const on = course() !== undefined;
    if (on === shown) return;
    shown = on;
    redraw();
  });
  return { ...handle, dispose: () => off?.() };
}
