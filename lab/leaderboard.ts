import '../src/ui/styles/fonts';
import '../src/ui/styles/global.css';
import '../src/ui/kit/tokens.css';
import '../src/ui/kit/kit.css';
import '../src/ui/menu/menu.css';
import '../src/ui/hud/hud.css';
import './leaderboard.css';
import plateMenuDay from './plates/menu-day.jpg';
import plateMenuSunset from './plates/menu-sunset.jpg';
import plateResultDay from './plates/result-day.jpg';
import plateResultSunset from './plates/result-sunset.jpg';
import { outcomeView, type OutcomeView } from '../src/app/challengeOutcome';
import { CARS } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';
import type { ApiFailure } from '../src/online/api';
import type { Board, BoardRow, RankState } from '../src/online/types';
import type { SubmitResult } from '../src/save/ghostStore';
import { SaveStore, type StorageLike } from '../src/save/store';
import type { AssistLevel } from '../src/sim/vehicle/assistLevels';
import { ChallengeResult } from '../src/ui/hud/ChallengeResult';
import { h } from '../src/ui/kit/dom';
import { FocusScope } from '../src/ui/kit/focus';
import { dirFromCode } from '../src/ui/kit/focusNav';
import { TRACK_MAP_H, stagger } from '../src/ui/kit/parts';
import { retryKeyLabel } from '../src/ui/kit/platform';
import { PromptBar, type Prompt } from '../src/ui/kit/promptBar';
import { settings } from '../src/ui/menu/screens/settings';
import { trackHeadData } from '../src/ui/menu/screens/setupModel';
import type { MenuContext } from '../src/ui/menu/types';
import { AccountCard, type AccountCardView } from '../src/ui/online/accountCard';
import {
  ACCOUNT_TEXT,
  NICK_CHECK_DELAY_MS,
  afterFailure,
  canSubmit,
  enterLabel,
  enterTarget,
  failureText,
  firstEmpty,
  localNickCheck,
  nickCheckDue,
  type AccountRowView,
  type CardForm,
  type NickCheck,
} from '../src/ui/online/accountModel';
import { AccountRow } from '../src/ui/online/accountRow';
import { CLASS_TABS, boardView, type ClassTab } from '../src/ui/online/boardModel';
import { LeaderboardView, type BoardState } from '../src/ui/online/leaderboardView';
import { RankLine } from '../src/ui/online/rankLine';
import { showsRankLine } from '../src/ui/online/rankLineModel';

/*
 * 온라인 기록판 시안(설계 2-0 · 계획 Task 5.2): 모든 상태를 가짜 데이터로 한 페이지에서 고른다. 게임에는 아직 붙이지 않는다.
 * 화면 부품은 src/ui/online(게임이 그대로 쓴다), 이 파일은 가짜 데이터·메뉴 틀(가림막·조작 안내 줄·포커스 판)·배경판만.
 * 배경판(lab/plates): 실제 게임(높은 품질)에서 UI를 걷고 찍은 장면 — 메뉴 = 기록 화면 구도, 결과 = 기록 도전 결승 직후.
 *
 * 주소: /lab/leaderboard.html                      상태 목록
 *       ?state=<이름>                               그 상태(목록의 이름)
 *       &focus=<칸>                                 포커스(흰 판) 자리 — 카드: seg·nick·password·again·submit / 설정: login·logout·remove·quality /
 *                                                   순위: retry / none(판 없이)
 *       &tod=day|sunset                            배경판(기본: 결과 = 낮, 메뉴 = 노을)
 *       &from=results|settings|board               계정 카드를 연 곳(기본 결과 화면, 계정 지우기는 설정)
 *       &arrive=1                                  순위 줄: 빈자리로 시작해 0.9초 뒤 숫자가 들어온다(실제 흐름)
 *       &fail=server|auth|limited|offline          계정 카드에서 보내면 나올 실패(기본: 계정 만들기 server, 로그인·지우기 auth)
 * 키(대충 — 실제 입력 규칙은 메뉴가 맡는다): ↑↓ 이동 · ←→ 등급 탭/값(순위 화면은 Q/E도) · Enter 다음 칸/보내기 · Tab 다음 칸.
 */

const params = new URLSearchParams(location.search);
const uiRoot = document.querySelector<HTMLElement>('#ui-root')!;
const plate = document.querySelector<HTMLImageElement>('#lab-plate')!;
const RETRY = retryKeyLabel();
const LOGIN_KEY = 'L';

// ── 가짜 데이터 ───────────────────────────────────────────────────────────

const COAST = TRACKS.find((t) => t.id === 'coast')!;
const TRACK_HEAD = trackHeadData(COAST, TRACK_MAP_H.sm);
const MY_NICK = '달리는거북이';

