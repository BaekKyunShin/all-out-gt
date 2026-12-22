import '../../online/aiChip.css';
import { carThumbUrl } from '../../../data/carThumbs';
import { h, svg } from '../../kit/dom';
import { focusable } from '../../kit/parts';
import { keycap } from '../../kit/promptBar';
import { LOBBY_TEXT, type LobbyFocus, type LobbyRow } from '../../online/roomModel';

/** 대기실 목록의 줄: [닉네임 · 우승 n번] [차 · 등급 칩] [상태]. 무엇을 쓸지는 LobbyRow가 다 정한다. */

/** 값이 달라졌을 때만 그리는 함수로 만든다: 방의 소식마다 화면을 통째로 다시 그리지 않아 포커스 · 전환 · 읽던 자리가 남는다. */
export function painter<T>(draw: (value: T) => void): (value: T) => void {
  let was: string | undefined;
  return (value) => {
    const now = JSON.stringify(value);
    if (now === was) return;
    was = now;
    draw(value);
  };
}

/** 보이거나 감춘다. 감춘 적이 있으면 다시 나올 때 화면 진입 연출을 되풀이하지 않는다. */
export function show(el: HTMLElement, on: boolean): void {
  if (!on) el.classList.remove('k-enter');
  el.hidden = !on;
}

export function check(parent: Element): SVGElement {
  const mark = svg('svg', { viewBox: '0 0 16 16', class: 'rm-check', 'aria-hidden': 'true' }, parent);
  svg('path', { d: 'M3 8.5 6.5 12 13 4.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, mark);
  return mark;
}

/** 방장 표시: 금색 왕관. */
export function crown(parent: Element): void {
  const mark = svg('svg', { viewBox: '0 0 16 16', class: 'rm-crown', 'aria-hidden': 'true' }, parent);
  svg('path', { d: 'M2.6 13h10.8M2.9 10.9h10.2l1.2-6.1-3.5 2.3L8 3 5.2 7.1 1.7 4.8z', fill: 'currentColor', stroke: 'currentColor', 'stroke-width': 1.1, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, mark);
}

/** 숫자와 말이 섞인 짧은 글: 숫자만 숫자 글꼴로(「우승 2번」 · 「2/2랩」). */
function mixedNum(parent: Element, before: string, num: string, after: string): void {
  if (before) h('span', '', parent, before);
  h('span', 'k-num', parent, num);
  h('span', '', parent, after);
}

interface SeatEl {
  item: HTMLElement;
  /** 누를 수 있는 줄인가(button). 달라지면 줄을 새로 만든다. */
  pressable: boolean;
  row: HTMLElement;
  draw(row: LobbyRow): void;
}

function seatEl(row: LobbyRow, press: (key: LobbyFocus) => void): SeatEl {
  const item = h('div', 'rm-seats__item');
  item.setAttribute('role', 'listitem');
  const pressable = row.act !== null;
  const el = pressable ? focusable(item, 'rm-seat', '', () => press(row.key)) : h('div', 'rm-seat', item);
  el.dataset.key = row.key;
  const who = h('span', 'rm-seat__who', el), ride = h('span', 'rm-seat__ride', el), state = h('span', 'rm-seat__state', el);
  const chip = pressable ? h('span', 'rm-seat__act', el) : null;
  chip?.setAttribute('aria-hidden', 'true');

  const drawWho = painter(({ ai, nick, wins, color }: Pick<LobbyRow, 'ai' | 'nick' | 'wins' | 'color'>) => {
    who.replaceChildren();
    who.classList.toggle('has-color', color !== null);
    if (color !== null) who.style.setProperty('--seat', color);
    if (ai) h('span', 'rm-ai', who, 'AI');
    h('span', 'rm-seat__nick', who, nick);
    if (wins !== null) mixedNum(h('span', 'rm-seat__wins', who), '우승', String(wins), '번');
  });
  const drawRide = painter(({ carId, carName, carClass }: Pick<LobbyRow, 'carId' | 'carName' | 'carClass'>) => {
    ride.replaceChildren();
    if (carName !== null) {
      const thumb = h('img', 'rm-seat__car', ride);
      thumb.src = carThumbUrl(carId);
      thumb.alt = carName;
    }
    if (carClass !== null) h('span', 'rm-cls', ride, carClass);
  });
  const drawState = painter(({ state: now, text, lap }: Pick<LobbyRow, 'state' | 'text' | 'lap'>) => {
    state.replaceChildren();
    state.className = `rm-seat__state${now === null ? '' : ` is-${now}`}`;
    if (lap !== null) return mixedNum(state, '', lap, '랩');
    if (now === 'ready') check(state);
    if (now === 'host') crown(state);
    if (text) h('span', '', state, text);
  });
  const drawAct = painter(({ nick, act, armed }: Pick<LobbyRow, 'nick' | 'act' | 'armed'>) => {
    if (!chip || act === null) return;
    el.setAttribute('aria-label', armed ? `${nick} ${LOBBY_TEXT.kick.join(' ')}` : `${nick} ${act}`);
    chip.replaceChildren();
    if (armed) LOBBY_TEXT.kick.forEach((line, i) => h('span', i === 0 ? 'rm-seat__warn' : '', chip, line));
    else {
      keycap(chip, 'Enter');
      h('span', '', chip, act);
    }
  });
  return {
    item, pressable, row: el,
    draw(r) {
      for (const [cls, on] of Object.entries({ 'is-me': r.me, 'is-ai': r.ai, 'is-dim': !r.lit, 'is-armed': r.armed, 'is-called': r.called })) el.classList.toggle(cls, on);
      drawWho({ ai: r.ai, nick: r.nick, wins: r.wins, color: r.color });
      drawRide({ carId: r.carId, carName: r.carName, carClass: r.carClass });
      drawState({ state: r.state, text: r.text, lap: r.lap });
      drawAct({ nick: r.nick, act: r.act, armed: r.armed });
    },
  };
}

/** 목록. 사람은 선수 번호로 알아보고, 바뀐 줄만 고친다. */
export function seatList(parent: Element, press: (key: LobbyFocus) => void): { draw(rows: readonly LobbyRow[], solo: boolean): void; row(key: string): HTMLElement | undefined } {
  const list = h('div', 'rm-seats', parent);
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', '방에 있는 사람');
  const seats = new Map<string, SeatEl>();
  let first = true;
  return {
    draw(rows, solo) {
      list.classList.toggle('is-alone', solo);
      list.classList.toggle('is-many', rows.length > 5);
      const now = new Map(rows.map((r) => [r.key as string, r]));
      for (const [key, seat] of seats) {
        const r = now.get(key);
        if (r && seat.pressable === (r.act !== null)) continue;
        seat.item.remove();
        seats.delete(key);
      }
      rows.forEach((r, i) => {
        let seat = seats.get(r.key);
        if (!seat) {
          seats.set(r.key, (seat = seatEl(r, press)));
          if (first) seat.item.classList.add('k-enter');
        }
        seat.draw(r);
        if (list.children[i] !== seat.item) list.insertBefore(seat.item, list.children[i] ?? null);
      });
      first = false;
    },
    row: (key) => seats.get(key)?.row,
  };
}
