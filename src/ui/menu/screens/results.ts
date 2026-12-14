import type { BoardCourse } from '../../../online/api';
import { retryKeyLabel } from '../../kit/platform';
import type { Prompt } from '../../kit/promptBar';
import type { MenuContext, ScreenHandle, ScreenRender } from '../types';
import { boardKey, boardPrompt, isGuest, loginKey, loginPrompt } from './common';

/**
 * 결과: 결과표는 HUD가 그린다. 여기서는 그 뒤의 행동만 — 조작 안내 줄에 R 다시 시작 · M 메뉴로(눌러도 된다).
 * Enter·Space는 쓰지 않는다(결승 직후 누르고 있던 주행 키로 잘못 넘어가지 않게).
 * 손님 레이스(로그인 전 — 기록이 남지 않는다, 결과표 아래 한 줄은 Game)면 「L 로그인」도: 계정 화면이 결과 화면 위에 열려 Esc나 로그인하면
 * 결과 화면으로 돌아온다(그 판은 기록하지 않는다 — 로그인하면 L이 사라지고, 한 줄은 App이 Game.refreshResultNote로 걷는다).
 * 보는 동안 로그인 상태가 바뀌면(다른 탭) L 칸을 고친다.
 *
 * 기록 도전(결과 판은 HUD의 작은 판)이면 ⌫ 다시 시작(맥 delete — 짧은 신호등부터, 주행 중 ⌫와 같은 길) · M 트랙·차 바꾸기
 * (기록 도전 설정으로). Enter·Esc·R은 아무 일도 하지 않는다 — 결승 직전 일시정지하려던 Esc로 튕겨 나가지 않게(설계 2-4).
 * 온라인 기록판이 있으면 결과 판이 있는 어떤 판이든 「L 랭킹」(이 판의 코스 — 결과 판이 아니라 게임의 기록 도전 설정에서 읽는다: 저장하지 못한 판에서도 맞게).
 * 기록 도전 결과는 로그인한 판이다(그사이 로그아웃했으면 메뉴의 로그인 문이 계정 화면을 먼저 연다 — 손님도 달리는 자동 주행의 다시 시작만 문 없이). 랭킹 화면은 결과 화면이 이력에 남아
 * 닫으면(Esc) 돌아온다 — 게임을 메뉴로 돌리지 않아 결과 판·순위 줄 그대로. 결과 판이 뜨거나 사라지면 조작 안내 줄을 고친다.
 */
export const results: ScreenRender = (ctx) => (ctx.on.raceKind?.() === 'challenge' ? challengeResults(ctx) : raceResults(ctx));

function raceResults(ctx: MenuContext): ScreenHandle {
  const prompts = (): Prompt[] => [
    { keys: ['R'], label: '다시 시작', action: () => ctx.restart() },
    { keys: ['M'], label: '메뉴로', action: () => ctx.toMenu() },
    ...loginPrompt(ctx),
  ];
  let guest = isGuest(ctx.on);
  const off = ctx.on.online?.account.subscribe(() => {
    if (isGuest(ctx.on) === guest) return;
    guest = !guest;
    ctx.setPrompts(prompts());
  });
  return {
    prompts: prompts(),
    onKey(e) {
      if (loginKey(ctx, e)) return true;
      if (e.code !== 'KeyR' && e.code !== 'KeyM') return false;
      if (e.repeat) return true;
      if (e.code === 'KeyR') ctx.restart();
      else ctx.toMenu();
      return true;
    },
    dispose() {
      off?.();
    },
  };
}

function challengeResults(ctx: MenuContext): ScreenHandle {
  const online = ctx.on.online;
  /** L 랭킹이 볼 코스: 결과 판이 있고 게임이 이 판의 코스를 알 때만. */
  const course = (): BoardCourse | undefined => (online?.resultShown() ? online.challengeCourse() : undefined);
  const prompts = (): Prompt[] => [
    { keys: [retryKeyLabel()], label: '다시 시작', action: () => ctx.restart() },
    { keys: ['M'], label: '트랙·차 바꾸기', action: () => ctx.toChallengeSetup() },
    ...boardPrompt(ctx, course),
  ];
  let shown = course() !== undefined;
  // 결과 판이 뜨거나 사라지면 L 칸만 고친다(같으면 그대로).
  const sync = (): void => {
    const on = course() !== undefined;
    if (on === shown) return;
    shown = on;
    ctx.setPrompts(prompts());
  };
  const off = online?.onResult(sync);
  return {
    prompts: prompts(),
    onKey(e) {
      if (boardKey(ctx, e, course)) return true;
      // Backspace는 공통 처리에서 뒤로 키라 여기서 먼저 받는다(뒤로 갈 곳이 없는 화면이기도 하다).
      if (e.code !== 'Backspace' && e.code !== 'KeyM') return false;
      if (e.repeat) return true;
      if (e.code === 'Backspace') ctx.restart();
      else ctx.toChallengeSetup();
      return true;
    },
    dispose() {
      off?.();
    },
  };
}
