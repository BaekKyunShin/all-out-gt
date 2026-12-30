import '../../online/aiChip.css';
import { h } from '../../kit/dom';
import { focusable } from '../../kit/parts';
import { keycap } from '../../kit/promptBar';
import { check, crown } from '../../online/roomMarks';
import { LOBBY_TEXT, rowLabel, type LobbyFocus, type LobbyRow } from '../../online/roomModel';
import { carPicture, type CarPicture } from '../carPicture';
import { painter } from './common';

/** 대기실 목록의 줄: [닉네임 · 우승 n번] [차 · 등급 칩] [상태]. 무엇을 쓸지는 LobbyRow가 다 정한다. */

/** 보이거나 감춘다. 감춘 적이 있으면 다시 나올 때 화면 진입 연출을 되풀이하지 않는다. */
export function show(el: HTMLElement, on: boolean): void {
  if (!on) el.classList.remove('k-enter');
  el.hidden = !on;
}

/** 숫자와 말이 섞인 짧은 글: 숫자만 숫자 글꼴로(「우승 2번」 · 「2/2랩」). */
function mixedNum(parent: Element, before: string, num: string, after: string): void {
  if (before) h('span', '', parent, before);
  h('span', 'k-num', parent, num);
  h('span', '', parent, after);
}

/** 우승 숫자가 올라가는 시간 · 화면이 처음 뜰 때 줄이 다 떠오르기를 기다리는 시간(ms). */
const RAISE_MS = 460, RAISE_WAIT = 700;

/** 우승이 늘었다: 옛 숫자가 위로 빠지고 새 숫자가 아래에서 올라온다. 첫 우승이면 말이 통째로 떠오른다. */
function raise(wins: HTMLElement, was: number, delay: number): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const timing: KeyframeAnimationOptions = { duration: RAISE_MS, delay, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)', fill: 'both' };
  const from = { opacity: 0, transform: 'translateY(70%)' }, still = { opacity: 1, transform: 'none' };
  if (was === 0) return void wins.animate([from, still], { ...timing, fill: 'backwards' });
  const num = wins.querySelector('.k-num')!, text = num.textContent;
  num.replaceChildren();
  const old = h('span', 'rm-seat__was', num);
  old.dataset.wins = String(was); // 글로 두면 두 숫자가 이어 읽힌다
  old.animate([still, { opacity: 0, transform: 'translateY(-70%)' }], timing).onfinish = () => num.replaceChildren(text);
  h('span', '', num, text).animate([from, still], timing);
}

interface SeatEl {
  item: HTMLElement;
  /** 누를 수 있는 줄인가(button). 달라지면 줄을 새로 만든다. */
  pressable: boolean;
  row: HTMLElement;
  draw(row: LobbyRow): void;
  /** 우승이 was번에서 지금 횟수로 늘었다. */
  raise(was: number, delay: number): void;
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
  let picture: CarPicture | undefined;
  const drawRide = painter(({ carId, carName, carClass, paint }: Pick<LobbyRow, 'carId' | 'carName' | 'carClass' | 'paint'>) => {
    ride.querySelector('.rm-cls')?.remove();
    if (carName === null) {
      picture?.el.remove();
      picture = undefined;
    } else {
      // 차나 색만 바뀌면 같은 그림을 고친다: 새 그림이 다 될 때까지 앞 그림이 남는다
      if (!picture) {
        picture = carPicture(ride, 'rm-seat__car');
        picture.el.setAttribute('role', 'img');
      }
      picture.el.setAttribute('aria-label', carName);
      picture.set(carId, paint ?? undefined);
    }
    if (carClass !== null) h('span', 'rm-cls', ride, carClass);
  });
  const drawState = painter(({ state: now, host, text, lap }: Pick<LobbyRow, 'state' | 'host' | 'text' | 'lap'>) => {
    state.replaceChildren();
    state.className = `rm-seat__state${now === null ? '' : ` is-${now}`}`;
    if (host) crown(state, now !== 'host');
    if (lap !== null) return mixedNum(h('span', '', state), '', lap, '랩');
    if (now === 'ready') check(state);
    if (text) h('span', '', state, text);
  });
  const drawAct = painter(({ label, act, armed }: Pick<LobbyRow, 'act' | 'armed'> & { label: string }) => {
    if (!chip || act === null) return;
    el.setAttribute('aria-label', label);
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
      drawRide({ carId: r.carId, carName: r.carName, carClass: r.carClass, paint: r.paint });
      drawState({ state: r.state, host: r.host, text: r.text, lap: r.lap });
      drawAct({ label: rowLabel(r), act: r.act, armed: r.armed });
    },
    raise: (was, delay) => raise(who.querySelector('.rm-seat__wins')!, was, delay),
  };
}

/** 목록. 사람은 선수 번호로 알아보고, 바뀐 줄만 고친다. */
export function seatList(parent: Element, press: (key: LobbyFocus) => void): { draw(rows: readonly LobbyRow[], solo: boolean, won: ReadonlyMap<string, number>): void; row(key: string): HTMLElement | undefined } {
  const list = h('div', 'rm-seats', parent);
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', '방에 있는 사람');
  const seats = new Map<string, SeatEl>();
  let first = true;
  return {
    draw(rows, solo, won) {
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
        const was = won.get(r.key);
        if (was !== undefined) seat.raise(was, first ? RAISE_WAIT : 0);
        if (list.children[i] !== seat.item) list.insertBefore(seat.item, list.children[i] ?? null);
      });
      first = false;
    },
    row: (key) => seats.get(key)?.row,
  };
}
