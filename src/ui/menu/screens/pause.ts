import './pause.css';
import { PAUSE_HINTS } from '../../hud/ControlsHint';
import { h } from '../../kit/dom';
import { cells, menuList, panel } from '../../kit/parts';
import { retryKeyLabel } from '../../kit/platform';
import { keycap, type Prompt } from '../../kit/promptBar';
import type { ScreenRender } from '../types';
import { MOVE_V, SELECT, backPrompt, frame, fullscreenPrompt } from './common';
import { controlGroups, pressAction, raceCells, withRetry, type PauseAction } from './pauseModel';

interface Entry {
  action: PauseAction;
  label: string;
  /** 포커스했을 때 옆에 뜨는 한 줄. */
  hint: string;
  /** 한 번 눌러 확인을 기다릴 때: 옆에 뜨는 경고와 조작 안내 줄의 Enter 설명. */
  confirm?: { hint: string; prompt: string };
}

const RACE_ENTRIES: readonly Entry[] = [
  { action: 'resume', label: '계속하기', hint: '멈춘 자리에서 이어서' },
  {
    action: 'restart',
    label: '다시 시작',
    hint: '같은 조건으로 처음부터',
    confirm: { hint: '이 레이스의 기록은 남지 않습니다. 한 번 더 누르면 다시 시작합니다.', prompt: '레이스를 그만두고 다시 시작' },
  },
  {
    action: 'menu',
    label: '메뉴로',
    hint: '레이스를 끝내고 메인 메뉴로',
    confirm: { hint: '이 레이스의 기록은 남지 않습니다. 한 번 더 누르면 메뉴로 나갑니다.', prompt: '레이스를 그만두고 메뉴로' },
  },
];

/**
 * 기록 도전: 확인 단계가 없다(한 바퀴짜리라 버릴 진행이 적고, 다시 시작이 이 모드의 기본 동작이다 — 설계 2-3).
 * 낱말은 어디서나 같다: 「다시 시작」 「트랙·차 바꾸기」(메인의 「설정」과 헷갈리지 않게).
 */
const CHALLENGE_ENTRIES: readonly Entry[] = [
  { action: 'resume', label: '계속하기', hint: '멈춘 자리에서 이어서' },
  { action: 'restart', label: '다시 시작', hint: '신호등부터 바로 다시' },
  { action: 'setup', label: '트랙·차 바꾸기', hint: '기록 도전 설정으로' },
  { action: 'menu', label: '메뉴로', hint: '기록 도전을 끝내고 메인 메뉴로' },
];

/**
 * 일시정지: 왼쪽 아래 목록(계속하기 · 다시 시작 · 메뉴로 — 메인 목록과 같은 자리) + 그 밑의 지금 레이스 한 줄
 * (순위 · 랩 · 최고 랩) + 오른쪽 아래 조작 안내(키캡 격자). Esc로 바로 계속한다.
 *
 * 다시 시작·메뉴로는 진행 중인 레이스를 버린다. 이 화면에서는 주행 키(W·S·Space)가 그대로 이동·선택 키라
 * 잘못 누르기 쉬워서, 처음 누르면 그 자리에서 확인 상태가 되고 한 번 더 눌러야 실행한다. 다른 항목으로 옮기면 풀린다.
 *
 * 기록 도전(게임이 알려 주는 판의 종류)이면 목록은 계속하기 · 다시 시작 · 트랙·차 바꾸기 · 메뉴로(확인 없음),
 * ⌫(Backspace — 맥 delete)가 다시 시작이고 뒤로(계속하기)는 Esc만, 한 줄은 목표 · 차이(첫 판은 줄 없음).
 * ⌫ 다시 시작은 오른쪽 키 판에만 쓴다(목록에도 있어 아래 조작 안내 줄은 레이스와 같다).
 */
