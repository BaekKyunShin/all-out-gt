import '../src/ui/styles/fonts';
import '../src/ui/styles/global.css';
import '../src/ui/kit/tokens.css';
import '../src/ui/kit/kit.css';
import '../src/ui/menu/menu.css';
import '../src/ui/menu/screens/setup.css';
import './leaderboard.css';
import './roomSetup.css';
import plateClassHost from './plates/room-trio-class-host.jpg';
import plateNight from './plates/room-trio-night.jpg';
import plateRain from './plates/room-trio-rain.jpg';
import plateTrio from './plates/room-trio.jpg';
import type { TimeOfDay, Weather } from '../src/data/conditions';
import { h, svg } from '../src/ui/kit/dom';
import { FocusScope } from '../src/ui/kit/focus';
import { dirFromCode } from '../src/ui/kit/focusNav';
import { TRACK_MAP_H, button, cells, segmented, stagger, trackHead, type Choice, type PickHandle } from '../src/ui/kit/parts';
import { PromptBar } from '../src/ui/kit/promptBar';
import { TIME_CHOICES, WEATHER_CHOICES } from '../src/ui/menu/model';
import { MOVE_V, frame } from '../src/ui/menu/screens/common';
import { icon, type IconName } from '../src/ui/menu/screens/setupIcons';
import { distanceCell, selectableTracks, trackAspect, trackFactCells, trackFacts, trackHeadData, trackMap, weatherEffect } from '../src/ui/menu/screens/setupModel';

/*
 * 친구 방의 「레이스 설정」 시안(방장만 연다 — 설계 docs/plans/2026-12-22-friend-rooms-design.md 2-2). 기존 레이스 설정 화면의 틀 · 줄 · 부품 그대로이고
 * 다른 것은 넷이다: 랩은 1~5 · 「상대 차」 대신 「차 등급」 · 내 차 줄과 최고 랩이 없다(차는 대기실의 「차 바꾸기」) · 주 버튼은 「대기실로」.
 * 고르는 대로 바로 모두에게 적용된다(취소가 없다) — Enter도 Esc도 대기실로 돌아간다.
 * 여는 까닭이 「바꾸기」라 처음 포커스는 출발 버튼이 아니라 맨 윗줄(트랙)이다.
 *
 * 주소: /lab/roomSetup.html?class=a|b   차 등급(없으면 제한 없음)
 *       &touch=off      친구 차를 통과(없으면 부딪힘 — 2-b, docs/plans/2026-12-23-car-contact-design.md)
 *       &focus=track|tod|weather|laps|class|touch|go   처음 포커스
 * 뒤 장면은 찍어 둔 네 장뿐이라(노을 · 노을에 준비가 풀린 뒤 · 밤 · 낮 비) 다른 조건을 고르면 노을이 남는다.
 */

type Limit = 'none' | 'a' | 'b';
const LIMITS: readonly Choice<Limit>[] = [
  { value: 'none', label: '제한 없음' },
  { value: 'a', label: 'A 이하' },
  { value: 'b', label: 'B만' },
];
/** 고른 것의 결과 한 문장. 등급이 무엇인지(빠르기 순서)도 여기서 안다. */
const LIMIT_SAYS: Readonly<Record<Limit, string>> = {
  none: '차는 S, A, B 순으로 빠릅니다.',
  a: '가장 빠른 S 등급 차는 고를 수 없습니다.',
  b: '모두 B 등급 차로 달립니다.',
};
/** 친구 차와 부딪히나(2-b). AI 차와는 늘 부딪힌다. */
const TOUCH: readonly Choice<boolean>[] = [
  { value: true, label: '부딪힘' },
  { value: false, label: '통과' },
];
const LAPS: readonly Choice<number>[] = [1, 2, 3, 4, 5].map((value) => ({ value, label: `${value}랩` }));

const params = new URLSearchParams(location.search);
const root = h('div', 'mn k-root', document.querySelector<HTMLElement>('#ui-root')!);
const plate = document.querySelector<HTMLImageElement>('#lab-plate')!;
const view = h('section', 'mn-screen mn-screen--setup', root);
const bar = new PromptBar(root, 'mn-bar');
const focus = new FocusScope(root);
root.dataset.screen = 'setup';

const tracks = selectableTracks();
let track = tracks[0]!;
let laps = 2;
let tod: TimeOfDay = 'sunset';
let weather: Weather = 'clear';
const asked = params.get('class');
let touch = params.get('touch') !== 'off';
let limit: Limit = asked === 'a' || asked === 'b' ? asked : 'none';

const body = frame(view, '레이스 설정');
body.classList.add('mn-setup');
const card = trackHead(body, { size: 'lg', cls: 'mn-setup__track k-enter' });
const facts = cells(card.info, [], 'mn-setup__facts');
h('div', 'mn-setup__rule k-enter', body);

const rows = h('div', 'mn-setup__rows', body);
const addRow = (label: string): HTMLElement => {
  const el = h('div', 'mn-setup__row k-enter', rows);
  h('span', 'mn-setup__k', el, label).setAttribute('aria-hidden', 'true');
  return el;
};
function withIcons<T extends IconName>(pick: PickHandle<T>, choices: readonly Choice<T>[]): PickHandle<T> {
  pick.options.forEach((opt, i) => opt.prepend(icon(choices[i]!.value)));
  return pick;
}

