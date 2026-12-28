import './pause.css';
import { PAUSE_HINTS } from '../../hud/ControlsHint';
import { h } from '../../kit/dom';
import { dirFromCode } from '../../kit/focusNav';
import { cells, menuList, panel } from '../../kit/parts';
import { isRetryCode, retryKeyLabel } from '../../kit/platform';
import { keycap, type Prompt } from '../../kit/promptBar';
import { VOLUME_CHOICES } from '../model';
import type { MenuContext, ScreenRender } from '../types';
import { MOVE_V, SELECT, backPrompt, frame, fullscreenPrompt } from './common';
import { controlGroups, pressAction, raceCells, volumeIndex, volumeStep, withRetry, type PauseAction } from './pauseModel';

interface Entry {
  /** volume = 소리 크기(누르는 항목이 아니라 그 자리에서 ←→로 바꾸는 값). */
  action: PauseAction | 'volume';
  label: string;
  /** 포커스했을 때 옆에 뜨는 한 줄(소리 크기는 한 줄 대신 네 단계 — volumeRow). */
  hint?: string;
  /** 한 번 눌러 확인을 기다릴 때: 옆에 뜨는 경고(두 문장을 두 줄로 — 좁은 창에서도 오른쪽 조작 안내에 닿지 않게)와 조작 안내 줄의 Enter 설명. */
  confirm?: { hint: string; prompt: string };
}

/** 달리다 소리를 줄이려고 레이스를 버리지 않게 한다(사용자 결정 2026-12-24). 그래픽·주행 보조·계정은 메인의 「설정」에만 있다. */
const VOLUME_ENTRY: Entry = { action: 'volume', label: '소리 크기' };

