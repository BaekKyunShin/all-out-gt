import type { TimeOfDay, Weather } from '../../../data/conditions';
import type { TrackDef } from '../../../data/tracks/types';
import { h } from '../../kit/dom';
import { TRACK_MAP_H, cells, segmented, trackHead, type Choice, type PickHandle } from '../../kit/parts';
import { TIME_CHOICES, WEATHER_CHOICES, type Cell } from '../model';
import { frame } from './common';
import { icon, type IconName } from './setupIcons';
import { trackAspect, trackFactCells, trackHeadData, weatherEffect } from './setupModel';

/**
 * 레이스 설정 화면들(레이스 · 기록 도전 — setup.ts, 친구 방 — roomSetup.ts)이 같이 쓰는 틀과 줄.
 * 고른 값을 어디에 두고 무엇을 다시 그릴지는 화면의 일이다(onChange).
 */

/** 가로세로 비가 이보다 큰(옆으로 긴) 트랙의 지도는 격자 두 칸 폭을 쓴다. */
const WIDE_TRACK = 0.95;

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

/** 제목 · 트랙 카드 · 설정 줄이 설 자리(서킷 고르기는 trackPick이 카드 위에 세운다). 지도 칸의 폭은 아래 격자의 칸 수로 잡는다(setup.css) — 이름·수치의 왼쪽 끝이 격자의 칸 줄과 맞는다. */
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

/**
 * 서킷 고르기: 제목 바로 아래, 카드 위에 단의 폭을 다 쓰는 한 줄 — 고르면 그 아래 카드(큰 지도 · 이름 · 수치)가 바뀐다.
 * 칸마다 짧은 이름(「서킷」을 뺀 것 — 읽어 주는 이름은 정식 이름). 전에는 작은 윤곽선뿐이라 하나씩 골라 봐야 어느 트랙인지 알 수 있었다(2026-12-24).
 * 늘 한 줄이다: 둘째 줄이 생기면 ↓가 다음 항목이 아니라 그 줄의 서킷을 골라 버린다(서킷이 넷이 됐을 때 그랬다). 이름표도 두지 않는다 —
 * 바로 아래 카드에 서킷 이름이 크게 있고, 그 폭까지 써야 낮은 창에서도 이름 넷이 여유 있게 선다(setup.browser.test).
 */
export function trackPick(body: Element, tracks: readonly TrackDef[], value: string, onChange: (id: string) => void): PickHandle<string> {
  const line = h('div', 'mn-setup__circuits k-enter');
  body.prepend(line);
  const pick = segmented(line, { label: '트랙', cls: 'mn-setup__tracks', choices: tracks.map((t) => ({ value: t.id, label: t.name.ko.replace(/ 서킷$/, '') })), value, onChange });
  pick.options.forEach((opt, i) => opt.setAttribute('aria-label', tracks[i]!.name.ko));
  return pick;
}

/** 값을 고르는 자리(서킷 이름 · 설정 줄의 칸)에 있는가 — 버튼 줄이 아니라. 이 자리에서는 ←→가 값을 바꾼다. */
export const onValue = (el: Element | null): boolean => el?.closest('.mn-setup [data-nav-auto]') != null;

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