export const pause: ScreenRender = (ctx, root) => {
  const body = frame(root, '일시정지');
  body.classList.add('mn-pause');

  // 멈춘 순간의 판 요약: 게임이 알려 주지 않으면(레이스 밖) 한 줄을 만들지 않는다.
  const info = ctx.on.raceInfo?.();
  const challenge = info?.kind === 'challenge';
  const ENTRIES = challenge ? CHALLENGE_ENTRIES : RACE_ENTRIES;

  let armed: PauseAction | null = null;
  const run = (action: PauseAction): void => {
    if (action === 'resume') ctx.resume();
    else if (action === 'restart') ctx.restart();
    else if (action === 'setup') ctx.toChallengeSetup();
    else ctx.toMenu();
  };

  const list = menuList(
    h('nav', 'mn-pause__nav', body),
    ENTRIES.map((e) => ({ label: e.label, hint: e.hint, onSelect: () => press(e.action) })),
    { enter: true },
  );
  list.el.parentElement!.setAttribute('aria-label', '일시정지 메뉴');
  const hints = list.items.map((item) => item.querySelector<HTMLElement>('.k-item__hint')!);
  // 확인 상태를 화면 낭독기에도 알린다(옆 한 줄은 장식 취급이라 읽히지 않는다).
  const status = h('p', 'mn-pause__status', body);
  status.setAttribute('role', 'status');

  // 지금 레이스 한 줄: 멈춘 순간의 순위 · 랩 · 최고 랩(기록 도전이면 목표 · 차이, 첫 판은 칸이 없어 줄도 없다).
  const row = info ? raceCells(info) : [];
  if (row.length > 0) {
    const race = cells(body, row, 'mn-pause__race k-enter');
    race.el.setAttribute('role', 'group');
    race.el.setAttribute('aria-label', challenge ? '지금 기록 도전' : '지금 레이스');
    race.el.querySelectorAll('.k-cell__v').forEach((v, i) => {
      const cell = row[i];
      v.classList.add('k-num');
      v.classList.toggle('is-empty', cell?.empty === true);
      v.classList.toggle('is-ahead', cell?.tone === 'ahead');
      v.classList.toggle('is-behind', cell?.tone === 'behind');
    });
  }

  const basePrompts: readonly Prompt[] = [MOVE_V, SELECT, backPrompt(ctx, '계속하기'), ...fullscreenPrompt(ctx)];
  const setArmed = (next: PauseAction | null): void => {
    if (next === armed) return;
    armed = next;
    ENTRIES.forEach((e, i) => {
      const on = e.action === armed;
      list.items[i]!.classList.toggle('is-armed', on);
      hints[i]!.textContent = on && e.confirm ? e.confirm.hint : e.hint;
    });
    const entry = ENTRIES.find((e) => e.action === armed);
    status.textContent = entry?.confirm?.hint ?? '';
    ctx.setPrompts(
      entry?.confirm
        ? [{ keys: ['Enter'], label: entry.confirm.prompt }, { keys: ['↑', '↓'], label: '취소' }, backPrompt(ctx, '계속하기')]
        : basePrompts,
    );
  };
  function press(action: PauseAction): void {
    // 확인 단계가 없는 항목(계속하기, 기록 도전의 모든 항목)은 바로 한다.
    if (!ENTRIES.find((e) => e.action === action)?.confirm) {
      setArmed(null);
      run(action);
      return;
    }
    const result = pressAction(armed, action);
    // 확인 상태는 포커스한 항목에만 걸린다(포커스 없이 눌린 경우에도 그 항목으로 옮겨 둔다).
    if (result.armed) ctx.focus.focus(list.items[ENTRIES.findIndex((e) => e.action === result.armed)] ?? null);
    setArmed(result.armed);
    if (result.run) run(result.run);
  }

  // 확인을 기다리던 항목에서 포커스가 떠나면(방향키·마우스) 확인 상태를 푼다.
  const watch =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => {
          if (armed === null) return;
          const i = ENTRIES.findIndex((e) => e.action === armed);
          if (!list.items[i]?.classList.contains('is-focus')) setArmed(null);
        });
  watch?.observe(list.el, { subtree: true, attributes: true, attributeFilter: ['class'] });

  // 조작 안내: 주행 키(플레이어가 쓰는 키 전부). 개발 키는 개발 서버에서만 흐린 묶음으로 따로.
  const keys = panel(root, 'mn-pause__keys k-enter');
  keys.setAttribute('role', 'group');
  keys.setAttribute('aria-label', '조작');
  // 두 묶음이 한 격자를 같이 써서 키캡 줄과 설명 줄이 위아래로 맞는다. 키캡은 설명 쪽(오른쪽)으로 붙인다.
  const grid = h('div', 'mn-pause__grid', keys);
  // 기록 도전이면 ⌫ 다시 시작도 주행 키다(주행 중 조작 안내와 같다).
  const hintList = challenge ? withRetry(PAUSE_HINTS, retryKeyLabel()) : PAUSE_HINTS;
  for (const group of controlGroups(hintList, import.meta.env.DEV)) {
    const dev = group.id === 'dev' ? ' is-dev' : '';
    h('div', `mn-pause__head k-label${dev}`, grid, group.label);
    for (const hint of group.hints) {
      const caps = h('span', `mn-pause__caps${dev}`, grid);
      for (const k of hint.keys) keycap(caps, k);
      h('span', `mn-pause__what${dev}`, grid, hint.label);
    }
  }

  return {
    prompts: basePrompts,
    focus: list.items[0],
    onKey(e) {
      // 기록 도전: Backspace는 뒤로(계속하기)가 아니라 다시 시작이다. 꾹 누른 반복은 삼킨다(한 번에 한 번).
      if (!challenge || e.code !== 'Backspace') return false;
      if (!e.repeat) ctx.restart();
      return true;
    },
    dispose: () => watch?.disconnect(),
  };
};
