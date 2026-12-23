import { svg } from '../kit/dom';

/** 방의 표시 두 가지. 대기실 목록과 차 위 이름표가 같은 그림을 쓴다. */

/** 준비 완료 · 다 됐다: ✓. */
export function check(parent: Element): SVGElement {
  const mark = svg('svg', { viewBox: '0 0 16 16', class: 'rm-check', 'aria-hidden': 'true' }, parent);
  svg('path', { d: 'M3 8.5 6.5 12 13 4.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, mark);
  return mark;
}

/** 방장 표시: 금색 왕관. alone = 옆에 「방장」이라는 말이 없다(화면 읽기 도구에는 왕관이 말한다). */
export function crown(parent: Element, alone = false): void {
  const mark = svg('svg', { viewBox: '0 0 16 16', class: 'rm-crown', ...(alone ? { role: 'img', 'aria-label': '방장' } : { 'aria-hidden': 'true' }) }, parent);
  svg('path', { d: 'M2.6 13h10.8M2.9 10.9h10.2l1.2-6.1-3.5 2.3L8 3 5.2 7.1 1.7 4.8z', fill: 'currentColor', stroke: 'currentColor', 'stroke-width': 1.1, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, mark);
}