interface Entry {
  nickname: string;
  carId: string;
  assists: AssistLevel;
  lapMs: number;
  me?: boolean;
}

const CLASS_OF = new Map(CARS.map((c) => [c.id, c.carClass]));
/** 등급마다 1위 시각(ms)과 간격 — 마른 노면 크레센트 베이 한 바퀴 남짓. */
const CLASS_BASE = { S: 91_482, A: 92_906, B: 95_118 } as const;
const POOL: readonly [string, string, AssistLevel][] = [
  ['Kairo', 'ferrari-812-competizione', 2],
  ['새벽질주', 'mclaren-720s', 2],
  ['apex_hunter', 'lamborghini-aventador-svj', 1],
  ['레드라인', 'bugatti-chiron-super-sport', 2],
  ['NightOwl', 'mercedes-amg-gt-black-series', 1],
  ['코너킹', 'mclaren-720s', 0],
  ['바다바람', 'ferrari-812-competizione', 1],
  ['Hayabusa', 'lamborghini-aventador-svj', 2],
  ['드리프트장인', 'mercedes-amg-gt-black-series', 1],
  ['slipstream', 'bugatti-chiron-super-sport', 0],
  ['밤의질주', 'ferrari-812-competizione', 2],
  ['초록신호', 'mclaren-720s', 1],
  ['GT3_Seoul', 'porsche-911-gt3-rs', 2],
  ['타이어스모크', 'nissan-gtr-nismo', 1],
  ['V10사운드', 'audi-r8-v10', 2],
  ['Godzilla', 'nissan-gtr-nismo', 0],
  ['조용한번개', 'porsche-taycan-turbo-gt', 1],
  ['heel-toe', 'porsche-911-gt3-rs', 2],
  ['해안도로', 'audi-r8-v10', 1],
  ['Ringmeister', 'porsche-911-gt3-rs', 2],
  ['전기충격', 'porsche-taycan-turbo-gt', 0],
  ['아침안개', 'nissan-gtr-nismo', 2],
  ['로터리엔진', 'mazda-rx7', 2],
  ['Shelby500', 'ford-mustang-gt500', 1],
  ['M4라이프', 'bmw-m4-csl', 2],
  ['13B-REW', 'mazda-rx7', 1],
  ['머슬카', 'ford-mustang-gt500', 0],
  ['CSL_Driver', 'bmw-m4-csl', 1],
  ['직선만세', 'ford-mustang-gt500', 2],
  ['하찌로쿠', 'mazda-rx7', 0],
  ['Bavaria', 'bmw-m4-csl', 2],
  ['느긋한오후', 'mazda-rx7', 1],
];
/** 12자(한글·영문 섞어서·넓은 라틴): 닉네임 칸이 넘치지 않는지. */
const LONG_NAMES = ['오늘도한계를넘는드라이버', '레드라인브레이커King', 'WWWWWWWWWWWW', 'Midnight질주왕1', '새벽을가르는은빛화살표', 'apex_hunter7'];

/** 같은 등급 안에서 n번째의 시각: 앞쪽은 촘촘하고 뒤로 갈수록 벌어진다(가짜지만 그럴듯하게). */
function lapFor(cls: 'S' | 'A' | 'B', n: number): number {
  return CLASS_BASE[cls] + Math.round(n * 168 + n * n * 23 + ((n * 7919) % 97));
}

function entries(opts: { long?: boolean; tie?: boolean }): Entry[] {
  const seen = { S: 0, A: 0, B: 0 };
  const list: Entry[] = POOL.map(([nickname, carId, assists]) => {
    const cls = CLASS_OF.get(carId) ?? 'B';
    return { nickname, carId, assists, lapMs: lapFor(cls, seen[cls]++) + 0.37 };
  });
  if (opts.long) list.slice(0, LONG_NAMES.length).forEach((e, i) => (e.nickname = LONG_NAMES[i]!));
  if (opts.tie) {
    // 2위와 3위가 같은 시각(먼저 올린 사람이 위 — 서버가 정한 차례 그대로 보인다).
    const sorted = [...list].sort((a, b) => a.lapMs - b.lapMs);
    sorted[2]!.lapMs = sorted[1]!.lapMs;
  }
  return list;
}

const TOTAL: Record<ClassTab, number> = { all: 1284, S: 512, A: 486, B: 286 };

