import '../src/ui/styles/fonts';
import '../src/ui/styles/global.css';
import '../src/ui/kit/tokens.css';
import '../src/ui/kit/kit.css';
import '../src/ui/menu/menu.css';
import './leaderboard.css';
import './room.css';
import plateDay from './plates/room-day.jpg';
import plateFull from './plates/room-sunset-full.jpg';
import plateSolo from './plates/room-sunset-solo.jpg';
import plateSunset from './plates/room-sunset.jpg';
import { CARS } from '../src/data/cars';
import { carThumbUrl } from '../src/data/carThumbs';
import { h, svg } from '../src/ui/kit/dom';
import { FocusScope } from '../src/ui/kit/focus';
import { dirFromCode } from '../src/ui/kit/focusNav';
import { button, focusable, stagger } from '../src/ui/kit/parts';
import { PromptBar, keycap, type Prompt } from '../src/ui/kit/promptBar';

/*
 * 친구 방 대기실 시안 2차(설계 docs/plans/2026-12-22-friend-rooms-design.md 2-2절): 모든 상태를 가짜 데이터로.
 * 화면 모양은 아직 이 폴더(room.css)에 있다 — 확정하면 src/ui/menu/screens/room.* 로 옮긴다.
 * 배경판(lab/plates/room-*.jpg): 실제 게임(높은 품질, 크레센트 베이 출발 직선)에서 UI를 걷고 차를 세워 찍은 장면. 방 사람들의 차가
 * 출발 줄에 나란히 선 모습을 흉내 낸다(scripts/docs/room-plates.mjs — 개발 서버에서 Game.startRace에 차 묶음을 넘기고, 멈춘 뒤 카메라와
 * 메뉴의 얕은 심도를 직접 놓는다). 차 위 이름표 자리는 그 스크립트가 찍어 준 화면 좌표를 배경판마다 박아 둔 것이다(TAGS).
 *
 * 주소: /lab/room.html                 방장 · 세 명(기본)
 *       ?state=host|alone|guest|full   방장 세 명 · 혼자 · 손님 · 여덟 명
 *       &tod=day|sunset                배경판(낮은 세 명 판만)
 *       &focus=start|car|setup|invite|chat|none   포커스(흰 판) 자리
 */

type SeatState = 'host' | 'ready' | 'idle' | 'garage' | 'loading' | 'lost';

interface Seat {
  nick: string;
  carId: string;
  wins: number;
  state: SeatState;
  me?: boolean;
}

/** 줄 끝 상태 칸. idle = 대기실에 있고 아직 준비하지 않음(말 없음 — 준비하면 줄이 켜진다). */
const STATE_TEXT: Record<SeatState, string> = { host: '방장', ready: '준비', idle: '', garage: '차 고르는 중', loading: '불러오는 중', lost: '연결 끊김' };
/** 켜진 줄(온 밝기): 방장 · 준비한 사람. 나머지는 닉네임 · 차가 흐리다. */
const lit = (s: SeatState): boolean => s === 'host' || s === 'ready';
/** 설정 한 줄: 기본값(등급 자유 · AI 없음)은 적지 않는다 — 정했을 때만 붙는다. */
const SETUP = ['크레센트 베이 서킷', '2랩', '노을', '맑음'];
const CODE = '482 913';

const KYUN: Seat = { nick: 'Kyun', carId: 'lamborghini-aventador-svj', wins: 2, state: 'host' };
const TURTLE: Seat = { nick: '달리는거북이', carId: 'porsche-911-gt3-rs', wins: 0, state: 'ready' };
const MINSU: Seat = { nick: '민수_02', carId: 'nissan-gtr-nismo', wins: 1, state: 'garage' };

type PlateName = 'trio' | 'solo' | 'full';

/**
 * 차 위 이름표 자리(화면 %, [가로, 세로] — 차 지붕 조금 위). 배경판의 차 순서 = 자리 순서(내 차 · 911 · GT-R · …).
 * scripts/docs/room-plates.mjs가 배경판을 찍을 때 같이 내놓는 값이다(배경판을 다시 찍으면 여기도 바꾼다).
 */
const TAGS: Record<PlateName, readonly (readonly [number, number])[]> = {
  trio: [[54.5, 57.1], [70.6, 55.5], [85.2, 55.1]],
  solo: [[66.5, 29.6]],
  full: [[52.2, 59.8], [64.1, 58], [75.7, 57.3], [86.8, 57.8], [48.3, 52.5], [57.6, 52.2], [66.7, 51.5], [75.5, 51.4]],
};

