import type { TimeOfDay, Weather } from '../../../data/conditions';
import type { TrackDef } from '../../../data/tracks/types';
import { h, svg } from '../../kit/dom';
import { TRACK_MAP_H, cells, segmented, trackHead, type Choice, type PickHandle } from '../../kit/parts';
import { TIME_CHOICES, WEATHER_CHOICES, type Cell } from '../model';
import { frame } from './common';
import { icon, type IconName } from './setupIcons';
import { trackAspect, trackFactCells, trackHeadData, trackMap, weatherEffect } from './setupModel';

/**
 * 레이스 설정 화면들(레이스 · 기록 도전 — setup.ts, 친구 방 — roomSetup.ts)이 같이 쓰는 틀과 줄.
 * 고른 값을 어디에 두고 무엇을 다시 그릴지는 화면의 일이다(onChange).
 */

/** 가로세로 비가 이보다 큰(옆으로 긴) 트랙의 지도는 격자 두 칸 폭을 쓴다. */
const WIDE_TRACK = 0.95;
/** 트랙 고르기 칸의 작은 지도. */
const TILE_W = 60;
const TILE_H = 42;

export interface SetupFrame {
  body: HTMLElement;
  /** 설정 줄들의 자리. */
  rows: HTMLElement;
  /** 줄 하나: 이름표 · 조작부 · (오른쪽) 거기서 나오는 값. */
  addRow(label: string): HTMLElement;
  /** 가는 줄로 덩어리를 나눈다. */
  addRule(): void;
  /** 트랙 카드(큰 지도 · 이름 · 수치)를 그 트랙으로. */
  drawTrack(track: TrackDef): void;
}

/** 제목 · 트랙 카드 · 설정 줄이 설 자리. 지도 칸의 폭은 아래 격자의 칸 수로 잡는다(setup.css) — 이름·수치의 왼쪽 끝이 격자의 칸 줄과 맞는다. */
export function setupFrame(root: HTMLElement, title: string): SetupFrame {
  const body = frame(root, title);
  body.classList.add('mn-setup');
  const addRule = (): void => void h('div', 'mn-setup__rule k-enter', body);
  const card = trackHead(body, { size: 'lg', cls: 'mn-setup__track k-enter' });
  const facts = cells(card.info, [], 'mn-setup__facts');
  addRule();
  const rows = h('div', 'mn-setup__rows', body);
  return {
    body,
    rows,
    addRow(label) {
      const el = h('div', 'mn-setup__row k-enter', rows);
      // 이름은 조작부(radiogroup)의 aria-label이 준다. 보이는 이름표는 읽어 주지 않는다.
      h('span', 'mn-setup__k', el, label).setAttribute('aria-hidden', 'true');
      return el;
    },
    addRule,
    drawTrack(track) {
      // 길이는 바로 아래 수치 칸에 있으니 영문 줄에는 이름만 둔다.
      card.set({ ...trackHeadData(track, TRACK_MAP_H.lg), sub: track.name.en });
      card.el.style.setProperty('--cols', trackAspect(track) > WIDE_TRACK ? '2' : '1');
      facts.set(trackFactCells(track));
    },
  };
}

/** 트랙 고르기: 작은 지도 칸. 이름은 읽어 주는 글과 마우스 도움말에만 있다(큰 이름은 위의 카드가 보인다). */
export function trackPick(row: Element, tracks: readonly TrackDef[], value: string, onChange: (id: string) => void): PickHandle<string> {
  const pick = segmented(row, { label: '트랙', cls: 'mn-setup__tracks', choices: tracks.map((t) => ({ value: t.id, label: t.name.ko })), value, onChange });
  pick.options.forEach((opt, i) => {
    const t = tracks[i]!;
    opt.textContent = '';
    opt.setAttribute('aria-label', t.name.ko);
    opt.title = t.name.ko;
    const art = svg('svg', { class: 'mn-setup__tilemap', viewBox: `0 0 ${TILE_W} ${TILE_H}`, 'aria-hidden': 'true' }, opt);
    svg('path', { d: trackMap(t, TILE_W, TILE_H, 6).d }, art);
  });
  return pick;
}

/** 세그먼트 칸마다 글자 앞에 아이콘을 붙인다(이름은 글자가 그대로 준다). */
function withIcons<T extends IconName>(pick: PickHandle<T>, choices: readonly Choice<T>[]): PickHandle<T> {
  pick.options.forEach((opt, i) => opt.prepend(icon(choices[i]!.value)));
  return pick;
}

export const timePick = (row: Element, value: TimeOfDay, onChange: (v: TimeOfDay) => void): PickHandle<TimeOfDay> =>
  withIcons(segmented(row, { label: '시간대', cls: 'mn-setup__cond', choices: TIME_CHOICES, value, onChange }), TIME_CHOICES);

export const weatherPick = (row: Element, value: Weather, onChange: (v: Weather) => void): PickHandle<Weather> =>
  withIcons(segmented(row, { label: '날씨', cls: 'mn-setup__cond', choices: WEATHER_CHOICES, value, onChange }), WEATHER_CHOICES);

/** 날씨가 주행에 주는 영향 한 줄: 노면 · "접지력" + 그 막대 + 값(막대는 제 이름 뒤에 온다). 돌려준 함수로 값을 그린다. */
export function effectLine(weatherRow: Element): (weather: Weather, time: TimeOfDay) => void {
  const el = h('div', 'mn-setup__effect', weatherRow);
  el.setAttribute('aria-live', 'polite');
  const text = h('span', 'mn-setup__effect-t', el);
  const bar = h('span', 'mn-setup__grip', el);
  bar.setAttribute('aria-hidden', 'true');
  const fill = h('span', 'mn-setup__gripfill', bar);
  const value = h('span', 'mn-setup__effect-v', el);
  return (weather, time) => {
    const e = weatherEffect(weather, time);
    fill.style.setProperty('--v', String(e.grip));
    text.textContent = `${e.surface} · 접지력 `;
    value.textContent = e.gripValue;
    value.className = `mn-setup__effect-v${e.reduced ? ' k-num is-reduced' : ''}`;
  };
}

/** 숫자만 크게 보이는 고르기: 단위는 화면에서 숨기고 이름(읽어 주는 글자)에만 남긴다 — "3" + "랩". */
export function numberPick(row: Element, opts: { label: string; unit: string; choices: readonly Choice<number>[]; value: number; onChange(v: number): void; cls?: string }): PickHandle<number> {
  const { unit, cls = '', ...rest } = opts;
  const pick = segmented(row, { ...rest, cls: `mn-setup__nums ${cls}`.trim() });
  pick.options.forEach((opt, i) => {
    opt.textContent = '';
    h('span', 'mn-setup__n', opt, String(opts.choices[i]!.value));
    h('span', 'mn-setup__sr', opt, unit);
  });
  return pick;
}

/** 줄 오른쪽 끝의 수치(그 값에서 나온다). 돌려준 함수로 값을 그린다. */
export function asideCell(row: Element): (cell: Cell) => void {
  const el = h('div', 'mn-setup__aside', row);
  const k = h('span', 'mn-setup__aside-k', el), v = h('span', 'mn-setup__aside-v k-num', el);
  return (cell) => {
    k.textContent = cell.k;
    v.textContent = cell.v;
  };
}