/** 가짜 순위표: 등급으로 거르고 시각순으로 순위를 매겨 상위 10명 + 내 줄. meAt = 내 순위(10위 밖이면 그 순위로 맨 아래 줄). */
function fakeBoard(tab: ClassTab, opts: { me?: { rank: number; lapMs: number; carId: string } | null; long?: boolean; tie?: boolean }): Board {
  const all = entries(opts)
    .filter((e) => tab === 'all' || CLASS_OF.get(e.carId) === tab)
    .sort((a, b) => a.lapMs - b.lapMs);
  const row = (e: Entry, rank: number): BoardRow => ({ rank, nickname: e.nickname, lapMs: e.lapMs, carId: e.carId, assists: e.assists, me: !!e.me });
  const me = opts.me ? { nickname: MY_NICK, carId: opts.me.carId, assists: 1 as AssistLevel, lapMs: opts.me.lapMs, me: true } : null;
  if (me && opts.me!.rank <= 10) all.splice(opts.me!.rank - 1, 0, me);
  const top = all.slice(0, 10).map((e, i) => row(e, i + 1));
  const board: Board = { top, total: TOTAL[tab] };
  if (me) board.me = opts.me!.rank <= 10 ? top[opts.me!.rank - 1] : row(me, opts.me!.rank);
  return board;
}

/** 내 기록: 911 GT3 RS(A) 1:35.402 — 전체 37위, A 14위. */
const ME_OUT: Record<ClassTab, { rank: number; lapMs: number; carId: string } | null> = {
  all: { rank: 37, lapMs: 95_402.6, carId: 'porsche-911-gt3-rs' },
  S: null,
  A: { rank: 14, lapMs: 95_402.6, carId: 'porsche-911-gt3-rs' },
  B: null,
};

// ── 메뉴 틀(Menu.ts와 같은 짜임: .mn.k-root > section.mn-screen + 조작 안내 줄, 포커스 판) ──

interface Frame {
  root: HTMLElement;
  view: HTMLElement;
  bar: PromptBar;
  focus: FocusScope;
}

function menuFrame(screen: string, tod: string): Frame {
  const root = h('div', 'mn k-root', uiRoot);
  root.dataset.screen = screen;
  root.dataset.tod = tod;
  root.dataset.weather = 'clear';
  const view = h('section', `mn-screen mn-screen--${screen}`, root);
  const bar = new PromptBar(root, 'mn-bar');
  const focus = new FocusScope(root);
  return { root, view, bar, focus };
}

function setPlate(kind: 'menu' | 'result', tod: string): void {
  plate.src = kind === 'menu' ? (tod === 'day' ? plateMenuDay : plateMenuSunset) : tod === 'sunset' ? plateResultSunset : plateResultDay;
}

/**
 * 결과 화면의 조작 안내 줄(기록 도전): ⌫ 다시 시작 · M 트랙·차 바꾸기 + L — 로그인 전(순위 줄이 로그인을 권하는 판)이면 「L 로그인」,
 * 로그인했으면 「L 전체 순위」(그 코스의 순위 화면 — 사용자 결정 2026-12-13, 실제 연결은 5.5·5.6). 둘 다 아니면 L 없음.
 */
function resultPrompts(l: 'login' | 'board' | null): Prompt[] {
  return [
    { keys: [RETRY], label: '다시 시작' },
    { keys: ['M'], label: '트랙·차 바꾸기' },
    ...(l ? [{ keys: [LOGIN_KEY], label: l === 'login' ? '로그인' : '전체 순위' }] : []),
  ];
}

// ── 결과 판 + 순위 줄 ──────────────────────────────────────────────────────

const submit = (o: Partial<SubmitResult>): SubmitResult => ({ newBest: false, carBest: false, prevBestMs: undefined, prevCarBestMs: undefined, ...o });
const OUTCOME = {
  best: outcomeView(submit({ newBest: true, carBest: true, prevBestMs: 92_410, prevCarBestMs: 92_410 }), 91_990),
  first: outcomeView(submit({ newBest: true, carBest: true }), 92_410),
  carBest: outcomeView(submit({ carBest: true, prevBestMs: 92_410, prevCarBestMs: 95_612 }), 95_200),
} satisfies Record<string, OutcomeView>;

/** 기록 도전 결과 판(HUD 그대로)을 띄우고, 시각 줄들 바로 아래에 순위 줄을 끼운다(5.5에서 ChallengeResult가 같은 자리에 둔다). */
function resultPanel(outcome: OutcomeView, state: RankState | undefined): RankLine {
  const hud = h('div', 'hud', uiRoot);
  const result = new ChallengeResult(hud);
  result.show(outcome);
  const panel = hud.querySelector<HTMLElement>('.hud-cr')!;
  const rank = new RankLine(panel);
  panel.insertBefore(rank.el, panel.querySelector('.hud-cr__rows')!.nextSibling);
  if (params.get('arrive') === '1' && state && state.kind !== 'login') {
    rank.set({ kind: 'pending' }, outcome.kind);
    setTimeout(() => rank.set(state, outcome.kind), 900);
  } else rank.set(state, outcome.kind);
  return rank;
}