const STATES = {
  host: { seats: [{ ...KYUN, me: true }, TURTLE, MINSU], plate: 'trio', tags: [0, 1, 2] },
  guest: { seats: [KYUN, { ...TURTLE, me: true, state: 'idle' }, { ...MINSU, state: 'ready' }], plate: 'trio', tags: [0, 1, 2] },
  alone: { seats: [{ ...KYUN, me: true, wins: 0 }], plate: 'solo', tags: [0] },
  full: {
    seats: [
      { ...KYUN, me: true },
      TURTLE,
      { ...MINSU, state: 'ready' },
      { nick: '새벽질주', carId: 'mclaren-720s', wins: 3, state: 'ready' },
      { nick: '한밤중고속도로드리프트왕', carId: 'ferrari-812-competizione', wins: 0, state: 'ready' },
      { nick: '코너킹', carId: 'bmw-m4-csl', wins: 0, state: 'loading' },
      { nick: 'NightOwl', carId: 'mercedes-amg-gt-black-series', wins: 1, state: 'ready' },
      { nick: '바다바람', carId: 'mazda-rx7', wins: 0, state: 'garage' },
    ],
    plate: 'full',
    // 여덟 명: 이름표는 내 차와 다른 두 대만(화면이 글자로 덮이지 않게).
    tags: [0, 1, 2],
  },
} as const satisfies Record<string, { seats: readonly Seat[]; plate: PlateName; tags: readonly number[] }>;

type StateName = keyof typeof STATES;

const params = new URLSearchParams(location.search);
const uiRoot = document.querySelector<HTMLElement>('#ui-root')!;
const plate = document.querySelector<HTMLImageElement>('#lab-plate')!;
const CAR = new Map(CARS.map((c) => [c.id, c]));

