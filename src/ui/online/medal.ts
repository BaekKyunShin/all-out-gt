import './medal.css';
import { h } from '../kit/dom';

/**
 * 순위 메달(사용자 결정 2026-12-13): 금·은·동 금속 원판 + 얇은 테. 전체 순위 표는 원판 안에 순위 숫자를 넣어 순위 자리에 두고,
 * 결과 판 순위 줄은 큰 순위 숫자 바로 앞에 숫자 없는 원판을 작게 둔다(큰 숫자가 바로 옆에 있어 원판 속 숫자는 겹말이 된다).
 * 이모지·기울임 없이 CSS 원판 하나(medal.css). 색만으로 구분하지 않는다 — 순위 숫자가 늘 함께 보인다.
 */
export type MedalPlace = 1 | 2 | 3;

const NAME: Readonly<Record<MedalPlace, string>> = { 1: '금메달', 2: '은메달', 3: '동메달' };

/** 메달 하나. number = 원판 안에 순위 숫자를 넣는다(전체 순위 표). 없으면 숫자 없는 원판(결과 판 — 옆에 큰 숫자). */
export function medal(parent: Element, place: MedalPlace, number = false): HTMLElement {
  const el = h('span', `ol-medal${number ? ' has-n' : ''}`, parent, number ? String(place) : undefined);
  el.dataset.place = String(place);
  if (number) el.setAttribute('aria-label', `${place}위 ${NAME[place]}`);
  else el.setAttribute('aria-hidden', 'true');
  return el;
}