function showResult(outcome: OutcomeView, state: RankState | undefined): void {
  setPlate('result', params.get('tod') ?? 'day');
  resultPanel(outcome, state);
  const f = menuFrame('results', 'day');
  // 로그인 키는 순위 줄을 내는 판(첫 기록·신기록)의 로그인 전에만. 로그인했으면(순위 상태가 있으면) 어느 판이든 「L 전체 순위」.
  const l = state?.kind === 'login' ? (showsRankLine(outcome.kind) ? 'login' : null) : state ? 'board' : null;
  f.bar.set(resultPrompts(l));
}

// ── 계정 카드 ─────────────────────────────────────────────────────────────

const TAKEN = new Set(['speedster', 'kairo', '레드라인']);

interface CardSetup extends Partial<AccountCardView> {
  mode: AccountCardView['mode'];
  focus?: string;
}

function showCard(setup: CardSetup): void {
  const from = params.get('from') ?? (setup.mode === 'delete' ? 'settings' : 'results');
  const tod = params.get('tod') ?? (from === 'results' ? 'day' : 'sunset');
  if (from === 'results') {
    setPlate('result', tod);
    resultPanel(OUTCOME.first, { kind: 'login' });
  } else setPlate('menu', tod);
  const f = menuFrame('account', tod);
  const place = h('div', 'ol-card-place', f.view);

  const v: AccountCardView = { nick: '', nickCheck: { kind: 'idle' }, password: '', again: '', nickname: MY_NICK, ...setup };
  const form = (): CardForm => ({ mode: v.mode, nick: v.nickCheck, nickValue: v.nick, password: v.password, again: v.again, busy: v.busy, locked: v.locked });
  let typedAt = 0;
  let checkTimer = 0;
  // 조작 안내 줄: ↑↓ 이동 · (세그먼트에 있을 때만) ←→ 계정 만들기·로그인 · Enter 다음/보내기(할 일이 있을 때만) · Esc 닫기.
  const prompts = (): void => {
    const cur = card.fieldOf(f.focus.current);
    const enter = enterLabel(form(), cur);
    f.bar.set([
      { keys: ['↑', '↓'], label: '이동' },
      ...(cur === 'seg' ? [{ keys: ['←', '→'], label: `${ACCOUNT_TEXT.signupTab}·로그인` }] : []),
      ...(enter ? [{ keys: ['Enter'], label: enter }] : []),
      { keys: ['Esc'], label: '닫기' },
    ]);
  };
  const render = (): void => {
    card.set(v);
    f.focus.refresh();
    prompts();
  };
  const ask = (): void => {
    const local = localNickCheck(v.nick);
    if (local !== 'ask') {
      v.nickCheck = local;
      render();
      return;
    }
    v.nickCheck = { kind: 'checking' };
    render();
    const asked = v.nick;
    setTimeout(() => {
      if (asked !== v.nick || !nickCheckDue(typedAt, performance.now())) return;
      v.nickCheck = TAKEN.has(asked.toLowerCase()) ? { kind: 'problem', problem: 'taken' } : { kind: 'ok' };
      render();
    }, 350);
  };
  // 시안 안에서도 만져 볼 수 있게: 멈춘 뒤 400ms(한글 조합이 끝난 뒤)에 규칙 → 가짜 서버(0.35초)로 중복을 본다.
  const card = new AccountCard(place, {
    onMode(mode) {
      Object.assign(v, { mode, error: undefined, locked: false, nickCheck: { kind: 'idle' } as NickCheck });
      render();
    },
    onInput(field, value, composing) {
      v.error = undefined;
      if (field === 'nick') {
        v.nick = value;
        if (v.mode === 'signup') {
          typedAt = performance.now();
          clearTimeout(checkTimer);
          v.nickCheck = { kind: 'idle' };
          if (!composing) checkTimer = window.setTimeout(ask, NICK_CHECK_DELAY_MS);
        }
      } else if (field === 'password') v.password = value;
      else v.again = value;
      render();
    },
    onLeave(field) {
      if (field === 'password') v.passwordLeft = true;
      if (field === 'again') v.againLeft = true;
      render();
    },
    onSubmit() {
      if (v.busy || !canSubmit(form())) return;
      v.busy = true;
      v.error = undefined;
      render();
      const fail = (params.get('fail') as ApiFailure | null) ?? (v.mode === 'signup' ? 'server' : 'auth');
      setTimeout(() => {
        v.busy = false;
        v.error = failureText(v.mode, fail, 900);
        const after = afterFailure(v.mode, fail);
        if (after.clearPassword) v.password = '';
        v.locked = after.lock;
        render();
      }, 1200);
    },
  });
  // Enter: 다 맞으면 보내기, 아니면 다음 칸(또는 문제 있는 첫 칸) — accountModel.enterTarget.
  const enter = (): void => {
    const to = enterTarget(form(), card.fieldOf(f.focus.current));
    if (to === 'submit') card.submit.click();
    else if (to) f.focus.focus(card.fields[to]);
  };
  render();
  stagger(f.view);
  // 처음 포커스: 주소의 칸 → 상태가 정한 칸 → 빈 첫 칸(로그인 탭에 닉네임을 미리 채웠으면 비밀번호).
  const key = params.get('focus') ?? setup.focus ?? firstEmpty(form());
  const target: Record<string, HTMLElement> = {
    seg: card.seg.options[v.mode === 'login' ? 1 : 0]!,
    nick: card.fields.nick,
    password: card.fields.password,
    again: card.fields.again,
    submit: card.submit,
  };
  const el = target[key];
  f.focus.reset(f.view, key === 'none' ? false : el && el.getClientRects().length > 0 ? el : card.fields.password);
  f.root.addEventListener('focusin', () => queueMicrotask(prompts));
  prompts();
  labKeys(f, { enter });
}

