import './placeMark.css';
import { h } from '../src/ui/hud/dom';

/**
 * 순위 표시 「2위 /4」(사용자 확정 2026-12-23 — 「P2 /4」의 P를 알아보기 어렵다). 지금 레이스의 부품이 그리는 [P][숫자][/전체]에서
 * P를 걷고 숫자 뒤에 「위」를 단다. 여러 번 불러도 된다(배지는 프레임마다).
 */
export function markPlace(row: HTMLElement): void {
  if (row.dataset.mark) return;
  row.dataset.mark = 'wi';
  row.querySelector(':scope > :is(.hud-pos__p, .cine-cap__p, .hud-results__p)')!.remove();
  const unit = h('span', 'pm-unit');
  unit.textContent = '위';
  row.querySelector(':scope > :is(.hud-pos__total, .cine-cap__of, .hud-results__of)')!.before(unit);
}
