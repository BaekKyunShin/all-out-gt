import './hold-note.css';
import { HOLD_NOTE, type HoldNoteKind } from '../copy';
import { TextSlot, h } from './dom';

/**
 * 기록 도전 출발 전 신호등을 붙잡은 동안(Game — 1초 넘게)의 한 줄: HUD 신호등 판(.hud-lights — 붙잡는 동안은 숨는다) 자리에 같은 판으로.
 * 글자는 무엇을 기다리는지(HOLD_NOTE — 내 기록 · 상대 기록). 빠른 답에는 뜨지 않고, 풀리면 사라진다. Hud가 들고(setHoldNote) 메뉴·연출에서 HUD와 같이 숨는다.
 * 글자는 옅게 숨쉰다(hold-note.css — 길게 붙잡아도 멈춘 것처럼 보이지 않게). 판은 그대로.
 */
export class HoldNote {
  private readonly root: HTMLElement;
  private readonly text: TextSlot;

  constructor(parent: HTMLElement) {
    this.root = h('div', 'hud-hold hud-panel', parent);
    this.text = new TextSlot(h('span', 'hud-hold__text', this.root));
    this.text.set(HOLD_NOTE.mine);
    this.root.setAttribute('role', 'status');
    this.root.hidden = true;
  }

  /** 보이거나 숨긴다. 보일 때 글자는 kind(기본 내 기록). 같은 값이면 DOM을 건드리지 않는다. */
  set(shown: boolean, kind: HoldNoteKind = 'mine'): void {
    if (shown) this.text.set(HOLD_NOTE[kind]);
    if (this.root.hidden === !shown) return;
    this.root.hidden = !shown;
  }
}