// ── 전체 순위 ─────────────────────────────────────────────────────────────

interface BoardSetup {
  tab?: ClassTab;
  state: 'board' | 'loading' | 'error' | 'empty';
  me?: 'out' | 'top' | 'in' | 'none';
  guest?: boolean;
  long?: boolean;
  tie?: boolean;
}

function boardFor(tab: ClassTab, s: BoardSetup): BoardState {
  if (s.state === 'loading') return { kind: 'loading' };
  if (s.state === 'error') return { kind: 'error' };
  if (s.state === 'empty') return { kind: 'board', view: boardView({ top: [], total: 0 }, tab) };
  const me =
    s.guest || s.me === 'none'
      ? null
      : s.me === 'top'
        ? { rank: 1, lapMs: CLASS_BASE.S - 278.4, carId: 'porsche-911-gt3-rs' }
        : s.me === 'in'
          ? { rank: 3, lapMs: 0, carId: 'porsche-911-gt3-rs' }
          : ME_OUT[tab];
  const board = fakeBoard(tab, { me, long: s.long, tie: s.tie });
  // 10위 안의 내 줄: 앞뒤 사람 사이 시각으로.
  if (s.me === 'in' && board.top[2]) {
    const r = board.top[2];
    r.lapMs = (board.top[1]!.lapMs + board.top[3]!.lapMs) / 2;
  }
  return { kind: 'board', view: boardView(board, tab) };
}

function showBoard(s: BoardSetup): void {
  const tod = params.get('tod') ?? 'sunset';
  setPlate('menu', tod);
  const f = menuFrame('leaderboard', tod);
  h('h1', 'k-title mn-head k-enter', f.view, '전체 순위');
  const place = h('div', 'ol-lb-place k-enter', f.view);
  let tab: ClassTab = s.tab ?? 'all';
  const prompts = (): Prompt[] => [
    { keys: ['←', '→'], label: '등급' },
    ...(s.guest ? [{ keys: [LOGIN_KEY], label: '로그인' }] : []),
    ...(s.state === 'error' ? [{ keys: ['Enter'], label: '다시 불러오기' }] : []),
    { keys: ['Esc'], label: '뒤로' },
  ];
  const draw = (state: BoardState): void => {
    view.set({ track: TRACK_HEAD, surface: '마른 노면', tab, state, guest: !!s.guest });
    f.bar.set(prompts());
  };
  // 탭을 바꾸면 잠깐 빈 막대(실제 요청처럼) → 그 등급의 순위표.
  const go = (next: ClassTab): void => {
    if (next === tab) return;
    tab = next;
    draw({ kind: 'loading' });
    setTimeout(() => draw(boardFor(tab, s)), 450);
  };
  const view = new LeaderboardView(place, { onTab: go, onRetry: () => draw({ kind: 'loading' }) });
  draw(boardFor(tab, s));
  stagger(f.view);
  const key = params.get('focus');
  f.focus.reset(f.view, key === 'retry' || (s.state === 'error' && key !== 'none') ? view.retry : false);
  // 등급 탭: ←→(안내 줄) — 차고처럼 Q/E도 같다(L6).
  addEventListener('keydown', (e) => {
    const dir = e.code === 'KeyQ' ? 'left' : e.code === 'KeyE' ? 'right' : dirFromCode(e.code);
    if (dir !== 'left' && dir !== 'right') return;
    const i = CLASS_TABS.findIndex((t) => t.value === tab) + (dir === 'right' ? 1 : -1);
    const t = CLASS_TABS[i];
    if (t) go(t.value);
  });
  labKeys(f, { horizontal: false });
}

// ── 설정 화면 「계정」 줄 ─────────────────────────────────────────────────

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