function check(parent: Element): void {
  const mark = svg('svg', { viewBox: '0 0 16 16', class: 'rm-check', 'aria-hidden': 'true' }, parent);
  svg('path', { d: 'M3 8.5 6.5 12 13 4.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, mark);
}

/** 자리 한 줄: [닉네임 · 우승] [차 · 등급 칩] [상태]. 등급 칩은 방 안의 등급이 섞였을 때만(mixed). */
function seatRow(parent: Element, s: Seat, opts: { mixed: boolean; alone: boolean }): HTMLElement {
  const car = CAR.get(s.carId)!;
  const row = h('div', `rm-seat${s.me ? ' is-me' : ''}${lit(s.state) ? '' : ' is-dim'}`, parent);
  row.setAttribute('role', 'listitem');
  const who = h('span', 'rm-seat__who', row);
  h('span', 'rm-seat__nick', who, s.nick);
  if (s.wins > 0) {
    const wins = h('span', 'rm-seat__wins', who);
    h('span', '', wins, '우승');
    h('span', 'k-num', wins, String(s.wins));
  }
  const ride = h('span', 'rm-seat__ride', row);
  const thumb = h('img', 'rm-seat__car', ride);
  thumb.src = carThumbUrl(s.carId);
  thumb.alt = car.shortName;
  if (opts.mixed) h('span', 'rm-cls', ride, car.carClass);
  // 혼자면 「방장」도 뺀다(나밖에 없다).
  const st = h('span', `rm-seat__state is-${s.state}`, row);
  if (!opts.alone) {
    if (s.state === 'ready') check(st);
    h('span', '', st, STATE_TEXT[s.state]);
  }
  return row;
}

/** 방 코드: 이름표 + 숫자(숫자 글꼴, 세 자리씩). */
function codeTag(parent: Element, cls = ''): HTMLElement {
  const el = h('span', `rm-code ${cls}`.trim(), parent);
  h('span', 'rm-code__k', el, '코드');
  h('span', 'rm-code__v k-num', el, CODE);
  return el;
}

/** 차 위 이름표: 판 없이 「닉네임 ✓」만. 준비 전이면 흐리다. */
function nameTag(parent: Element, s: Seat, at: readonly [number, number]): void {
  const tag = h('div', `rm-tag${lit(s.state) ? '' : ' is-dim'}${s.me ? ' is-me' : ''}`, parent);
  tag.style.left = `${at[0]}%`;
  tag.style.top = `${at[1]}%`;
  h('span', '', tag, s.nick);
  if (s.state === 'ready') check(tag);
}

function show(name: StateName): void {
  const tod = params.get('tod') === 'day' ? 'day' : 'sunset';
  const st = STATES[name];
  const seats: readonly Seat[] = st.seats;
  plate.src = st.plate === 'solo' ? plateSolo : st.plate === 'full' ? plateFull : tod === 'day' ? plateDay : plateSunset;

  const root = h('div', 'mn k-root', uiRoot);
  root.dataset.screen = 'room';
  root.dataset.tod = tod;
  root.dataset.weather = 'clear';
  const view = h('section', 'mn-screen mn-screen--room', root);
  const bar = new PromptBar(root, 'mn-bar');
  const focus = new FocusScope(root);

  const tags = h('div', 'rm-tags', view);
  tags.setAttribute('aria-hidden', 'true');
  for (const i of st.tags) {
    const at = TAGS[st.plate][i];
    const seat = seats[i];
    if (at && seat) nameTag(tags, seat, at);
  }

  h('h1', 'k-title mn-head k-enter', view, '친구와 레이스');
  const setup = h('p', 'rm-setup k-enter', view);
  SETUP.forEach((t, i) => {
    if (i > 0) h('span', 'rm-setup__dot', setup, '·');
    h('span', '', setup, t);
  });

  const me = seats.find((s) => s.me)!;
  const host = me.state === 'host';
  const alone = seats.length === 1;
  const others = seats.filter((s) => !s.me);
  const waiting = others.filter((s) => s.state !== 'ready').length;
  const mixed = new Set(seats.map((s) => CAR.get(s.carId)!.carClass)).size > 1;
  const targets: Record<string, HTMLElement | undefined> = {};

  const body = h('div', 'rm-body', view);
  const list = h('div', 'rm-seats', body);
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', '방에 있는 사람');
  for (const s of seats) seatRow(list, s, { mixed, alone }).classList.add('k-enter');

  if (alone) {
    // 혼자: 코드가 가장 크다(말로 불러 줄 것). 초대 링크 복사는 아래 주 행동 버튼.
    const invite = h('div', 'rm-invite rm-invite--big k-enter', body);
    codeTag(invite, 'rm-code--big');
  } else if (seats.length < 8) {
    const invite = h('div', 'rm-invite k-enter', body);
    const b = focusable(invite, 'rm-invite__copy', '', () => {});
    h('span', 'rm-invite__plus', b, '+');
    h('span', '', b, '초대 링크 복사');
    targets.invite = b;
    codeTag(invite);
  }

  // 주 행동: 세 상태 모두 같은 자리 · 같은 크기(혼자 = 초대 링크 복사 · 방장 = 출발 · 손님 = 준비).
  const actions = h('div', 'rm-actions k-enter', body);
  const go = button(actions, '', () => {}, 'go');
  go.classList.add('rm-go');
  if (alone) {
    h('span', '', go, '초대 링크 복사');
    targets.invite = go;
  } else if (host) {
    h('span', '', go, '출발');
    if (waiting > 0) {
      // 아직 다 준비하지 않음: 빨간 띠가 꺼져 있고, 몇 명을 기다리는지 조용히 적는다.
      go.classList.add('is-wait');
      h('span', 'rm-go__sub', go, `${waiting}명 기다리는 중`);
    }
  } else {
    h('span', '', go, '준비');
  }
  targets.start = go;
  targets.car = button(actions, '차 바꾸기', () => {});
  if (host) targets.setup = button(actions, '레이스 설정', () => {});

  const key = params.get('focus');
  const typing = key === 'chat' && !alone;

  if (!alone) {
    // 채팅: 왼쪽 열 아래(조작 안내 줄 바로 위), 상자 없이 맨 글자. 새 말이 아래에 붙고 위로 쌓인다.
    const chat = h('aside', 'rm-chat k-enter', view);
    chat.setAttribute('aria-label', '채팅');
    const log = h('div', 'rm-chat__log', chat);
    const line = (nick: string, text: string): void => {
      const p = h('p', 'rm-chat__line', log);
      h('span', 'rm-chat__nick', p, nick);
      h('span', '', p, text);
    };
    line('달리는거북이', '눈길 ㄱ?');
    line('민수_02', '차 좀 고르고ㅋㅋ');
    const input = focusable(chat, 'rm-chat__input', '', () => {});
    input.setAttribute('aria-label', '채팅');
    if (typing) h('span', 'rm-caret', input);
    else {
      keycap(input, 'T');
      h('span', '', input, '채팅');
    }
    targets.chat = input;
  }

  // 채팅 칸에서는 Enter · Esc가 칸의 것(보내기 · 닫기). 평소 줄에는 「T 채팅」을 적지 않는다 — 칸에 키캡이 있다.
  const prompts: Prompt[] = typing
    ? [
        { keys: ['Enter'], label: '보내기' },
        { keys: ['Esc'], label: '닫기' },
      ]
    : [
        { keys: ['↑', '↓'], label: '항목' },
        { keys: ['Enter'], label: '선택' },
        { keys: ['Esc'], label: '나가기' },
      ];
  bar.set(prompts);
  stagger(view);

  const first = key === 'none' ? false : ((key ? targets[key] : undefined) ?? targets.start ?? false);
  focus.reset(view, first);

  // 시안 키(대충): 방향키 포커스 · Enter 선택 · T 채팅 칸.
  addEventListener('keydown', (e) => {
    const dir = dirFromCode(e.code);
    if (e.code === 'Tab') {
      e.preventDefault();
      focus.tab(e.shiftKey);
    } else if (e.code === 'KeyT' && targets.chat) {
      e.preventDefault();
      focus.focus(targets.chat);
    } else if (dir) {
      e.preventDefault();
      focus.move(dir);
    } else if (e.code === 'Enter' && !e.repeat) {
      e.preventDefault();
      focus.current?.click();
    }
  });
}

const want = params.get('state') ?? 'host';
show(want in STATES ? (want as StateName) : 'host');
