import './placeMark.css';
import { h } from '../src/ui/hud/dom';

/**
 * 순위 표시 세 안(「P2 /4」의 P를 모르겠다 — 사용자 2026-12-23). 주소의 `mark`로 바꿔 본다: `hud.html?room=run&mark=wi`.
 *   wi = 「2위 /4」 · of = 「4명 중 2위」 · num = 「2 /4」 · 없으면 지금의 P
 * 주행 배지 · 결승 자막 · 결과표 머리는 모두 [P][숫자][/전체] 꼴이라 같은 함수가 셋을 바꾼다. 숫자의 크기 · 색 · 자리는 그대로다.
 */
const MARKS = ['wi', 'of', 'num'] as const;
const param = new URLSearchParams(location.search).get('mark');
const MARK = MARKS.find((m) => m === param);

/** row = [P][숫자][/전체]를 담은 줄. 여러 번 불러도 된다(배지는 프레임마다 — 사람 수만 바뀐다). */
export function markPlace(row: HTMLElement, total: number): void {
  if (!MARK) return;
  if (!row.dataset.mark) {
    row.dataset.mark = MARK;
    const p = row.querySelector<HTMLElement>(':scope > :is(.hud-pos__p, .cine-cap__p, .hud-results__p)')!;
    const of = row.querySelector<HTMLElement>(':scope > :is(.hud-pos__total, .cine-cap__of, .hud-results__of)')!;
    if (MARK !== 'num') {
      const unit = h('span', 'pm-unit');
      unit.textContent = '위';
      of.before(unit);
    }
    if (MARK === 'of') {
      const among = h('span', 'pm-among');
      among.append(h('b', 'hud-num'), '명 중');
      p.before(among);
      of.style.display = 'none';
    }
    p.remove();
  }
  const count = row.querySelector<HTMLElement>(':scope > .pm-among > b');
  if (count && count.textContent !== String(total)) count.textContent = String(total);
}