function showSettings(account: AccountRowView, defaultFocus: string): void {
  const tod = params.get('tod') ?? 'sunset';
  setPlate('menu', tod);
  const f = menuFrame('settings', tod);
  const save = new SaveStore(memoryStorage());
  const ctx = { save, on: {}, focus: f.focus, back: () => {}, go: () => {}, setPrompts: (p: readonly Prompt[]) => f.bar.set(p) } as unknown as MenuContext;
  const handle = settings(ctx, f.view);
  // 설정 화면의 줄 목록 맨 아래에 「계정」 줄(5.7에서 settings.ts가 같은 자리에 둔다).
  const list = f.view.querySelector<HTMLElement>('.mn-set__list')!;
  let state = account;
  const row = new AccountRow(list, {
    onLogin: () => {},
    onLogout: () => {
      if (state.kind !== 'member') return;
      state = state.armed ? { kind: 'guest' } : { ...state, armed: true };
      row.set(state);
      sync();
    },
    onDelete: () => {},
  });
  row.el.classList.add('k-enter');
  row.set(state);
  // 설명 칸: 다른 줄의 설명과 같은 칸에 겹쳐 두고, 계정 줄에 포커스하면 이것만 보인다.
  const views = f.view.querySelector<HTMLElement>('.mn-set__views')!;
  const dview = h('div', 'mn-set__view', views);
  dview.append(row.detail);
  const headLabel = f.view.querySelector<HTMLElement>('.mn-set__dhead .k-label')!;
  const headValue = f.view.querySelector<HTMLElement>('.mn-set__dvalue')!;
  const sync = (): void => {
    const on = row.el.contains(f.focus.current);
    row.el.classList.toggle('is-active', on);
    if (!on) {
      dview.classList.remove('is-on');
      f.bar.set(handle.prompts);
      return;
    }
    for (const other of views.querySelectorAll('.mn-set__view')) other.classList.toggle('is-on', other === dview);
    for (const other of list.querySelectorAll('.mn-set__row')) if (other !== row.el) other.classList.toggle('is-active', false);
    headLabel.textContent = '계정';
    headValue.textContent = row.headValue();
    const cur = f.focus.current;
    const label = cur === row.buttons.login ? '로그인' : cur === row.buttons.remove ? '계정 지우기' : '로그아웃';
    f.bar.set(
      state.kind === 'member' && state.armed
        ? [{ keys: ['Enter'], label: '로그아웃' }, { keys: ['↑', '↓'], label: '취소' }, { keys: ['Esc'], label: '뒤로' }]
        : [{ keys: ['↑', '↓'], label: '항목' }, ...(state.kind === 'member' ? [{ keys: ['←', '→'], label: '이동' }] : []), { keys: ['Enter'], label }, { keys: ['Esc'], label: '뒤로' }],
    );
  };
  new MutationObserver(() => queueMicrotask(sync)).observe(list, { subtree: true, attributes: true, attributeFilter: ['class'] });
  stagger(f.view);
  const key = params.get('focus') ?? defaultFocus;
  const target: Record<string, HTMLElement | null> = {
    login: row.buttons.login,
    logout: row.buttons.logout,
    remove: row.buttons.remove,
    quality: list.querySelector<HTMLElement>('.k-seg__opt.is-selected'),
  };
  f.focus.reset(f.view, key === 'none' ? false : (target[key] ?? null));
  sync();
  labKeys(f);
}

// ── 시안 키(대충): 실제 입력 규칙(입력칸에서 키 가로채지 않기 — 5.1)은 메뉴가 맡는다 ──

function labKeys(f: Frame, opts: { horizontal?: boolean; enter?: () => void } = {}): void {
  const horizontal = opts.horizontal ?? true;
  addEventListener('keydown', (e) => {
    const typing = e.target instanceof HTMLInputElement;
    const dir = dirFromCode(e.code);
    if (e.code === 'Tab') {
      e.preventDefault();
      f.focus.tab(e.shiftKey);
    } else if (dir === 'up' || dir === 'down' || (horizontal && !typing && dir)) {
      if (typing && (e.code === 'KeyW' || e.code === 'KeyS')) return;
      e.preventDefault();
      f.focus.move(dir);
    } else if (e.code === 'Enter' && !e.repeat) {
      e.preventDefault();
      if (opts.enter && (typing || f.focus.current?.classList.contains('ol-card__submit') === false)) opts.enter();
      else f.focus.current?.click();
    }
  });
}

// ── 상태 목록 ─────────────────────────────────────────────────────────────

interface State {
  name: string;
  /** 무엇을 보이는지 한 줄. */
  what: string;
  show(): void;
}

const card = (name: string, what: string, setup: CardSetup): State => ({ name, what, show: () => showCard(setup) });
const rank = (name: string, what: string, outcome: OutcomeView, state: RankState | undefined): State => ({ name, what, show: () => showResult(outcome, state) });
const board = (name: string, what: string, s: BoardSetup): State => ({ name, what, show: () => showBoard(s) });

