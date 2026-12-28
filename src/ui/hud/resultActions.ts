import './resultActions.css';
import { keycap, promptsKey, type Prompt } from '../kit/promptBar';
import { h } from './dom';

/** 단추 줄(판의 마지막 자식 — 다른 줄을 나중에 넣을 때는 이 앞에). */
export const RESULT_ACTIONS = '.hud-acts';

/**
 * 결과 판(레이스 결과표 · 기록 도전 결과 판) 맨 아래에 다음 할 일을 단추로 놓는다. 무엇을 놓을지는 메뉴의 결과 화면이 정한다
 * (MenuHandlers.resultActions) — 키는 메뉴가 듣고, 이 단추는 눈에 띄게 하고 마우스로도 누르게 한다(방향키 포커스 대상이 아니다).
 * 같은 단추를 다시 놓으면 그대로 둔다: 결과 위에 연 계정 카드가 닫힐 때 다시 떠오르지 않게.
 */
export function drawResultActions(panel: HTMLElement, actions: readonly Prompt[]): void {
  const old = panel.querySelector<HTMLElement>(RESULT_ACTIONS);
  const key = promptsKey(actions);
  if (old?.dataset.key === key) return;
  old?.remove();
  const row = h('div', RESULT_ACTIONS.slice(1), panel);
  row.dataset.key = key;
  for (const { keys, label, action } of actions) {
    const button = h('button', 'hud-acts__btn', row);
    button.type = 'button';
    button.tabIndex = -1;
    if (action) button.addEventListener('click', action);
    for (const k of keys) keycap(button, k);
    h('span', '', button, label);
  }
}
