import { CAR_THUMB } from '../../../data/carThumbs';
import type { CarClass, CarSpec } from '../../../sim/vehicle/types';
import { h } from '../../kit/dom';
import { focusable } from '../../kit/parts';
import { carPicture, type CarPicture } from '../carPicture';
import { carGroups } from '../model';
import { isLowest, isOverCap } from '../../online/classLimit';
import { type StripView, OFF_LIMITS, carLabel, clampStripOffset, stripEdges, stripOffset } from './garageModel';

/**
 * 차 고르기 아래의 썸네일 띠: 차 옆모습이 등급(B → A → S) 순서로 한 줄에 선다. 그림은 저마다 고른 색이다(carPicture).
 * 모든 썸네일이 같은 크기·같은 접지선이라 차 크기 차이가 그대로 보인다. 띠가 화면보다 길면 보고 있는 차가 보이게 민다.
 *
 * 포커스 대상(`.k-f`)은 차 이름표다. 그림은 이름표 위로 솟아 있어(이름표의 자식) 그림에 올려도 포커스가 가고,
 * 흰 판은 이름표 밑에만 깔린다(흰 차가 흰 판에 묻히지 않는다). 판은 띠와 함께 밀리도록 띠 안에 둔다.
 *
 * 표시: `.is-selected` 보고 있는 차(또렷하게) · `.is-owned` 지금 타는 차(점) · 묶음의 `.is-current` 보고 있는 차의 등급 ·
 * `.is-off` 친구 방에서 고를 수 없는 등급(흐리게 — 숨기지 않는다: 지금 타는 차가 그 안에 있으면 통째로 사라져 고장으로 보인다).
 *
 * 접근성: 띠 전체가 radiogroup, 차 이름표가 radio(aria-checked = 보고 있는 차) — 레이스 설정·설정의 세그먼트와 같다.
 * 등급 틀은 역할이 없고(radio가 radiogroup 바로 밑에 온다) 등급은 차 이름에 넣어 읽어 준다. 등급 이름표(마우스로 누르는
 * 지름길)는 보조 기술에서 숨긴다 — radiogroup 안에는 radio만 있어야 하고, 같은 일은 Q/E(조작 안내 줄에 적혀 있다)가 한다.
 */
export interface CarStripOptions {
  cars: readonly CarSpec[];
  /** 보는 동안 고를 수 있는 등급이 바뀔 수 있다(친구 방): 이름표가 「고를 수 없음」이 되어도 차들이 밀리지 않게 그 폭을 미리 비워 둔다. */
  limits: boolean;
  /** 차 이름표가 눌렸을 때(마우스 클릭, 방향키로 옮김, 올려 둔 차에서 Enter): 그 차를 본다. */
  onPick(index: number): void;
  /** 등급 이름표를 눌렀을 때. */
  onClass(carClass: CarClass): void;
}

export interface CarStrip {
  el: HTMLElement;
  /** 차 번호 순서의 이름표 버튼. */
  buttons: readonly HTMLButtonElement[];
  /** 보고 있는 차·타는 차 표시와 고를 수 없는 등급(cap = 방의 등급 상한, null = 제한 없음)을 고치고, 보고 있는 차가 보이게 띠를 민다. */
  mark(viewing: number, owned: number, cap: CarClass | null): void;
  /** 그림을 차마다 고른 색으로(바뀐 것만 다시 그린다). */
  paint(paintOf: (index: number) => number | undefined): void;
  dispose(): void;
}

/** 포커스한 칸 옆으로 더 보이는 폭(칸 폭 비율): 옆 차가 반쯤 걸쳐 보인다. */
const PEEK = 0.5;