const SECTIONS: { title: string; states: State[] }[] = [
  {
    title: '계정 카드 — 계정 만들기',
    states: [
      card('signup', '빈칸(처음 열었을 때)', { mode: 'signup' }),
      card('signup-checking', '닉네임 확인 중(멈춘 뒤 400ms — 칸 안의 점 셋)', { mode: 'signup', nick: '달리는거북이', nickCheck: { kind: 'checking' } }),
      card('signup-ok', '사용할 수 있음 + 비밀번호 치는 중', { mode: 'signup', nick: '달리는거북이', nickCheck: { kind: 'ok' }, password: 'turtle20', focus: 'again' }),
      card('signup-rule', '규칙 위반 — 낱자(홑자모)', { mode: 'signup', nick: 'ㅋㅋ레이서', nickCheck: { kind: 'problem', problem: 'chars' } }),
      card('signup-space', '규칙 위반 — 띄어쓰기', { mode: 'signup', nick: '달리는 거북이', nickCheck: { kind: 'problem', problem: 'chars' } }),
      card('signup-symbol', '규칙 위반 — 그 밖의 기호', { mode: 'signup', nick: '레이서!', nickCheck: { kind: 'problem', problem: 'chars' } }),
      card('signup-taken', '중복', { mode: 'signup', nick: 'Speedster', nickCheck: { kind: 'problem', problem: 'taken' } }),
      card('signup-short', '비밀번호 짧음(칸을 떠난 뒤)', { mode: 'signup', nick: '달리는거북이', nickCheck: { kind: 'ok' }, password: 'turtle', passwordLeft: true, focus: 'again' }),
      card('signup-mismatch', '비밀번호 확인이 다름(확인 칸 안만)', { mode: 'signup', nick: '달리는거북이', nickCheck: { kind: 'ok' }, password: 'turtle2026', again: 'turtle2062', againLeft: true, focus: 'again' }),
      card('signup-ready', '다 맞음 — 확인 칸 아래 줄은 비우고 단추가 켜짐(포커스)', { mode: 'signup', nick: '달리는거북이', nickCheck: { kind: 'ok' }, password: 'turtle2026', again: 'turtle2026', focus: 'submit' }),
      card('signup-sending', '보내는 중', { mode: 'signup', nick: '달리는거북이', nickCheck: { kind: 'ok' }, password: 'turtle2026', again: 'turtle2026', busy: true, focus: 'submit' }),
      card('signup-error', '서버 오류', { mode: 'signup', nick: '달리는거북이', nickCheck: { kind: 'ok' }, password: 'turtle2026', again: 'turtle2026', error: failureText('signup', 'server'), focus: 'submit' }),
    ],
  },
  {
    title: '계정 카드 — 로그인 · 계정 지우기',
    states: [
      card('login', '로그인 빈칸(이 기기에서 처음)', { mode: 'login' }),
      card('login-known', '로그인 — 이 기기에서 로그인한 적 있음(닉네임 미리 채움, 비밀번호에 포커스)', { mode: 'login', nick: MY_NICK }),
      card('login-wrong', '닉네임·비밀번호 틀림(비밀번호 칸을 비우고 포커스는 그대로)', { mode: 'login', nick: MY_NICK, error: failureText('login', 'auth'), focus: 'password' }),
      card('login-limited', '횟수 제한(15분 — 기다리는 동안 단추를 끈다)', { mode: 'login', nick: MY_NICK, password: 'turtle2062', locked: true, error: failureText('login', 'limited', 900), focus: 'password' }),
      card('delete', '계정 지우기 확인(비밀번호 한 번 더 — 설정에서 열림)', { mode: 'delete' }),
      card('delete-wrong', '계정 지우기 — 비밀번호 틀림(칸을 비운다)', { mode: 'delete', error: failureText('delete', 'auth'), focus: 'password' }),
    ],
  },
  {
    title: '결과 판 순위 줄',
    states: [
      rank('rank-pending', '확인 중(빈자리)', OUTCOME.best, { kind: 'pending' }),
      rank('rank-up', '오름 「37위 → 12위 ▲25」 + 조작 안내 줄 「L 전체 순위」', OUTCOME.best, { kind: 'rank', rank: 12, prevRank: 37, total: 1284, lapMs: 91_990 }),
      rank('rank-debut', '처음 — 12위로 등장', OUTCOME.first, { kind: 'rank', rank: 12, total: 1284, lapMs: 92_410 }),
      rank('rank-same', '신기록인데 순위 그대로(숫자만 — 남이 앞지른 경합으로 내려가도 이 모습)', OUTCOME.best, { kind: 'rank', rank: 12, prevRank: 12, total: 1284, lapMs: 91_990 }),
      rank('rank-top1', '1위로 오름(금메달)', OUTCOME.best, { kind: 'rank', rank: 1, prevRank: 3, total: 1284, lapMs: 91_990 }),
      rank('rank-third', '3위로 오름(동메달)', OUTCOME.best, { kind: 'rank', rank: 3, prevRank: 9, total: 1284, lapMs: 91_990 }),
      rank('rank-login', '로그인 전 — 판에는 이유만, 키는 조작 안내 줄의 「L 로그인」', OUTCOME.first, { kind: 'login' }),
      rank('rank-failed', '못 올림(인터넷·서버)', OUTCOME.best, { kind: 'failed' }),
      rank('rank-version', '새 버전', OUTCOME.best, { kind: 'version' }),
      rank('rank-rejected', '확인 안 됨', OUTCOME.best, { kind: 'rejected' }),
      rank('rank-carbest', '이 차로만 빠른 판 — 전체 순위가 바뀌지 않아 줄 없음(올리기는 뒤에서)', OUTCOME.carBest, { kind: 'rank', rank: 12, prevRank: 12, total: 1284, lapMs: 95_200 }),
    ],
  },
  {
    title: '전체 순위 화면',
    states: [
      board('board', '10명(1~3위 메달) + 내 줄(37위, 10위 밖)', { state: 'board', me: 'out' }),
      board('board-me-in', '내가 10위 안(3위 — 흰 판 위의 동메달)', { state: 'board', me: 'in' }),
      board('board-me-top', '내가 1위(흰 판 위의 금메달)', { state: 'board', me: 'top' }),
      board('board-guest', '로그인 전(내 줄 자리에 안내)', { state: 'board', guest: true }),
      board('board-loading', '불러오는 중(빈 막대)', { state: 'loading' }),
      board('board-error', '못 불러옴(다시 불러오기에 포커스)', { state: 'error' }),
      board('board-empty', '빈 순위표', { state: 'empty' }),
      board('board-s', '등급 탭 S', { state: 'board', tab: 'S', me: 'none' }),
      board('board-a', '등급 탭 A(내 줄 14위)', { state: 'board', tab: 'A', me: 'out' }),
      board('board-b', '등급 탭 B', { state: 'board', tab: 'B', me: 'none' }),
      board('board-long', '긴 닉네임(12자, 한글·영문·넓은 라틴)', { state: 'board', me: 'out', long: true }),
      board('board-tie', '같은 시각(2·3위)', { state: 'board', me: 'out', tie: true }),
    ],
  },
  {
    title: '설정 화면 「계정」 줄',
    states: [
      { name: 'settings-guest', what: '로그인 전(로그인 단추에 포커스)', show: () => showSettings({ kind: 'guest' }, 'login') },
      { name: 'settings-member', what: '로그인(닉네임 · 로그아웃 · 계정 지우기)', show: () => showSettings({ kind: 'member', nickname: MY_NICK }, 'logout') },
      { name: 'settings-logout', what: '로그아웃 확인(한 번 더 누르기)', show: () => showSettings({ kind: 'member', nickname: MY_NICK, armed: true }, 'logout') },
      { name: 'settings-long', what: '긴 닉네임(12자)으로 로그인', show: () => showSettings({ kind: 'member', nickname: '오늘도한계를넘는드라이버' }, 'remove') },
    ],
  },
];