const RACE_ENTRIES: readonly Entry[] = [
  { action: 'resume', label: '계속하기', hint: '멈춘 자리에서 이어서' },
  {
    action: 'restart',
    label: '다시 시작',
    hint: '같은 조건으로 처음부터',
    confirm: { hint: '이 레이스 기록은 남지 않습니다.\n한 번 더 누르면 다시 시작합니다.', prompt: '레이스를 그만두고 다시 시작' },
  },
  {
    action: 'setup',
    label: '트랙·차 바꾸기',
    hint: '레이스 설정으로',
    confirm: { hint: '이 레이스 기록은 남지 않습니다.\n한 번 더 누르면 바꾸러 갑니다.', prompt: '그만두고 트랙·차 바꾸기' },
  },
  VOLUME_ENTRY,
  {
    action: 'menu',
    label: '메뉴로',
    hint: '레이스를 끝내고 메인 메뉴로',
    confirm: { hint: '이 레이스 기록은 남지 않습니다.\n한 번 더 누르면 메뉴로 나갑니다.', prompt: '레이스를 그만두고 메뉴로' },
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
  VOLUME_ENTRY,
  { action: 'menu', label: '메뉴로', hint: '기록 도전을 끝내고 메인 메뉴로' },
];

/**
 * 일시정지: 왼쪽 아래 목록(계속하기 · 다시 시작 · 트랙·차 바꾸기 · 소리 크기 · 메뉴로 — 메인 목록과 같은 자리) + 그 밑의 지금 레이스 한 줄
 * (순위 · 랩 · 최고 랩) + 오른쪽 아래 조작 안내(키캡 격자). Esc로 바로 계속한다.
 *
 * 다시 시작·트랙·차 바꾸기·메뉴로는 진행 중인 레이스를 버린다. 이 화면에서는 주행 키(W·S·Space)가 그대로 이동·선택 키라
 * 잘못 누르기 쉬워서, 처음 누르면 그 자리에서 확인 상태가 되고 한 번 더 눌러야 실행한다. 다른 항목으로 옮기면 풀린다.
 *
 * 소리 크기는 설정 화면과 같은 네 단계를 그 자리에서 ←→(마우스는 값 누르기)로 바꾼다. 바로 저장되고 게임이 따라 적용한다(settingsLink).
 *
 * 기록 도전(게임이 알려 주는 판의 종류)이면 같은 목록에 확인이 없고, ⌫(맥 delete)가 다시 시작이고, 한 줄은 목표 · 차이(첫 판은 줄 없음).
 * 뒤로(계속하기)는 어느 쪽이든 Esc만: 레이스에서 ⌫는 아무 일도 하지 않는다 — 결과 화면에서 「다시 시작」인 키가 여기서만 「계속하기」이면 헷갈린다.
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
    else if (action === 'setup') ctx.toSetup(challenge ? 'challenge' : 'race');
    else ctx.toMenu();
  };

  const list = menuList(
    h('nav', 'mn-pause__nav', body),
    ENTRIES.map((e) => ({ label: e.label, hint: e.hint, onSelect: () => press(e.action) })),
    { enter: true },
  );
  list.el.parentElement!.setAttribute('aria-label', '일시정지 메뉴');
  const volumeItem = list.items[ENTRIES.indexOf(VOLUME_ENTRY)]!;
  const stepVolume = volumeRow(ctx, volumeItem);
  // 확인 상태를 화면 낭독기에도 알린다(옆 한 줄은 장식 취급이라 읽히지 않는다).
  const status = h('p', 'mn-pause__status k-sr', body);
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
  // 소리 크기에서는 Enter가 하는 일이 없다: 「선택」 대신 ←→(설정 화면과 같은 말). 확인 상태처럼 전체 화면 칸은 뺀다(좁은 창에서 오른쪽 판에 닿는다).
  const volumePrompts: readonly Prompt[] = [MOVE_V, { keys: ['←', '→'], label: '값 바꾸기' }, backPrompt(ctx, '계속하기')];
  let shown = basePrompts;
  /** 조작 안내 줄을 지금 항목에 맞춘다(확인 상태 → 소리 크기 → 그 밖). 바뀔 때만. */
  const drawPrompts = (): void => {
    const confirm = ENTRIES.find((e) => e.action === armed)?.confirm;
    const next = confirm
      ? [{ keys: ['Enter'], label: confirm.prompt }, { keys: ['↑', '↓'], label: '취소' }, backPrompt(ctx, '계속하기')]
      : volumeItem.classList.contains('is-focus')
        ? volumePrompts
        : basePrompts;
    if (next === shown) return;
    shown = next;
    ctx.setPrompts(next);
  };
  const setArmed = (next: PauseAction | null): void => {
    if (next === armed) return;
    armed = next;
    ENTRIES.forEach((e, i) => {
      if (!e.confirm) return;
      const on = e.action === armed;
      list.items[i]!.classList.toggle('is-armed', on);
      list.items[i]!.querySelector('.k-item__hint')!.textContent = on ? e.confirm.hint : e.hint!;
    });
    status.textContent = ENTRIES.find((e) => e.action === armed)?.confirm?.hint ?? '';
    drawPrompts();
  };
  function press(action: Entry['action']): void {
    // 소리 크기는 누르는 항목이 아니다(값은 ←→나 값 누르기로 바꾼다 — 설정 화면의 Enter와 같다).
    if (action === 'volume') return;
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

  // 확인을 기다리던 항목에서 포커스가 떠나면(방향키·마우스) 확인 상태를 풀고, 조작 안내 줄을 새 항목에 맞춘다.
  const watch =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => {
          const i = ENTRIES.findIndex((e) => e.action === armed);
          if (armed !== null && !list.items[i]?.classList.contains('is-focus')) setArmed(null);
          else drawPrompts();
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
      const dir = dirFromCode(e.code);
      if (ctx.focus.current === volumeItem && (dir === 'left' || dir === 'right')) {
        stepVolume(dir === 'left' ? -1 : 1);
        return true;
      }
      // ⌫는 뒤로(계속하기)가 아니다: 기록 도전에서는 다시 시작(꾹 누른 반복은 삼킨다 — 한 번에 한 번), 레이스에서는 아무 일도 없다.
      if (!isRetryCode(e.code)) return false;
      if (challenge && !e.repeat) ctx.restart();
      return true;
    },
    dispose: () => watch?.disconnect(),
  };
};

/**
 * 소리 크기 항목: 옆 한 줄 자리에 설정 화면과 같은 네 단계(고른 값 = 밝은 글자 + 흰 막대). 화면 낭독기에는 조절 막대로 읽힌다.
 * 돌려주는 함수로 한 단계씩 옮긴다(←→). 마우스는 값을 바로 누른다.
 */
function volumeRow(ctx: MenuContext, item: HTMLElement): (dir: -1 | 1) => void {
  const row = h('span', 'k-item__hint mn-pause__vol', item);
  row.setAttribute('aria-hidden', 'true');
  const steps = VOLUME_CHOICES.map((c) => {
    const step = h('span', 'mn-pause__step', row, c.label);
    step.addEventListener('click', () => set(c.value));
    return step;
  });
  item.setAttribute('role', 'slider');
  item.setAttribute('aria-label', VOLUME_ENTRY.label);
  item.setAttribute('aria-valuemin', '0');
  item.setAttribute('aria-valuemax', String(steps.length - 1));
  const draw = (): void => {
    const at = volumeIndex(ctx.save.data.settings.volume);
    steps.forEach((step, i) => step.classList.toggle('is-on', i === at));
    item.setAttribute('aria-valuenow', String(at));
    item.setAttribute('aria-valuetext', VOLUME_CHOICES[at]!.label);
  };
  function set(volume: number): void {
    ctx.save.update((d) => (d.settings.volume = volume));
    draw();
  }
  draw();
  return (dir) => set(volumeStep(ctx.save.data.settings.volume, dir));
}