export function carStrip(parent: Element, opts: CarStripOptions): CarStrip {
  const el = h('div', 'mn-strip k-enter', parent);
  el.setAttribute('role', 'radiogroup');
  el.setAttribute('aria-label', '차 고르기');
  el.style.setProperty('--thumb-ratio', String(CAR_THUMB.width / CAR_THUMB.height));
  el.style.setProperty('--thumb-ground', String(CAR_THUMB.groundY / CAR_THUMB.height));

  const track = h('div', 'mn-strip__track', el);
  track.dataset.plateHost = '';
  // 묶음: 밖(색상 줄)에서 들어오면 보고 있던 차로, 방향키로 옮기면 바로 그 차를 본다.
  track.dataset.navGroup = '';
  track.dataset.navAuto = '';

  const buttons: HTMLButtonElement[] = [];
  const pictures: CarPicture[] = [];
  const groups = new Map<CarClass, HTMLElement>();
  /** 등급 이름표의 아랫줄(「등급」, 고를 수 없으면 「고를 수 없음」). */
  const subs = new Map<CarClass, { el: HTMLElement; text: string }>();
  for (const g of carGroups(opts.cars)) {
    if (g.cars.length === 0) continue;
    const group = h('div', 'mn-strip__group', track);
    group.dataset.class = g.carClass;
    groups.set(g.carClass, group);
    // 등급 이름표: 각자 키(Q/E)가 있어 방향키 포커스 대상이 아니고, 보조 기술에는 보이지 않는다(누르면 포커스는 그 등급의 첫 차로 간다).
    const tag = h('button', 'mn-strip__tag', group);
    tag.type = 'button';
    tag.tabIndex = -1;
    tag.setAttribute('aria-hidden', 'true');
    h('span', 'mn-strip__letter k-wide', tag, g.carClass);
    const sub = h('span', 'mn-strip__sub', tag);
    if (opts.limits && !isLowest(g.carClass)) sub.dataset.longest = OFF_LIMITS;
    subs.set(g.carClass, { el: sub, text: g.label.slice(g.carClass.length) });
    tag.addEventListener('click', () => opts.onClass(g.carClass));
    const row = h('div', 'mn-strip__cars', group);
    for (const { index, car } of g.cars) {
      const b = focusable(row, 'mn-strip__car', '', () => opts.onPick(index));
      b.setAttribute('role', 'radio');
      b.dataset.car = car.id;
      // 장식이다(이름은 버튼이 읽어 준다). 그림이 없는 차면 글자만 남는다.
      pictures[index] = carPicture(b, 'mn-strip__img');
      pictures[index].el.setAttribute('aria-hidden', 'true');
      h('span', 'mn-strip__name', b, car.model);
      buttons[index] = b;
    }
  }

  let viewing = -1;
  let offset = 0;

  const view = (): StripView => {
    const cell = buttons[0]?.offsetWidth ?? 0;
    return { viewport: el.clientWidth, content: track.scrollWidth, peek: parseFloat(getComputedStyle(track).paddingLeft) + cell * PEEK };
  };

  const apply = (next: number, v: StripView, instant: boolean): void => {
    offset = next;
    if (instant) {
      // 미끄러지지 않고 그 자리에: 전환을 끄고 놓은 뒤 다시 켠다.
      track.style.transition = 'none';
      track.style.setProperty('--x', `${-offset}px`);
      void track.offsetWidth;
      track.style.transition = '';
    } else {
      track.style.setProperty('--x', `${-offset}px`);
    }
    const more = stripEdges(offset, v);
    el.dataset.more = more.left ? (more.right ? 'both' : 'left') : more.right ? 'right' : 'none';
  };

  /** 보고 있는 차가 보이게 민다. */
  const reveal = (instant: boolean): void => {
    const b = buttons[viewing];
    const v = view();
    if (!b || v.viewport === 0) return;
    const start = b.getBoundingClientRect().left - track.getBoundingClientRect().left;
    apply(stripOffset(offset, { start, end: start + b.offsetWidth }, v), v, instant);
  };

  // 휠·트랙패드로도 민다(마우스 사용자). 포커스는 건드리지 않는다.
  const onWheel = (e: WheelEvent): void => {
    const v = view();
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    const next = clampStripOffset(offset + delta, v);
    if (next === offset) return;
    e.preventDefault();
    apply(next, v, true);
  };
  el.addEventListener('wheel', onWheel, { passive: false });

  // 창 크기가 바뀌면(칸 크기도 바뀐다) 그 자리에서 다시 맞춘다.
  const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => reveal(true));
  watch?.observe(el);

  return {
    el,
    buttons,
    mark(nextViewing, owned, cap) {
      const first = viewing < 0;
      viewing = nextViewing;
      buttons.forEach((b, i) => {
        const car = opts.cars[i]!;
        const on = i === viewing;
        b.classList.toggle('is-selected', on);
        b.classList.toggle('is-owned', i === owned);
        b.setAttribute('aria-checked', String(on));
        b.setAttribute('aria-label', carLabel(car, i === owned, cap));
      });
      const current = opts.cars[viewing]?.carClass;
      for (const [carClass, group] of groups) {
        const off = isOverCap(cap, carClass), sub = subs.get(carClass)!;
        group.classList.toggle('is-current', carClass === current);
        group.classList.toggle('is-off', off);
        sub.el.textContent = off ? OFF_LIMITS : sub.text;
      }
      reveal(first);
    },
    paint(paintOf) {
      pictures.forEach((p, i) => p.set(opts.cars[i]!.id, paintOf(i)));
    },
    dispose() {
      watch?.disconnect();
      el.removeEventListener('wheel', onWheel);
    },
  };
}
