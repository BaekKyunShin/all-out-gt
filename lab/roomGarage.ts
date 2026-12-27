import '../src/ui/styles/fonts';
import '../src/ui/styles/global.css';
import './leaderboard.css';
import plateRs from './plates/room-garage-rs.jpg';
import plateSvj from './plates/room-garage-svj.jpg';
import { CARS } from '../src/data/cars';
import { SaveStore } from '../src/save/store';
import type { CarClass } from '../src/sim/vehicle/types';
import { Menu, type MenuHandlers } from '../src/ui/menu/Menu';
import { CLASS_ORDER } from '../src/ui/menu/model';
import './roomGarage.css';

/*
 * 등급이 정해진 방의 차고 시안(대기실의 「A 등급 이하 차 고르기」 · 「차 바꾸기」). 화면은 게임의 차고(Menu의 garage) 그대로 띄우고,
 * 그 위에서 고를 수 없는 등급만 손본다 — 숨기지 않고 흐리게 둔다:
 *  - 지금 타는 차가 그 안에 있다. 통째로 사라지면 고장으로 보인다.
 *  - 둘러보기와 바꾸기가 나뉜 화면이라 둘러보는 것은 그대로 되고, 「이 차로 바꾸기」 자리에 까닭 한 줄이 온다. 「이 방에서는」이 없으면 잠긴(사야 하는) 차로 읽힌다.
 * 열면 고를 수 있는 가장 빠른 등급의 마지막 차가 떠 있어 Enter 한 번이면 된다.
 *
 * 주소: /lab/roomGarage.html?class=a|b   방의 차 등급(A 이하가 기본)
 *       &view=<차 id>                    처음에 둘러볼 차
 * 뒤 장면(3D 차)은 911 GT3 RS와 SVJ 두 장뿐이다 — 다른 차를 둘러보면 앞의 장면이 남는다.
 */

const params = new URLSearchParams(location.search);
const top: CarClass = params.get('class') === 'b' ? 'B' : 'A';
const WHY = top === 'B' ? '이 방에서는 B 등급 차만 고를 수 있습니다.' : '이 방에서는 A 등급 이하 차만 고를 수 있습니다.';
const OFF = '고를 수 없음';
const BACK = '대기실로';
const PLATES: Readonly<Record<string, string>> = { 'porsche-911-gt3-rs': plateRs, 'lamborghini-aventador-svj': plateSvj };
const barred = (c: CarClass): boolean => CLASS_ORDER.indexOf(c) > CLASS_ORDER.indexOf(top);

const uiRoot = document.querySelector<HTMLElement>('#ui-root')!;
const plate = document.querySelector<HTMLImageElement>('#lab-plate')!;
const noop = (): void => {};
const handlers: MenuHandlers = {
  preview: noop,
  start: noop,
  startChallenge: noop,
  restart: noop,
  backToMenu: noop,
  resume: noop,
  canPause: () => false,
  pause: noop,
  stage: noop,
  previewConditions: noop,
  previewTrack: noop,
};
const menu = new Menu(uiRoot, new SaveStore(null), handlers);
menu.show('garage');

const write = (el: Element | null | undefined, text: string): void => {
  if (el && el.textContent !== text) el.textContent = text;
};
const viewing = (): (typeof CARS)[number] => CARS.find((c) => c.id === uiRoot.querySelector<HTMLElement>('.mn-strip__car.is-selected')?.dataset.car)!;

/** 게임의 차고가 다시 쓴 것 위에 방의 규칙을 덧쓴다(같은 값이면 건드리지 않는다). */
function dress(): void {
  const screen = uiRoot.querySelector('.mn-screen--garage');
  if (!screen) return;
  for (const group of screen.querySelectorAll<HTMLElement>('.mn-strip__group')) {
    const off = barred(group.dataset.class as CarClass);
    group.classList.toggle('is-off', off);
    if (off) write(group.querySelector('.mn-strip__sub'), OFF);
  }
  const car = viewing();
  const off = barred(car.carClass);
  screen.classList.toggle('is-off-car', off);
  if (off) write(screen.querySelector('.mn-garage__state'), WHY);
  // 색상은 타고 갈 차에만 칠한다: 고를 수 없는 차면 타던 차여도 흐리게. 색 이름도 비운다.
  if (off) {
    screen.querySelector('.mn-garage__paints')?.classList.toggle('is-locked', true); // add()는 이미 있어도 변경으로 알려 아래 관찰이 끝없이 돈다
    write(screen.querySelector('.mn-garage__paint'), '');
  }
  write(screen.querySelector('.mn-garage__done .k-prompt__label'), BACK);
  for (const prompt of uiRoot.querySelectorAll<HTMLElement>('.mn-bar .k-prompt')) {
    const label = prompt.querySelector('.k-prompt__label');
    if (label?.textContent === '완료') write(label, BACK);
    prompt.hidden = off && ['Enter', '↑↓'].includes(prompt.querySelector('.k-prompt__keys')?.textContent ?? '');
    prompt.style.display = prompt.hidden ? 'none' : '';
  }
  const src = PLATES[car.id];
  if (src && plate.getAttribute('src') !== src) plate.src = src;
}

// 고를 수 없는 차에서 Enter · Space · ↑↓(색상)는 아무 일도 하지 않고, 차 띠의 Esc와 색상 줄의 Enter는 대기실로.
addEventListener(
  'keydown',
  (e) => {
    const select = e.code === 'Enter' || e.code === 'Space';
    const paint = ['ArrowUp', 'ArrowDown', 'KeyW', 'KeyS'].includes(e.code);
    const painting = uiRoot.querySelector('.mn-screen')!.classList.contains('is-painting');
    const off = barred(viewing().carClass), leaves = painting ? select : e.code === 'Escape';
    if (!leaves && !((select || paint) && off)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (leaves) location.assign(`./room.html?state=${top === 'B' ? 'hostClassB' : 'guestClass'}`);
  },
  true,
);

const first = params.get('view') ?? CARS.filter((c) => c.carClass === top).at(-1)!.id;
const cell = uiRoot.querySelector<HTMLButtonElement>(`.mn-strip__car[data-car="${first}"]`);
cell?.click();
cell?.focus();
plate.src = plateRs;
dress();
new MutationObserver(dress).observe(uiRoot, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
