import { h, svg } from './dom';

/**
 * 킷 부품 만들기 함수. 모양은 kit.css, 포커스 이동·흰 판은 focus.ts(FocusScope)가 맡는다.
 * 여기서 만든 포커스 가능한 부품은 모두 `button.k-f`라서 화면에 붙이기만 하면 방향키·마우스 올림·Enter가 된다.
 *
 * 예) 화면 모듈 안에서
 *   const list = menuList(root, [{ label: '설정', hint: '그래픽·소리', onSelect: () => ctx.go('settings') }], { enter: true });
 *   const row = field(body, '시간대', 'k-enter');
 *   segmented(row, { label: '시간대', choices: TIME_CHOICES, value: last.timeOfDay, onChange: (v) => … });
 *   const bar = statBar(card); bar.set({ label: '가속', value: 0.6, text: '3.6', unit: '초', delta: { better: true, text: '−0.6' }, base: 0.4 });
 *   const head = trackHead(card); head.set(trackHeadData(track, TRACK_MAP_H.sm)); // 지도 왼쪽 + 이름 + 영문·길이
 *   button(actions, '출발', () => ctx.startRace(), 'go');
 * 직접 만든 요소를 포커스 대상으로 넣으려면 focusable(parent, '내-클래스', 이름, onClick).
 */

/** 여러 값 중 하나를 고르는 부품(세그먼트·탭)에 넣는 선택지. */
export interface Choice<T> {
  value: T;
  label: string;
}

/** 이름표 + 값 한 칸. */
export interface Cell {
  k: string;
  v: string;
}

