import { h } from './dom';

/** 조작 안내 한 칸: 키캡(들) + 하는 일. action이 있으면 눌러도 되는 버튼이 된다(마우스 사용자용). */
export interface Prompt {
  keys: readonly string[];
  label: string;
  action?: () => void;
}

/** 조작 안내 줄의 지문(키 + 이름 — action은 보지 않는다): 같은 줄을 다시 걸지 않으려고 견준다. */
export function promptsKey(prompts: readonly Prompt[]): string {
  return prompts.map((p) => `${p.keys.join('')}${p.label}`).join('|');
}

/** 키캡 하나. */
export function keycap(parent: Element, key: string): HTMLElement {
  return h('kbd', 'k-key', parent, key);
}

/**
 * 조작 안내 줄: 그 화면에서 쓸 수 있는 키만 키캡 모양으로 왼쪽부터 늘어놓는다. 모든 화면 같은 자리.
 * 버튼은 방향키 포커스 대상이 아니다(각자 키가 있다).
 */
export class PromptBar {
  readonly el: HTMLElement;
  private shown: readonly Prompt[] = [];

  constructor(parent: Element, cls = '') {
    this.el = h('div', `k-prompts ${cls}`.trim(), parent);
    this.el.setAttribute('role', 'group');
    this.el.setAttribute('aria-label', '조작 안내');
  }

  /** 같은 줄을 다시 그린다(이름이 바뀌었을 때 — 전체 화면을 켜고 끔). */
  refresh(): void {
    this.set(this.shown);
  }

  set(prompts: readonly Prompt[]): void {
    this.shown = prompts;
    this.el.replaceChildren();
    for (const p of prompts) {
      const item = p.action ? h('button', 'k-prompt', this.el) : h('span', 'k-prompt', this.el);
      if (item instanceof HTMLButtonElement) {
        item.type = 'button';
        item.tabIndex = -1;
        item.addEventListener('click', p.action!);
      }
      const keys = h('span', 'k-prompt__keys', item);
      for (const k of p.keys) keycap(keys, k);
      h('span', 'k-prompt__label', item, p.label);
    }
  }
}