const TILE_W = 60;
const TILE_H = 42;
const trackPick = segmented(addRow('트랙'), {
  label: '트랙',
  cls: 'mn-setup__tracks',
  choices: tracks.map((t) => ({ value: t.id, label: t.name.ko })),
  value: track.id,
  onChange: (id) => {
    track = tracks.find((t) => t.id === id)!;
    draw();
  },
});
trackPick.options.forEach((opt, i) => {
  const t = tracks[i]!;
  opt.textContent = '';
  opt.setAttribute('aria-label', t.name.ko);
  const art = svg('svg', { class: 'mn-setup__tilemap', viewBox: `0 0 ${TILE_W} ${TILE_H}`, 'aria-hidden': 'true' }, opt);
  svg('path', { d: trackMap(t, TILE_W, TILE_H, 6).d }, art);
});

const todPick = withIcons(
  segmented(addRow('시간대'), { label: '시간대', cls: 'mn-setup__cond', choices: TIME_CHOICES, value: tod, onChange: (v) => { tod = v; draw(); } }),
  TIME_CHOICES,
);
const weatherRow = addRow('날씨');
const weatherPick = withIcons(
  segmented(weatherRow, { label: '날씨', cls: 'mn-setup__cond', choices: WEATHER_CHOICES, value: weather, onChange: (v) => { weather = v; draw(); } }),
  WEATHER_CHOICES,
);
const effect = h('div', 'mn-setup__effect', weatherRow);
const effectText = h('span', 'mn-setup__effect-t', effect);
const grip = h('span', 'mn-setup__gripfill', h('span', 'mn-setup__grip', effect));
const effectValue = h('span', 'mn-setup__effect-v', effect);

const lapRow = addRow('랩 수');
const lapPick = segmented(lapRow, { label: '랩 수', cls: 'mn-setup__nums mn-setup__laps5', choices: LAPS, value: laps, onChange: (v) => { laps = v; draw(); } });
lapPick.options.forEach((opt, i) => {
  opt.textContent = '';
  h('span', 'mn-setup__n', opt, String(LAPS[i]!.value));
  h('span', 'mn-setup__sr', opt, '랩');
});
const aside = h('div', 'mn-setup__aside', lapRow);
const totalK = h('span', 'mn-setup__aside-k', aside);
const totalV = h('span', 'mn-setup__aside-v k-num', aside);

const classRow = addRow('차 등급');
const classPick = segmented(classRow, { label: '차 등급', cls: 'mn-setup__class', choices: LIMITS, value: limit, onChange: (v) => { limit = v; draw(); } });
const says = h('div', 'mn-setup__surface', classRow);
says.setAttribute('aria-live', 'polite');

const touchRow = addRow('친구 차');
const touchPick = segmented(touchRow, { label: '친구 차', cls: 'mn-setup__class mn-setup__touch', choices: TOUCH, value: touch, onChange: (v) => { touch = v; draw(); } });

h('div', 'mn-setup__rule k-enter', body);
const actions = h('div', 'mn-setup__actions k-enter', h('div', 'mn-setup__foot', body));
const LOBBY: Readonly<Record<Limit, string>> = { none: 'host', a: 'hostClass', b: 'hostClassB' };
const leave = (): void => location.assign(`./room.html?state=${LOBBY[limit]}`);
const go = button(actions, '대기실로', leave, 'go');

/** 뒤 장면: 고르는 대로 바뀐다(찍어 둔 것만). 등급을 바꾼 뒤에는 준비가 풀려 방장 차만 켜져 있다. */
function scene(): string {
  if (tod === 'night' && weather === 'clear') return plateNight;
  if (tod === 'day' && weather === 'rain') return plateRain;
  return limit === 'none' ? plateTrio : plateClassHost;
}

function draw(): void {
  card.set({ ...trackHeadData(track, TRACK_MAP_H.lg), sub: track.name.en });
  card.el.style.setProperty('--cols', trackAspect(track) > 0.95 ? '2' : '1');
  facts.set(trackFactCells(track));
  const e = weatherEffect(weather, tod);
  grip.style.setProperty('--v', String(e.grip));
  effectText.textContent = `${e.surface} · 접지력 `;
  effectValue.textContent = e.gripValue;
  effectValue.className = `mn-setup__effect-v${e.reduced ? ' k-num is-reduced' : ''}`;
  const total = distanceCell(laps, trackFacts(track).lengthKm);
  totalK.textContent = total.k;
  totalV.textContent = total.v;
  says.textContent = LIMIT_SAYS[limit];
  root.dataset.tod = tod;
  root.dataset.weather = weather;
  plate.src = scene();
}

function prompts(): void {
  const onRow = rows.contains(focus.current);
  bar.set([
    MOVE_V,
    ...(onRow ? [{ keys: ['←', '→'], label: '값 바꾸기' }] : []),
    { keys: ['Enter', 'Esc'], label: '대기실로' },
  ]);
}

draw();
stagger(view);
const picks: Record<string, PickHandle<never> | PickHandle<string> | PickHandle<number> | PickHandle<boolean>> = { track: trackPick, tod: todPick, weather: weatherPick, laps: lapPick, class: classPick, touch: touchPick };
const pick = picks[params.get('focus') ?? 'track'];
focus.reset(view, pick?.options.find((o) => o.classList.contains('is-selected')) ?? go);
prompts();
root.addEventListener('focusin', () => queueMicrotask(prompts));

addEventListener('keydown', (e) => {
  const dir = dirFromCode(e.code);
  if (e.code === 'Tab') {
    e.preventDefault();
    focus.tab(e.shiftKey);
  } else if (dir) {
    e.preventDefault();
    focus.move(dir);
  } else if ((e.code === 'Enter' || e.code === 'Escape') && !e.repeat) {
    e.preventDefault();
    leave();
  }
});