const ALL = SECTIONS.flatMap((s) => s.states);
(window as unknown as { __lb: { states: string[] } }).__lb = { states: ALL.map((s) => s.name) };

function index(): void {
  setPlate('menu', 'sunset');
  const page = h('div', 'lab-index k-root', uiRoot);
  h('h1', 'k-title', page, '온라인 기록판 시안');
  h('p', 'lab-index__lead', page, '상태를 고르세요. 주소 뒤에 &focus=칸 · &tod=day|sunset · &arrive=1(순위가 들어오는 연출) · &fail=…');
  for (const s of SECTIONS) {
    const sec = h('section', 'lab-index__sec', page);
    h('h2', 'lab-index__h', sec, s.title);
    const ul = h('ul', 'lab-index__list', sec);
    for (const st of s.states) {
      const li = h('li', '', ul);
      const a = h('a', 'lab-index__a', li, st.name);
      a.href = `?state=${st.name}`;
      h('span', 'lab-index__what', li, st.what);
    }
  }
}

const name = params.get('state');
const found = ALL.find((s) => s.name === name);
if (found) {
  document.title = `${found.name} — Leaderboard Lab`;
  found.show();
} else index();
// 스크린샷 스크립트가 기다리는 표시: 글꼴까지 다 들어왔다.
void document.fonts.ready.then(() => (document.documentElement.dataset.labReady = '1'));
