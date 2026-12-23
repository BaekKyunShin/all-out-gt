import { HiddenSlot, TextSlot, h } from './dom';
import type { HudState } from './types';

/**
 * 오른쪽 위 순위 「1위 /8」. 순위가 없으면(기록 도전, 친구 방에서 완주하지 못함) 숨긴다 — 안에 붙은 추월 팝업도 함께 걷힌다.
 * 순위가 바뀌면 숫자가 굴러 바뀌고 판이 번쩍인다(오르면 초록, 내리면 빨강).
 */
export class PositionBadge {
  /** 배지 요소(추월 팝업이 이 안에 붙어 배지 왼쪽에 뜬다). */
  readonly root: HTMLDivElement;
  private readonly hidden: HiddenSlot;
  private readonly flash: HTMLElement;
  private readonly valueEl: HTMLSpanElement;
  private readonly value: TextSlot;
  private readonly total: TextSlot;
  private last: number | undefined;

  constructor(parent: HTMLElement) {
    const root = h('div', 'hud-pos hud-panel', parent);
    this.root = root;
    root.hidden = true;
    this.hidden = new HiddenSlot(root);
    this.flash = h('i', 'hud-pos__flash', root);
    this.valueEl = h('span', 'hud-pos__value hud-wide', root);
    this.value = new TextSlot(this.valueEl);
    h('span', 'hud-pos__unit', root, '위');
    this.total = new TextSlot(h('span', 'hud-pos__total hud-num', root));
  }

  /** quiet = 내가 해낸 것이 아닌 바뀜(친구가 나갔다): 숫자만 굴리고 번쩍이지 않는다. out = 친구 방에서 내가 완주하지 못했다. */
  update(s: HudState, quiet = false, out = false): void {
    const p = out ? undefined : s.position;
    this.hidden.set(p === undefined);
    if (p === undefined) {
      this.last = undefined;
      return;
    }
    this.value.set(String(p));
    this.total.set(s.totalCars === undefined ? '' : `/${s.totalCars}`);
    if (this.last !== undefined && p !== this.last) this.roll(p < this.last ? 'up' : 'down', quiet);
    this.last = p;
  }

  private roll(trend: 'up' | 'down', quiet: boolean): void {
    this.root.dataset.trend = trend;
    if (!quiet) this.flash.animate([{ opacity: 0.8 }, { opacity: 0 }], { duration: 900, easing: 'ease-out' });
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // 오르면 새 숫자가 아래에서 올라오고, 내리면 위에서 내려온다.
    const from = trend === 'up' ? '55%' : '-55%';
    this.valueEl.animate(
      [
        { transform: `translateY(${from}) scale(1.15)`, opacity: 0 },
        { transform: 'translateY(0) scale(1)', opacity: 1 },
      ],
      { duration: 380, easing: 'cubic-bezier(.2,.9,.25,1)' },
    );
  }
}