/** 포커스 가능한 맨 버튼(모양 없음). cls로 부품 클래스를 붙인다. */
export function focusable(parent: Element, cls: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', `k-f ${cls}`.trim(), parent, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** 버튼. variant 'go' = 주 행동(출발): 옅은 판 + 왼쪽 빨간 띠(화면에서 유일한 빨강), 포커스되면 흰 판이 받친다. */
export function button(parent: Element, label: string, onClick: () => void, variant?: 'go'): HTMLButtonElement {
  return focusable(parent, variant === 'go' ? 'k-btn k-btn--go' : 'k-btn', label, onClick);
}

export interface ListEntry {
  label: string;
  onSelect: () => void;
  /** 포커스됐을 때 판 오른쪽에 뜨는 한 줄 설명(접근성 이름에는 넣지 않는다). */
  hint?: string;
}

export interface ListOptions {
  /** 글자 크기: lg 40u(기본) · sm 28u · xs 20u. */
  size?: 'lg' | 'sm' | 'xs';
  /** 화면 진입 때 항목이 차례로 떠오른다. */
  enter?: boolean;
  cls?: string;
}

export interface ListHandle {
  el: HTMLElement;
  items: HTMLButtonElement[];
}

/** 상자 없는 글자 목록. 포커스된 항목 밑으로 흰 판이 미끄러져 온다(판은 글자 폭에 맞는다). */
export function menuList(parent: Element, entries: readonly ListEntry[], opts: ListOptions = {}): ListHandle {
  const size = opts.size && opts.size !== 'lg' ? ` k-list--${opts.size}` : '';
  const el = h('div', `k-list${size} ${opts.cls ?? ''}`.trim(), parent);
  const items = entries.map((e) => {
    const b = focusable(el, opts.enter ? 'k-item k-enter' : 'k-item', e.label, e.onSelect);
    if (e.hint) h('span', 'k-item__hint', b, e.hint).setAttribute('aria-hidden', 'true');
    return b;
  });
  return { el, items };
}

export interface PickOptions<T> {
  /** 묶음의 접근성 이름(예: "시간대"). */
  label: string;
  choices: readonly Choice<T>[];
  value: T;
  /** 값이 실제로 바뀌었을 때만 불린다. */
  onChange: (value: T) => void;
  cls?: string;
}

export interface PickHandle<T> {
  el: HTMLElement;
  options: HTMLButtonElement[];
  readonly value: T;
  /** 표시만 바꾼다(onChange를 부르지 않는다). */
  set(value: T): void;
}

function picker<T>(kind: 'seg' | 'tabs', parent: Element, opts: PickOptions<T>): PickHandle<T> {
  const tabs = kind === 'tabs';
  const el = h('div', `${tabs ? 'k-tabs' : 'k-seg'} ${opts.cls ?? ''}`.trim(), parent);
  el.setAttribute('role', tabs ? 'tablist' : 'radiogroup');
  el.setAttribute('aria-label', opts.label);
  // 묶음: 밖에서 들어오면 지금 값으로, 방향키로 안에서 옮기면 바로 고른다. 좌우 끝에서는 돌지 않고 멈춘다(모든 화면 공통).
  el.dataset.navGroup = '';
  el.dataset.navAuto = '';
  let value = opts.value;
  const options: HTMLButtonElement[] = [];
  const paint = (): void => {
    opts.choices.forEach((c, i) => {
      const on = c.value === value;
      const b = options[i]!;
      b.classList.toggle('is-selected', on);
      b.setAttribute(tabs ? 'aria-selected' : 'aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  };
  for (const c of opts.choices) {
    const b = focusable(el, tabs ? 'k-tab' : 'k-seg__opt', c.label, () => {
      if (c.value === value) return;
      value = c.value;
      paint();
      opts.onChange(c.value);
    });
    b.setAttribute('role', tabs ? 'tab' : 'radio');
    options.push(b);
  }
  paint();
  return {
    el,
    options,
    get value() {
      return value;
    },
    set(v: T) {
      value = v;
      paint();
    },
  };
}

/** 세그먼트 선택: 여러 값 중 하나. 고른 값은 밝은 글자 + 바닥의 흰 막대, 포커스는 흰 판. 모든 화면이 이 모양 하나를 쓴다. */
export function segmented<T>(parent: Element, opts: PickOptions<T>): PickHandle<T> {
  return picker('seg', parent, opts);
}

/** 탭: 고른 탭은 밑줄. */
export function tabs<T>(parent: Element, opts: PickOptions<T>): PickHandle<T> {
  return picker('tabs', parent, opts);
}

/** 이름표 + 조작부 한 줄. 돌려준 줄에 조작부(세그먼트 등)를 붙이고, hint는 그 아래 설명. */
export function field(parent: Element, label: string, cls = ''): HTMLElement {
  const row = h('div', `k-field ${cls}`.trim(), parent);
  h('span', 'k-field__k', row, label);
  return row;
}

export function fieldHint(row: Element, text: string): HTMLElement {
  return h('span', 'k-field__hint', row, text);
}

export interface StatData {
  label: string;
  /** 막대 길이 0~1. */
  value: number;
  /** 실제 수치와 단위. */
  text: string;
  unit: string;
  /** 비교 차이: 부호 붙은 수치("−0.6"). 단위는 붙이지 않고(수치 칸에 한 번만 찍는다), 좋음·나쁨은 색과 굵기로만 보여 준다(화살표 없음). */
  delta?: { better: boolean; text: string };
  /** 비교 기준의 막대 위치 0~1(눈금으로 표시). */
  base?: number;
}

export interface StatHandle {
  el: HTMLElement;
  set(data: StatData): void;
}

/** 스탯 막대 한 줄: 이름 · 헤어라인 막대 · 수치 + 단위(+ 비교 차이 "−0.6"). set()으로 값만 바꾼다. */
export function statBar(parent: Element, cls = ''): StatHandle {
  const el = h('div', `k-stat ${cls}`.trim(), parent);
  const k = h('span', 'k-stat__k', el);
  const bar = h('span', 'k-stat__bar', el);
  const fill = h('span', 'k-stat__fill', bar);
  const base = h('span', 'k-stat__base', bar);
  const v = h('span', 'k-stat__v', el);
  const n = h('span', 'k-stat__n k-num', v);
  const u = h('span', 'k-stat__u', v);
  const d = h('span', 'k-stat__d k-num', v);
  base.hidden = true;
  return {
    el,
    set(data) {
      k.textContent = data.label;
      fill.style.setProperty('--v', String(Math.min(1, Math.max(0, data.value))));
      n.textContent = data.text;
      u.textContent = data.unit;
      // 부호가 방향을 말한다(가속 −0.6 = 빨라짐). 화살표를 같이 쓰면 "▲ −0.6"처럼 서로 반대를 가리킨다.
      // 단위는 바로 옆 수치 칸에 있다: 차이에도 붙이면 "+45 km/h  345 km/h"로 한 줄에 두 번 찍힌다.
      d.textContent = data.delta?.text ?? '';
      d.className = `k-stat__d k-num${data.delta ? (data.delta.better ? ' is-better' : ' is-worse') : ''}`;
      base.hidden = data.base === undefined || !data.delta;
      if (data.base !== undefined) base.style.setProperty('--b', String(Math.min(1, Math.max(0, data.base))));
    },
  };
}

/** 패널: 흐린 유리 바탕 + 헤어라인. 안에 포커스 부품을 넣으면 `data-plate-host`를 붙인다(판이 패널 안에서 움직이게). */
export function panel(parent: Element, cls = ''): HTMLDivElement {
  return h('div', `k-panel ${cls}`.trim(), parent);
}

export interface CellsHandle {
  el: HTMLElement;
  set(list: readonly Cell[]): void;
}

/** 이름표 + 값 칸을 헤어라인으로 나눠 한 줄로. */
export function cells(parent: Element, list: readonly Cell[], cls = ''): CellsHandle {
  const el = h('div', `k-cells ${cls}`.trim(), parent);
  const set = (next: readonly Cell[]): void => {
    el.replaceChildren();
    for (const c of next) {
      const cell = h('div', 'k-cell', el);
      h('span', 'k-cell__k', cell, c.k);
      h('span', 'k-cell__v', cell, c.v);
    }
  };
  set(list);
  return { el, set };
}

/** 트랙 지도(SVG 좌표). 폭·높이·여백 안에 길(d)과 출발선·달리는 방향·코너 정점이 놓인다. */
export interface TrackMapData {
  width: number;
  height: number;
  /** 가장자리 여백(길은 이 안쪽에만 있다). */
  pad: number;
  /** 닫힌 길("M…L…Z"). 출발선에서 시작해 달리는 방향으로 이어진다. */
  d: string;
  start: { x: number; y: number };
  /** 출발선에서 달려 나가는 방향(단위 벡터). */
  heading: { x: number; y: number };
  /** 코너 정점들(큰 지도에만 찍는다). */
  apexes: readonly { x: number; y: number }[];
}

export interface TrackHeadData {
  /** 트랙 이름(한글). */
  name: string;
  /** 이름 아래 한 줄: "Neo City Circuit · 3.3 km". 없으면 그 줄이 없다(내 기록 — 그 자리에 차와 조건이 선다). */
  sub?: string;
  map: TrackMapData;
}

/** 트랙 머리 지도의 SVG 높이(크기별). 화면에 찍히는 높이는 kit.css의 `--track-map-h`가 정한다. */
export const TRACK_MAP_H = { sm: 60, lg: 150 } as const;

export interface TrackHeadOptions {
  /** sm = 요약 카드·목록(기본), lg = 트랙을 고르는 화면(노면·코너 정점까지 그린다). */
  size?: keyof typeof TRACK_MAP_H;
  cls?: string;
}

export interface TrackHeadHandle {
  el: HTMLElement;
  /** 이름·영문 줄이 들어 있는 단: 화면이 그 아래에 자기 내용(수치 칸 등)을 덧붙인다. */
  info: HTMLElement;
  /** 이름·영문 줄·지도를 채운다. 다시 부르면 지도를 새로 그린다. */
  set(data: TrackHeadData): void;
}

const n1 = (v: number): string => String(Math.round(v * 10) / 10 || 0);

/**
 * 트랙 머리: 지도(왼쪽) + 이름 + "영문 · 길이". 메인(다음 레이스)·기록·레이스 설정이 같이 쓰는 하나뿐인 모양이다.
 * 지도는 길 한 줄 + 출발선(길을 가로지르는 짧은 선)과 달리는 방향(화살촉). 선 굵기는 크기와 상관없이 같다.
 * set()을 다시 부르면 길이 새로 그려진다(그려지는 연출이 처음부터 다시 돈다).
 */
export function trackHead(parent: Element, opts: TrackHeadOptions = {}): TrackHeadHandle {
  const size = opts.size ?? 'sm';
  const el = h('div', `k-track k-track--${size} ${opts.cls ?? ''}`.trim(), parent);
  const map = svg('svg', { class: 'k-track__map', role: 'img' }, el);
  const info = h('div', 'k-track__info', el);
  const name = h('div', 'k-track__name', info);
  const sub = h('div', 'k-track__sub', info);
  // 출발선·화살촉 크기(SVG 좌표): 작은 지도에서도 읽히도록 지도 크기에 그대로 비례시키지 않는다.
  const tick = size === 'lg' ? 6.5 : 4.5;
  const arrow = size === 'lg' ? { tip: 15, back: 8.5, half: 4 } : { tip: 10.5, back: 6, half: 3 };
  // 화면에 찍힌 배율(SVG 한 칸의 px): 길을 그리는 연출이 이만큼의 점선으로 한 바퀴를 돈다(kit.css .k-track__road).
  const sized =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(([e]) => {
          const { width, height } = map.viewBox.baseVal;
          if (e && width > 0 && height > 0) map.style.setProperty('--k', String(Math.min(e.contentRect.width / width, e.contentRect.height / height)));
        });
  return {
    el,
    info,
    set(data) {
      const m = data.map;
      name.textContent = data.name;
      sub.textContent = data.sub ?? '';
      sub.hidden = !data.sub;
      map.setAttribute('viewBox', `0 0 ${m.width} ${m.height}`);
      map.setAttribute('aria-label', `${data.name} 지도`);
      map.style.setProperty('--ar', String(m.width / m.height));
      map.style.setProperty('--inset', String(m.pad / m.height));
      // 같은 크기로 다른 트랙이 들어와도 다시 잰다(첫 그림 전에 불린다)
      sized?.unobserve(map);
      sized?.observe(map);
      map.replaceChildren();
      if (size === 'lg') svg('path', { class: 'k-track__bed', d: m.d }, map);
      svg('path', { class: 'k-track__road', d: m.d, pathLength: 1 }, map);
      if (size === 'lg') for (const a of m.apexes) svg('circle', { class: 'k-track__apex', cx: n1(a.x), cy: n1(a.y), r: 2.1 }, map);
      // 출발선: 길을 가로지르는 짧은 선 + 그 앞의 화살촉(달리는 방향).
      const { start: s, heading: t } = m;
      const across = { x: -t.y, y: t.x };
      const mark = svg('g', { class: 'k-track__start' }, map);
      svg('path', { d: `M${n1(s.x - across.x * tick)} ${n1(s.y - across.y * tick)}L${n1(s.x + across.x * tick)} ${n1(s.y + across.y * tick)}` }, mark);
      const tip = { x: s.x + t.x * arrow.tip, y: s.y + t.y * arrow.tip };
      const back = { x: s.x + t.x * arrow.back, y: s.y + t.y * arrow.back };
      svg(
        'path',
        {
          class: 'k-track__arrow',
          d: `M${n1(back.x - across.x * arrow.half)} ${n1(back.y - across.y * arrow.half)}L${n1(tip.x)} ${n1(tip.y)}L${n1(back.x + across.x * arrow.half)} ${n1(back.y + across.y * arrow.half)}`,
        },
        mark,
      );
    },
  };
}

/** root 안 트랙 머리 지도의 이름(지도의 aria-label — 트랙마다 하나). 조용히 다시 그리기 전에 적어 두고 settleTrackMaps에 넘긴다(Menu). */
export function trackMapNames(root: Element): string[] {
  return [...root.querySelectorAll('.k-track__map')].map((map) => map.getAttribute('aria-label') ?? '');
}

/**
 * root 안 트랙 머리 지도 중 이미 보이던 것(names — 다시 그리기 전의 trackMapNames)을 그리기 연출 없이 다 그린 꼴로 둔다(조용히 다시 그린 화면 — Menu).
 * 처음 나타나는 지도는 그대로 그려진다. 지금 그린 길에만 붙어(.is-drawn) 다음 set()은 다시 그려진다.
 */
export function settleTrackMaps(root: Element, names: readonly string[]): void {
  const shown = new Set(names);
  for (const map of root.querySelectorAll('.k-track__map')) {
    if (shown.has(map.getAttribute('aria-label') ?? '')) for (const el of map.children) el.classList.add('is-drawn');
  }
}

/**
 * 받는 중의 값 자리(가짜 숫자·「없음」 대신 — 아직 모른다): 빈 막대(.k-skel)가 그 자리 값과 같은 글자 줄 안에 글자처럼 선다.
 * line = 값의 클래스(글자 크기·줄 높이가 같아 답이 와 값이 들어와도 칸 높이가 그대로), bar = 막대 크기 클래스(높이 --bar-h · 폭은 쓰는 쪽 CSS).
 * 읽어 주지 않는다(받는 중은 그 자리를 품은 쪽이 aria-busy로 알린다).
 */
export function skelText(parent: Element, line: string, bar: string): HTMLElement {
  const el = h('span', `${line} k-skelline`, parent);
  el.setAttribute('aria-hidden', 'true');
  h('span', `k-skel ${bar}`, el);
  return el;
}

/** 원형 색 견본. color가 null이면 "기본 색"(반반 무늬). */
export function swatch(parent: Element, name: string, color: string | null, onPick: () => void): HTMLButtonElement {
  const b = focusable(parent, 'k-swatch', '', onPick);
  b.dataset.plate = 'ring';
  b.setAttribute('aria-label', name);
  b.title = name;
  b.style.setProperty('--c', color ?? 'conic-gradient(#c9ccd1 0 50%, #5b6068 0 100%)');
  return b;
}

/** 화면 진입 순서: root 안의 `.k-enter`에 문서 순서대로 --i(0, 1, 2…)를 준다. 돌려주는 값은 개수. */
export function stagger(root: Element, start = 0): number {
  let i = start;
  for (const el of root.querySelectorAll<HTMLElement>('.k-enter')) el.style.setProperty('--i', String(i++));
  return i - start;
}
