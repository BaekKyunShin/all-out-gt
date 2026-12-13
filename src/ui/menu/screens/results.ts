import { retryKeyLabel } from '../../kit/platform';
import type { Prompt } from '../../kit/promptBar';
import { resultLKey, type ResultLKey } from '../../online/rankLineModel';
import type { MenuContext, ScreenHandle, ScreenRender } from '../types';
import { BOARD_TEXT } from './leaderboardModel';

/**
 * 결과: 결과표는 HUD가 그린다. 여기서는 그 뒤의 행동만 — 조작 안내 줄에 R 다시 시작 · M 메뉴로(눌러도 된다).
 * Enter·Space는 쓰지 않는다(결승 직후 누르고 있던 주행 키로 잘못 넘어가지 않게).
 *
 * 기록 도전(결과 판은 HUD의 작은 판)이면 ⌫ 다시 시작(맥 delete — 짧은 신호등부터, 주행 중 ⌫와 같은 길) · M 트랙·차 바꾸기
 * (기록 도전 설정으로). Enter·Esc·R은 아무 일도 하지 않는다 — 결승 직전 일시정지하려던 Esc로 튕겨 나가지 않게(설계 2-4).
 * 온라인 기록판의 L(사용자 결정 2026-12-13 ③ — 규칙은 rankLineModel.resultLKey): 로그인 전이고 결과 판이 로그인을 권하는 판이면 「L 로그인」
 * (계정 화면), 로그인했으면 「L 전체 순위」(이 판의 코스 — 결과 판이 아니라 게임의 기록 도전 설정에서 읽는다: 저장하지 못한 판에서도 맞게).
 * 두 화면 다 결과 화면이 이력에 남아 닫으면(Esc) 돌아온다 — 게임을 메뉴로 돌리지 않아 결과 판·순위 줄 그대로.
 * 결과 판의 순위 상태·로그인 상태가 바뀌면 조작 안내 줄을 고친다.
 */
export const results: ScreenRender = (ctx) => (ctx.on.raceKind?.() === 'challenge' ? challengeResults(ctx) : raceResults(ctx));

function raceResults(ctx: MenuContext): ScreenHandle {
  return {
    prompts: [
      { keys: ['R'], label: '다시 시작', action: () => ctx.restart() },
      { keys: ['M'], label: '메뉴로', action: () => ctx.toMenu() },
    ],
    onKey(e) {
      if (e.code !== 'KeyR' && e.code !== 'KeyM') return false;
      if (e.repeat) return true;
      if (e.code === 'KeyR') ctx.restart();
      else ctx.toMenu();
      return true;
    },
  };
}

/** L 키가 하는 일마다 조작 안내 줄의 이름과 동작. */
type LAction = { label: string; run: () => void };

function challengeResults(ctx: MenuContext): ScreenHandle {
  const online = ctx.on.online;
  const L_ACTIONS: Record<Exclude<ResultLKey, null>, LAction> = {
    login: { label: '로그인', run: () => ctx.openAccount('login') },
    board: {
      label: BOARD_TEXT.open,
      run: () => {
        const course = online?.challengeCourse();
        if (course) ctx.openLeaderboard(course);
      },
    },
  };
  /** 지금 L이 하는 일(없으면 undefined — 온라인 기록판이 없거나 그 판에는 L이 없다 · 게임이 이 판의 코스를 모른다). */
  const lAction = (): LAction | undefined => {
    if (!online) return undefined;
    const r = online.result();
    const key = resultLKey(r?.state, r?.outcome, online.account.nickname !== undefined);
    if (key === 'board' && !online.challengeCourse()) return undefined;
    return key ? L_ACTIONS[key] : undefined;
  };
  const prompts = (l: LAction | undefined): Prompt[] => [
    { keys: [retryKeyLabel()], label: '다시 시작', action: () => ctx.restart() },
    { keys: ['M'], label: '트랙·차 바꾸기', action: () => ctx.toChallengeSetup() },
    ...(l ? [{ keys: ['L'], label: l.label, action: l.run }] : []),
  ];
  let shown = lAction();
  // 결과 판(로그인 안내 → 확인 중 → 순위)·로그인 상태(다른 탭)가 바뀌면 L 칸만 고친다(같으면 그대로).
  const sync = (): void => {
    const l = lAction();
    if (l === shown) return;
    shown = l;
    ctx.setPrompts(prompts(l));
  };
  const offs = online ? [online.onResult(sync), online.account.subscribe(sync)] : [];
  return {
    prompts: prompts(shown),
    onKey(e) {
      if (e.code === 'KeyL') {
        const l = lAction();
        if (!l) return false;
        if (!e.repeat) l.run();
        return true;
      }
      // Backspace는 공통 처리에서 뒤로 키라 여기서 먼저 받는다(뒤로 갈 곳이 없는 화면이기도 하다).
      if (e.code !== 'Backspace' && e.code !== 'KeyM') return false;
      if (e.repeat) return true;
      if (e.code === 'Backspace') ctx.restart();
      else ctx.toChallengeSetup();
      return true;
    },
    dispose() {
      for (const off of offs) off();
    },
  };
}
