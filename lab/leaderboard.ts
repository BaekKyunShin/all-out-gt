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
import { DRIVERS, shortName } from '../src/data/drivers';
import { TRACKS } from '../src/data/tracks';
import type { ApiFailure } from '../src/online/api';
import type { Board, BoardRow, RaceResult, RankState } from '../src/online/types';
import { GhostStore, type GhostEntry, type SubmitResult } from '../src/save/ghostStore';
import { AccountState } from '../src/online/account';
import { accountKey } from '../src/save/accountKeys';
import { DeferredWriter } from '../src/save/deferredWriter';
import { STILL_MOTION } from '../src/save/ghostTestKit';
import { RaceStore } from '../src/save/raceStore';
import { MemStorage } from '../src/save/storageTestKit';
import { SaveStore } from '../src/save/store';
import type { AssistLevel } from '../src/sim/vehicle/assistLevels';
import { SIM_VERSION } from '../src/sim/version';
import { BOARD_LABEL, GUEST_RACE_NOTE, RELOAD_LABEL } from '../src/ui/copy';
import { ChallengeResult } from '../src/ui/hud/ChallengeResult';
import { Results, type ResultRow } from '../src/ui/hud/Results';
import { h } from '../src/ui/kit/dom';
import { FocusScope } from '../src/ui/kit/focus';
import { dirFromCode } from '../src/ui/kit/focusNav';
import { TRACK_MAP_H, stagger } from '../src/ui/kit/parts';
import { retryKeyLabel } from '../src/ui/kit/platform';
import { PromptBar, type Prompt } from '../src/ui/kit/promptBar';
import { MOVE_V } from '../src/ui/menu/screens/common';
import { PICK_MOVE, stepTab } from '../src/ui/menu/screens/leaderboardModel';
import { main } from '../src/ui/menu/screens/main';
import { records } from '../src/ui/menu/screens/records';
import { settings } from '../src/ui/menu/screens/settings';
import { challenge } from '../src/ui/menu/screens/setup';
import { trackHeadData } from '../src/ui/menu/screens/setupModel';
import type { MenuContext, MenuOnline, MenuRecords, RecordsLoad, RivalView, ScreenRender } from '../src/ui/menu/types';
import { AccountCard, type AccountCardView } from '../src/ui/online/accountCard';
import {
  ACCOUNT_TEXT,
  LOGIN_REASON,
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
import { boardView, firstPick, type BoardLine, type ClassTab } from '../src/ui/online/boardModel';
import { LeaderboardView, type BoardState } from '../src/ui/online/leaderboardView';

/*
 * 온라인 기록판 시안(설계 2-0 · 계획 Task 5.2): 모든 상태를 가짜 데이터로 한 페이지에서 고른다.
 * 화면 부품은 src/ui/online(게임이 그대로 쓴다), 이 파일은 가짜 데이터·메뉴 틀(가림막·조작 안내 줄·포커스 판)·배경판만.
 * 배경판(lab/plates): 실제 게임(높은 품질)에서 UI를 걷고 찍은 장면 — 메뉴 = 기록 화면 구도, 결과 = 기록 도전 결승 직후.
 *
 * 주소: /lab/leaderboard.html                      상태 목록
 *       ?state=<이름>                               그 상태(목록의 이름)
 *       &focus=<칸>                                 포커스(흰 판) 자리 — 카드: seg·nick·password·again·submit / 설정: login·logout·remove·quality /
 *                                                   순위: retry / row:<n>(n번째 줄, 0부터 — 줄을 고르는 상태) / none(판 없이)
 *       &tod=day|sunset                            배경판(기본: 결과 = 낮, 메뉴 = 노을)
 *       &from=results|settings|board               계정 카드를 연 곳(기본 결과 화면, 계정 지우기는 설정)
 *       &arrive=1|<초>                             순위 줄: 빈자리로 시작해 0.9초(또는 그 초) 뒤 숫자가 들어온다(실제 흐름)
 *       &fail=server|auth|limited|offline          계정 카드에서 보내면 나올 실패(기본: 계정 만들기 server, 로그인·지우기 auth)
 * 계정 기록(로그인 필수 · 서버 원본 — 계정 기록 계획 Task 3.1)의 새 상태는 「계정 기록 —」 묶음들. 랜딩(site/)의 내 기록 카드는 이 페이지에 없다 —
 * 실제 서버 「내 기록」으로 그린다(site/auth.ts, 개발·미리보기 서버의 /api로 가입해 보거나 e2e/site.spec.ts).
 * 상대 겨루기(1-c — 랭킹 줄 고르기 · 기록 도전 설정 목표 줄)는 「상대 겨루기 —」 묶음들. 줄을 고르는 상태에서 Enter(또는 클릭)를 누르면 그 줄로
 * 기록 도전 설정(goal-flow — 받는 중 1.2초 → 준비, 내 줄이면 상대 없이)을 연다(키 처리 · 실제 연결은 Task 3.3·3.4 — 여기서는 화면만).
 * 키(대충 — 실제 입력 규칙은 메뉴가 맡는다): ↑↓ 항목 · ←→ 등급 탭/값(랭킹 화면은 Q/E도) · Enter 다음 칸/보내기 · Tab 다음 칸.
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
  // 내가 12위 밖이면 서버가 내 바로 위 줄도 준다(1-c — Board.above): 나보다 조금 빠른 A 등급 차(「전체」·A 탭 어디서나 그 탭의 줄).
  if (me && opts.me!.rank >= 12) board.above = row({ nickname: ABOVE_NICK, carId: 'nissan-gtr-nismo', assists: 1, lapMs: me.lapMs - 213.4 }, opts.me!.rank - 1);
  return board;
}

/** 내 바로 위 줄의 닉네임(가짜 명단 POOL에 없는 사람). */
const ABOVE_NICK = '파도타기';

/** 내 기록: 911 GT3 RS(A) 1:37.118 — 전체 37위, A 14위(두 탭 모두 10위보다 느리다 — A 10위 1:36.354). */
const ME_OUT: Record<ClassTab, { rank: number; lapMs: number; carId: string } | null> = {
  all: { rank: 37, lapMs: 97_118.6, carId: 'porsche-911-gt3-rs' },
  S: null,
  A: { rank: 14, lapMs: 97_118.6, carId: 'porsche-911-gt3-rs' },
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

/** 결과 화면의 조작 안내 줄(기록 도전): ⌫ 다시 시작 · M 트랙·차 바꾸기 · Esc 메뉴로 · L 랭킹(그 코스의 랭킹 화면 — 게임은 screens/results.ts). */
function resultPrompts(): Prompt[] {
  return [
    { keys: [RETRY], label: '다시 시작' },
    { keys: ['M'], label: '트랙·차 바꾸기' },
    { keys: ['Esc'], label: '메뉴로' },
    { keys: [LOGIN_KEY], label: BOARD_LABEL },
  ];
}

// ── 결과 판 + 순위 줄 ──────────────────────────────────────────────────────

const submit = (o: Partial<SubmitResult>): SubmitResult => ({ newBest: false, carBest: false, prevBestMs: undefined, prevCarBestMs: undefined, ...o });
const OUTCOME = {
  best: outcomeView(submit({ newBest: true, carBest: true, prevBestMs: 92_410, prevCarBestMs: 92_410 }), 91_990),
  first: outcomeView(submit({ newBest: true, carBest: true }), 92_410),
  carBest: outcomeView(submit({ carBest: true, prevBestMs: 92_410, prevCarBestMs: 95_612 }), 95_200),
} satisfies Record<string, OutcomeView>;

/**
 * 기록 도전 결과 판(HUD 그대로 — 순위 줄은 ChallengeResult가 시각 줄들 바로 아래에 둔다). &arrive=N이면 빈자리로 시작해
 * N초 뒤(1이면 0.9초) 순위가 들어온다(실제 흐름 — Hud.setChallengeRank와 같은 길).
 */
function resultPanel(outcome: OutcomeView, state: RankState | undefined): ChallengeResult {
  const hud = h('div', 'hud', uiRoot);
  const result = new ChallengeResult(hud);
  const arrive = Number(params.get('arrive') ?? 0);
  if (arrive > 0 && state) {
    result.show({ ...outcome, online: { kind: 'pending' } });
    setTimeout(() => result.setRank(state), arrive === 1 ? 900 : arrive * 1000);
  } else result.show({ ...outcome, online: state });
  return result;
}

function showResult(outcome: OutcomeView, state: RankState | undefined): void {
  setPlate('result', params.get('tod') ?? 'day');
  resultPanel(outcome, state);
  const f = menuFrame('results', 'day');
  f.bar.set(resultPrompts());
}

// ── 계정 카드 ─────────────────────────────────────────────────────────────

const TAKEN = new Set(['speedster', 'kairo', '레드라인']);

interface CardSetup extends Partial<AccountCardView> {
  mode: AccountCardView['mode'];
  focus?: string;
  /** 카드를 연 곳(주소의 &from=이 먼저). 기본: 계정 지우기는 설정, 그 밖은 결과 화면. */
  from?: string;
}

function showCard(setup: CardSetup): void {
  const from = params.get('from') ?? setup.from ?? (setup.mode === 'delete' ? 'settings' : 'results');
  const tod = params.get('tod') ?? (from === 'results' ? 'day' : 'sunset');
  if (from === 'results') {
    // 결과 화면에서 연 카드: 달리는 사이 로그아웃해 못 올린 판에서 L 랭킹이 로그인 문에 걸렸다.
    setPlate('result', tod);
    resultPanel(OUTCOME.first, { kind: 'failed' });
  } else setPlate('menu', tod);
  const f = menuFrame('account', tod);
  const place = h('div', 'ol-card-place', f.view);

  const v: AccountCardView = { nick: '', nickCheck: { kind: 'idle' }, password: '', again: '', nickname: MY_NICK, ...setup };
  const form = (): CardForm => ({ mode: v.mode, nick: v.nickCheck, nickValue: v.nick, password: v.password, again: v.again, age: v.age, busy: v.busy, locked: v.locked });
  let typedAt = 0;
  let checkTimer = 0;
  // 조작 안내 줄: ↑↓ 항목 · (세그먼트에 있을 때만) ←→ 계정 만들기·로그인 · Enter 다음/보내기(할 일이 있을 때만) · Esc 닫기.
  const prompts = (): void => {
    const cur = card.fieldOf(f.focus.current);
    const enter = enterLabel(form(), cur);
    f.bar.set([
      MOVE_V,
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
    onAge(on) {
      v.age = on;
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
    else if (to === 'check') card.age.click();
    else if (to) f.focus.focus(card.stops[to]);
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

// ── 랭킹 ─────────────────────────────────────────────────────────────────

interface BoardSetup {
  tab?: ClassTab;
  state: 'board' | 'loading' | 'error' | 'empty';
  /**
   * 내 줄: out = 10위 밖(전체 37위 · A 14위 — 바로 위 줄과 함께), r11·r12 = 11위·12위(10위와 순위가 이어진다), top = 1위, in = 3위, none = 없음,
   * solo·few = 몇 명뿐인 순위표(지금 실제 게임처럼 — 나 혼자 1위 · 셋 중 3위).
   */
  me?: 'out' | 'top' | 'in' | 'none' | 'r11' | 'r12' | 'solo' | 'few';
  long?: boolean;
  tie?: boolean;
  /**
   * 줄을 고르는 화면(1-c): 처음 포커스할 줄 — first = 처음 연 모습(내 바로 위 사람, 내가 1위면 내 줄, 내 줄이 없으면 1위 — firstPick, 사용자 결정 3.6),
   * me = 내 줄, other = 10위 안 남의 줄(4위), above = 내 바로 위. 탭을 바꾸면 다시 처음 포커스 규칙. 없으면 읽는 표(칩·안내 줄 없음).
   */
  pick?: 'first' | 'me' | 'other' | 'above';
}

/** 몇 명뿐인 순위표(지금 실제 게임처럼, 해안 마름 911): solo = 나 혼자(1위), few = 셋(내가 3위). */
function smallBoard(kind: 'solo' | 'few'): Board {
  const row = (rank: number, nickname: string, lapMs: number, me = false): BoardRow => ({ rank, nickname, lapMs, carId: 'porsche-911-gt3-rs', assists: 1, me });
  const top = kind === 'solo' ? [row(1, MY_NICK, 74_799.2, true)] : [row(1, 'Kairo', 74_799.2), row(2, '새벽질주', 75_412.6), row(3, MY_NICK, 76_020.4, true)];
  return { top, total: top.length, me: top.at(-1)! };
}

function boardFor(tab: ClassTab, s: BoardSetup): BoardState {
  if (s.state === 'loading') return { kind: 'loading' };
  if (s.state === 'error') return { kind: 'error' };
  if (s.state === 'empty') return { kind: 'board', view: boardView({ top: [], total: 0 }, tab) };
  if (s.me === 'solo' || s.me === 'few') return { kind: 'board', view: boardView(smallBoard(s.me), tab) };
  // 11위·12위: 10위 바로 뒤의 시각으로.
  const tenth = (): number => fakeBoard(tab, { me: null }).top[9]!.lapMs;
  const me =
    s.me === 'none'
      ? null
      : s.me === 'top'
        ? { rank: 1, lapMs: CLASS_BASE.S - 278.4, carId: 'porsche-911-gt3-rs' }
        : s.me === 'in'
          ? { rank: 3, lapMs: 0, carId: 'porsche-911-gt3-rs' }
          : s.me === 'r11' || s.me === 'r12'
            ? { rank: s.me === 'r11' ? 11 : 12, lapMs: tenth() + (s.me === 'r11' ? 96.2 : 241.7), carId: 'porsche-911-gt3-rs' }
            : ME_OUT[tab];
  const board = fakeBoard(tab, { me, long: s.long, tie: s.tie });
  // 12위: 바로 위(11위)는 10위와 나 사이 시각.
  if (s.me === 'r12' && board.above) board.above.lapMs = tenth() + 133.9;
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
  h('h1', 'k-title mn-head k-enter', f.view, BOARD_LABEL);
  const place = h('div', 'ol-lb-place k-enter', f.view);
  let tab: ClassTab = s.tab ?? 'all';
  // 줄을 고르는 화면(1-c): ↑↓ 상대 · ←→ 등급 · Esc 뒤로(Enter는 포커스한 줄 끝 칩이 알린다 — 같은 뜻이 두 번이라 뺀다, 사용자 결정 3.6).
  const prompts = (): Prompt[] => [
    // ↑↓는 옮길 줄이 있을 때만(고를 줄 둘 이상 — 나 혼자면 뺀다, 메뉴와 같은 규칙).
    ...(s.pick && view.rows.length > 1 ? [PICK_MOVE] : []),
    { keys: ['←', '→'], label: '등급' },
    ...(s.state === 'error' ? [{ keys: ['Enter'], label: RELOAD_LABEL }] : []),
    { keys: ['Esc'], label: '뒤로' },
  ];
  const draw = (state: BoardState): void => {
    view.set({ track: TRACK_HEAD, surface: '마른 노면', tab, state });
    f.bar.set(prompts());
    f.focus.refresh();
  };
  /** 처음 포커스할 줄(firstPick — 내 바로 위 사람, 내가 1위면 내 줄, 내 줄이 없으면 1위). */
  const first = (state: BoardState): HTMLElement | undefined => (state.kind === 'board' ? view.rows[firstPick(state.view)] : undefined);
  // 탭을 바꾸면 잠깐 빈 막대(실제 요청처럼) → 그 등급의 순위표(줄을 고르는 화면이면 다시 처음 포커스 규칙).
  const go = (next: ClassTab): void => {
    if (next === tab) return;
    tab = next;
    draw({ kind: 'loading' });
    setTimeout(() => {
      const state = boardFor(tab, s);
      draw(state);
      if (s.pick) f.focus.focus(first(state) ?? null, { instant: true });
    }, 450);
  };
  const view = new LeaderboardView(place, { onTab: go, onRetry: () => draw({ kind: 'loading' }), ...(s.pick ? { onPick: pickLine } : {}) });
  const opened = boardFor(tab, s);
  draw(opened);
  stagger(f.view);
  const key = params.get('focus');
  const rowAt = key?.startsWith('row:') ? view.rows[Number(key.slice(4))] : undefined;
  const picked =
    s.pick === 'other'
      ? view.rows[3]
      : s.pick === 'above'
        ? view.rows.at(-2)
        : s.pick === 'me'
          ? view.rows.find((r) => r.classList.contains('is-me'))
          : s.pick === 'first'
            ? first(opened)
            : undefined;
  f.focus.reset(f.view, key === 'retry' || (s.state === 'error' && key !== 'none') ? view.retry : key === 'none' ? false : (rowAt ?? picked ?? false));
  // 등급 탭: ←→(안내 줄) — 차고처럼 Q/E도 같다(L6).
  addEventListener('keydown', (e) => {
    const dir = e.code === 'KeyQ' ? 'left' : e.code === 'KeyE' ? 'right' : dirFromCode(e.code);
    if (dir !== 'left' && dir !== 'right') return;
    const t = stepTab(tab, dir === 'right' ? 1 : -1);
    if (t) go(t);
  });
  labKeys(f, { horizontal: false });
}

/** 줄을 골랐다(시안): 남의 줄이면 그 사람과 겨루는 기록 도전 설정(받는 중 → 준비), 내 줄이면 상대 없이(내 최고 기록과). */
function pickLine(l: BoardLine): void {
  const car = CARS.find((c) => c.shortName === l.car)?.id ?? 'porsche-911-gt3-rs';
  const q = l.me ? 'state=goal-mine' : `state=goal-flow&nick=${encodeURIComponent(l.nickname)}&lap=${l.lapMs}&car=${car}`;
  location.search = `?${q}`;
}

// ── 기록 도전 설정 목표 줄(1-c 설계 2-3 — 랭킹에서 고른 상대) ────────────────

/** 시안의 상대: 랭킹 「전체」 탭 2위(가짜 순위표 그대로 — 주소 &nick·&lap·&car로 바꾼다). */
function fakeRival(state: RivalView['state']): RivalView {
  const second = fakeBoard('all', { me: null }).top[1]!;
  const nickname = params.get('nick') ?? second.nickname;
  const lapMs = Number(params.get('lap') ?? second.lapMs);
  const carId = params.get('car') ?? second.carId;
  return {
    choice: { trackId: 'coast', surface: 'dry', nickname, lapMs },
    state,
    ...(state === 'loading' ? {} : state === 'ready' ? { lapMs, carId } : {}),
  };
}

/**
 * 기록 도전 설정(게임과 같은 화면 모듈 screens/setup의 challenge — 가짜 MenuContext): 해안 · 맑음 · 911 GT3 RS, 고른 상대는 rival(없으면 상대 없이).
 * copy = 내 계정 사본(없으면 이 코스 기록이 없는 사본). 목표 줄은 상대 상태가 바뀌어도 스스로 다시 그리지 않는다(구독은 Task 3.4) — 흐름은 이 시안이 다시 그린다.
 */
function showChallengeSetup(rival: RivalView | undefined, copy: MenuRecords = emptyRecords()): void {
  uiRoot.replaceChildren();
  const tod = params.get('tod') ?? 'sunset';
  setPlate('menu', tod);
  const f = menuFrame('challenge', tod);
  const save = new SaveStore(new MemStorage());
  save.update((d) => {
    d.last.trackId = 'coast';
    d.last.weather = 'clear';
    d.last.timeOfDay = tod === 'day' ? 'day' : 'sunset';
    d.last.carId = 'porsche-911-gt3-rs';
  });
  const account = new AccountState(new MemStorage());
  account.set({ id: 1, nickname: MY_NICK });
  const never = <T>(): Promise<T> => new Promise<T>(() => {});
  const online: MenuOnline = {
    api: { nickname: never, signup: never, login: never, logout: never, deleteAccount: never, board: never },
    account,
    loggedIn: () => {},
    accountDeleted: () => {},
    resultShown: () => false,
    onResult: () => () => {},
    challengeCourse: () => undefined,
    onUploaded: () => () => {},
    rival: { choose: () => {}, view: () => rival, subscribe: () => () => {} },
  };
  const ctx = {
    save,
    car: CARS.find((c) => c.id === 'porsche-911-gt3-rs')!,
    carIndex: 0,
    on: { records: () => copy, previewTrack: () => {}, previewConditions: () => {}, online },
    focus: f.focus,
    back: () => {},
    go: () => {},
    openLeaderboard: () => {},
    startChallenge: () => {},
    setPrompts: (p: readonly Prompt[]) => f.bar.set(p),
  } as unknown as MenuContext;
  const handle = challenge(ctx, f.view);
  f.bar.set(handle.prompts);
  stagger(f.view);
  f.focus.reset(f.view, handle.focus);
  labKeys(f);
}

/** 이 코스(해안 마름) 기록이 없는 계정 사본. */
function emptyRecords(): MenuRecords {
  const writer = new DeferredWriter(() => false);
  return { ghosts: new GhostStore(new MemStorage(), accountKey(1, 'ghosts'), writer), race: new RaceStore(new MemStorage(), accountKey(1, 'race'), writer) };
}

/** 실제 흐름(줄을 고른 직후): 받는 중으로 열고 1.2초 뒤 준비(되살리기까지 — 실제로는 약 1초 안). */
function showGoalFlow(): void {
  showChallengeSetup(fakeRival('loading'), fakeRecords());
  setTimeout(() => showChallengeSetup(fakeRival('ready'), fakeRecords()), 1200);
}

// ── 설정 화면 「계정」 줄 ─────────────────────────────────────────────────

/**
 * 설정 화면(게임과 같은 길 — 5.7부터 settings.ts가 「계정」 줄·설명 칸을 직접 그린다): 가짜 온라인 기록판의 로그인 상태로 그리고,
 * 확인 상태(armed)는 로그아웃 단추를 한 번 누른 모습이다. 로그아웃을 두 번 누르면 로그인 전으로 바뀐다(가짜 API는 늘 성공).
 */
function showSettings(account: AccountRowView, defaultFocus: string): void {
  const tod = params.get('tod') ?? 'sunset';
  setPlate('menu', tod);
  const f = menuFrame('settings', tod);
  const save = new SaveStore(new MemStorage());
  const state = new AccountState(new MemStorage());
  if (account.kind === 'member') state.set({ id: 1, nickname: account.nickname });
  const never = <T>(): Promise<T> => new Promise<T>(() => {});
  const online: MenuOnline = {
    api: { nickname: never, signup: never, login: never, logout: async () => ({ ok: true, value: null }), deleteAccount: never, board: never },
    account: state,
    loggedIn: () => {},
    accountDeleted: () => {},
    resultShown: () => false,
    onResult: () => () => {},
    challengeCourse: () => undefined,
    onUploaded: () => () => {},
    rival: { choose: () => {}, view: () => undefined, subscribe: () => () => {} },
  };
  const ctx = {
    save,
    on: { online },
    focus: f.focus,
    back: () => {},
    go: () => {},
    openAccount: () => {},
    setPrompts: (p: readonly Prompt[]) => f.bar.set(p),
  } as unknown as MenuContext;
  const handle = settings(ctx, f.view);
  f.bar.set(handle.prompts);
  stagger(f.view);
  const button = (label: string): HTMLElement | null =>
    [...f.view.querySelectorAll<HTMLElement>('.ol-acrow__btn')].find((b) => b.textContent === label && !b.hidden) ?? null;
  const key = params.get('focus') ?? defaultFocus;
  const target: Record<string, HTMLElement | null> = {
    login: button('로그인'),
    logout: button('로그아웃'),
    remove: button('계정 지우기'),
    quality: f.view.querySelector<HTMLElement>('.k-seg__opt.is-selected'),
  };
  f.focus.reset(f.view, key === 'none' ? false : (target[key] ?? null));
  if (account.kind === 'member' && account.armed) target.logout?.click();
  labKeys(f);
}

// ── 계정 기록(로그인 필수 · 서버 원본 — Task 3.1): 로그인 전 레이스 결과 · 메인 카드 · 기록 화면 받기 ────────

let raceNo = 0;
/** 레이스 한 판(이 PC에서 낸 판 — 계정 사본에 더한다). */
function raceResult(trackId: string, lapMs: number | null, over: Partial<RaceResult> = {}): RaceResult {
  raceNo++;
  return { id: `00000000-0000-4000-8000-${String(raceNo).padStart(12, '0')}`, trackId, carId: 'porsche-911-gt3-rs', timeOfDay: 'sunset', weather: 'clear', bestLapMs: lapMs, won: false, distanceKm: 10.5, ...over };
}

/** 기록 도전 한 칸 최고(움직임은 멈춘 차 한 프레임 — 화면에는 시각·차만 보인다). */
function ghostEntry(over: Partial<GhostEntry>): GhostEntry {
  return { format: 1, sim: SIM_VERSION, trackId: 'coast', surface: 'dry', carId: 'porsche-911-gt3-rs', paint: -1, timeOfDay: 'day', weather: 'clear', assists: 1, lapMs: 92_410, date: '2026-12-13T09:00:00.000Z', motion: STILL_MOTION, inputs: '', marks: '', ...over };
}

/** 가짜 계정 사본(로그인한 계정 1): 해안 레이스 최고 1:31.482(우승 포함 12판) · 도심 1:04.905 · 기록 도전 칸 셋. */
function fakeRecords(): MenuRecords {
  const writer = new DeferredWriter(() => false);
  const race = new RaceStore(new MemStorage(), accountKey(1, 'race'), writer);
  const ghosts = new GhostStore(new MemStorage(), accountKey(1, 'ghosts'), writer);
  race.add(raceResult('coast', 91_482.6, { won: true }));
  for (let i = 0; i < 7; i++) race.add(raceResult('coast', 93_000 + i * 410, { won: i % 3 === 0 }));
  race.add(raceResult('city', 64_905.2, { carId: 'mclaren-720s', timeOfDay: 'night', weather: 'rain', won: true, distanceKm: 9.9 }));
  for (let i = 0; i < 3; i++) race.add(raceResult('city', 66_200 + i * 530, { carId: 'mclaren-720s', distanceKm: 9.9 }));
  ghosts.submit(ghostEntry({ lapMs: 92_410 }));
  ghosts.submit(ghostEntry({ surface: 'wet', weather: 'rain', carId: 'nissan-gtr-nismo', lapMs: 97_863 }));
  ghosts.submit(ghostEntry({ trackId: 'city', carId: 'mclaren-720s', lapMs: 65_118 }));
  return { ghosts, race };
}

/**
 * 메뉴 화면 하나를 게임과 같은 모듈로 그린다(가짜 MenuContext — 화면이 쓰는 것만). copy = 지금 계정 사본(없으면 로그인 전 — 메인은 온라인 기록판이
 * 있는 손님이라 다음 레이스 카드가 손님 꼴), load = 기록 화면의 「내 기록」 받기 상태(사본이 없을 때).
 */
function showMenuScreen(screen: 'main' | 'records', render: ScreenRender, opts: { copy?: MenuRecords; load?: RecordsLoad } = {}): Frame {
  const tod = params.get('tod') ?? 'sunset';
  setPlate('menu', tod);
  const f = menuFrame(screen, tod);
  const save = new SaveStore(new MemStorage());
  const ctx = {
    save,
    on: {
      records: () => opts.copy,
      recordsLoad: () => opts.load,
      canFullscreen: () => true,
      toggleFullscreen: () => {},
      // 메인 손님: 온라인 기록판이 있고 로그인 전(손님 판정 isGuest가 보는 것만)
      online: screen === 'main' && !opts.copy ? ({ account: new AccountState(new MemStorage()) } as unknown as MenuOnline) : undefined,
    },
    focus: f.focus,
    back: () => {},
    go: () => {},
    openAccount: () => {},
    openLeaderboard: () => {},
    setPrompts: (p: readonly Prompt[]) => f.bar.set(p),
  } as unknown as MenuContext;
  const handle = render(ctx, f.view);
  f.bar.set(handle.prompts);
  stagger(f.view);
  const key = params.get('focus');
  f.focus.reset(f.view, key === 'none' ? false : handle.focus);
  labKeys(f);
  return f;
}

/** 레이스 결과표(HUD 그대로): 8대 · 내가 2위. 드라이버는 가상 명단, 팀 색은 피트 간판의 팀 색. */
const TEAM_COLOR: Record<string, string> = {
  VEL: '#c8102e',
  NOR: '#0b3d91',
  AUR: '#00a19c',
  IRN: '#2b2d31',
  SOL: '#ffcc00',
  KES: '#1f7a3a',
  MER: '#5b2a86',
  TIT: '#c9ced6',
};
const RACE_CARS = ['ferrari-812-competizione', 'porsche-911-gt3-rs', 'mclaren-720s', 'lamborghini-aventador-svj', 'nissan-gtr-nismo', 'audi-r8-v10', 'bmw-m4-csl', 'ford-mustang-gt500'];

function raceRows(): ResultRow[] {
  const name = (id: string): string => {
    const c = CARS.find((x) => x.id === id);
    return c ? `${c.brand} ${c.model}` : id;
  };
  return RACE_CARS.map((carId, i) => {
    const player = i === 1;
    const d = DRIVERS[i * 3]!; // 팀마다 세 명이라 셋씩 건너뛰면 팀이 겹치지 않는다
    return {
      position: i + 1,
      name: name(carId),
      ...(player ? {} : { driver: shortName(d), tag: d.tag, color: TEAM_COLOR[d.team] }),
      timeMs: 281_406 + i * 1_870 + i * i * 410,
      bestLapMs: 91_482 + ((i * 2711) % 2200) + (player ? -380 : 0),
      isPlayer: player,
    };
  });
}

/**
 * 레이스 결과: guest = 로그인 전(결과표 아래 한 줄 GUEST_RACE_NOTE + 조작 안내 줄 「L 로그인」 — 3.2 검토가 고른 자리) ·
 * member = 로그인(한 줄도 L도 없다 — 지금 모습).
 */
function showRaceResult(kind: 'guest' | 'member'): void {
  setPlate('result', params.get('tod') ?? 'day');
  const hud = h('div', 'hud', uiRoot);
  new Results(hud).show(raceRows(), '레이스 결과', {
    position: 2,
    total: 8,
    // 배경판은 네오 시티 결승 직후(낮)
    subtitle: `${TRACKS.find((t) => t.id === 'city')!.name.ko} · 3랩 · 낮 · 맑음`,
    ...(kind === 'guest' ? { note: GUEST_RACE_NOTE } : {}),
  });
  const f = menuFrame('results', 'day');
  const login: Prompt[] = kind === 'guest' ? [{ keys: [LOGIN_KEY], label: '로그인' }] : [];
  f.bar.set([{ keys: [RETRY], label: '다시 시작' }, { keys: ['M'], label: '트랙·차 바꾸기' }, { keys: ['Esc'], label: '메뉴로' }, ...login]);
}

/** 계정 카드 — 로그인 문(손님이 기록 도전 · 기록 · 랭킹을 골랐다): 메인에서 연 카드(배경은 메뉴판). */
const gate = (name: string, what: string, reason: keyof typeof LOGIN_REASON, setup: Partial<CardSetup> = {}): State => ({
  name,
  what,
  show: () => showCard({ mode: 'signup', from: 'main', reason: LOGIN_REASON[reason], ...setup }),
});

// ── 시안 키(대충): 실제 입력 규칙(입력칸에서 키 가로채지 않기 — 5.1)은 메뉴가 맡는다 ──

/** 지금 그린 틀의 키 듣기(같은 상태를 다시 그리면 — 기록 화면 다시 불러오기 — 옛 틀의 듣기는 끊는다). */
let labKeysOff: AbortController | undefined;

function labKeys(f: Frame, opts: { horizontal?: boolean; enter?: () => void } = {}): void {
  const horizontal = opts.horizontal ?? true;
  labKeysOff?.abort();
  labKeysOff = new AbortController();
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
  }, { signal: labKeysOff.signal });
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
      rank('rank-up', '오름 「37위 → 12위 ▲25」 + 조작 안내 줄 「L 랭킹」', OUTCOME.best, { kind: 'rank', rank: 12, prevRank: 37, total: 1284, lapMs: 91_990 }),
      rank('rank-debut', '처음 — 「12위 NEW」', OUTCOME.first, { kind: 'rank', rank: 12, total: 1284, lapMs: 92_410 }),
      rank('rank-same', '신기록인데 순위 그대로(숫자만 — 남이 앞지른 경합으로 내려가도 이 모습)', OUTCOME.best, { kind: 'rank', rank: 12, prevRank: 12, total: 1284, lapMs: 91_990 }),
      rank('rank-top1', '1위로 오름', OUTCOME.best, { kind: 'rank', rank: 1, prevRank: 3, total: 1284, lapMs: 91_990 }),
      rank('rank-third', '3위로 오름', OUTCOME.best, { kind: 'rank', rank: 3, prevRank: 9, total: 1284, lapMs: 91_990 }),
      rank('rank-failed', '못 올림(인터넷·서버·로그인 풀림)', OUTCOME.best, { kind: 'failed' }),
      rank('rank-version', '새 버전', OUTCOME.best, { kind: 'version' }),
      rank('rank-rejected', '확인 안 됨', OUTCOME.best, { kind: 'rejected' }),
      rank('rank-carbest', '이 차로만 빠른 판 — 랭킹 순위가 바뀌지 않아 줄 없음(올리기는 뒤에서)', OUTCOME.carBest, { kind: 'rank', rank: 12, prevRank: 12, total: 1284, lapMs: 95_200 }),
    ],
  },
  {
    title: '랭킹 화면',
    states: [
      board('board', '10명(1~3위 메달) + 내 줄(37위, 10위 밖)', { state: 'board', me: 'out' }),
      board('board-me-in', '내가 10위 안(3위 — 흰 판 위의 동메달)', { state: 'board', me: 'in' }),
      board('board-me-top', '내가 1위(흰 판 위의 금메달)', { state: 'board', me: 'top' }),
      board('board-loading', '불러오는 중(빈 막대)', { state: 'loading' }),
      board('board-error', '못 불러옴(다시 불러오기에 포커스)', { state: 'error' }),
      board('board-empty', '빈 랭킹', { state: 'empty' }),
      board('board-s', '등급 탭 S', { state: 'board', tab: 'S', me: 'none' }),
      board('board-a', '등급 탭 A(내 줄 14위)', { state: 'board', tab: 'A', me: 'out' }),
      board('board-b', '등급 탭 B', { state: 'board', tab: 'B', me: 'none' }),
      board('board-long', '긴 닉네임(12자, 한글·영문·넓은 라틴)', { state: 'board', me: 'out', long: true }),
      board('board-tie', '같은 시각(2·3위)', { state: 'board', me: 'out', tie: true }),
    ],
  },
  {
    title: '상대 겨루기(1-c) — 랭킹 줄 고르기(↑↓ · Enter — 포커스한 줄 끝 「Enter 도전」 · 표 아래 안내 한 줄, 사용자 결정 3.6)',
    states: [
      board('pick-above', '처음 연 모습: 내 바로 위(36위)에 포커스 — 37위 나(「⋮」 + 36위 바로 위 + 37위), 줄 끝 「Enter 도전」 · 표 아래 안내 줄', { state: 'board', me: 'out', pick: 'first' }),
      board('pick-me', '내 줄(37위)에 포커스(옅은 판 대신 흰 판) — 칩도 같은 「Enter 도전」(내 최고 기록과 겨룬다)', { state: 'board', me: 'out', pick: 'me' }),
      board('pick-other', '10위 안 남의 줄(4위)에 포커스 — 내 줄은 옅은 판 + 굵은 글자', { state: 'board', me: 'out', pick: 'other' }),
      board('pick-no-me', '처음 연 모습 — 그 탭에 내 줄이 없으면 1위에 포커스(등급 탭 S)', { state: 'board', tab: 'S', me: 'none', pick: 'first' }),
      board('pick-me-in', '내가 10위 안(3위)이고 내 줄에 포커스(흰 판 위의 동메달 — 처음 연 모습은 2위)', { state: 'board', me: 'in', pick: 'me' }),
      board('pick-me-top', '내가 1위: 포커스가 없는 내 줄도 시각은 전체 최고 보라(포커스는 4위)', { state: 'board', me: 'top', pick: 'other' }),
      board('pick-r11', '내가 11위: 10위와 이어져 「⋮」·바로 위 줄 없음 — 처음 연 모습은 10위', { state: 'board', me: 'r11', pick: 'first' }),
      board('pick-r12', '내가 12위: 바로 위는 11위라 「⋮」 없이 10명 → 11위 → 12위', { state: 'board', me: 'r12', pick: 'above' }),
      board('pick-a', '등급 탭 A(내 줄 14위 + 13위 바로 위)', { state: 'board', tab: 'A', me: 'out', pick: 'above' }),
      board('pick-long', '긴 닉네임(12자) 줄에 포커스', { state: 'board', me: 'out', long: true, pick: 'other' }),
      board('pick-solo', '나 혼자(1명 — 지금 실제 게임처럼): 처음 포커스는 내 줄(1위), 겨룰 사람이 없어 표 아래 안내 줄 없음(자리는 그대로) · 옮길 줄이 없어 조작 안내 줄에 ↑↓ 없음', { state: 'board', me: 'solo', pick: 'first' }),
      board('pick-few', '셋뿐(내가 3위) — 처음 연 모습: 바로 위 2위에 포커스', { state: 'board', me: 'few', pick: 'first' }),
    ],
  },
  {
    title: '상대 겨루기(1-c) — 기록 도전 설정 목표 줄(&nick=·&lap=·&car=로 상대를 바꾼다)',
    states: [
      { name: 'goal-loading', what: '받는 중: 목표 시각 자리 빈 막대 + 닉네임', show: () => showChallengeSetup(fakeRival('loading'), fakeRecords()) },
      { name: 'goal-ready', what: '준비: 상대 시각 + 「닉네임 · 차」(랭킹 2위 — 가짜 순위표)', show: () => showChallengeSetup(fakeRival('ready'), fakeRecords()) },
      {
        name: 'goal-ready-long',
        what: '준비 — 긴 닉네임(12자)·긴 차 이름',
        show: () => {
          const r = fakeRival('ready');
          showChallengeSetup({ ...r, choice: { ...r.choice, nickname: '오늘도한계를넘는드라이버' }, carId: 'mercedes-amg-gt-black-series' }, fakeRecords());
        },
      },
      { name: 'goal-failed', what: '못 받음 — 내 최고 기록(1:32.410)과 겨룬다는 한 줄', show: () => showChallengeSetup(fakeRival('failed'), fakeRecords()) },
      { name: 'goal-failed-first', what: '못 받음 — 이 코스 내 기록도 없을 때', show: () => showChallengeSetup(fakeRival('failed')) },
      { name: 'goal-mine', what: '상대 없음(랭킹에서 내 줄을 골랐다 — 지금 모습)', show: () => showChallengeSetup(undefined, fakeRecords()) },
      { name: 'goal-flow', what: '흐름: 받는 중 1.2초 → 준비(랭킹 줄 고르기의 Enter가 여는 곳)', show: () => showGoalFlow() },
    ],
  },
  {
    title: '설정 화면 「계정」 줄',
    states: [
      { name: 'settings-guest', what: '로그인 전(로그인 단추에 포커스) — 계정 기록 새 문구(기록이 계정에 남는다)', show: () => showSettings({ kind: 'guest' }, 'login') },
      { name: 'settings-member', what: '로그인(닉네임 · 로그아웃 · 계정 지우기)', show: () => showSettings({ kind: 'member', nickname: MY_NICK }, 'logout') },
      { name: 'settings-logout', what: '로그아웃 확인(한 번 더 누르기)', show: () => showSettings({ kind: 'member', nickname: MY_NICK, armed: true }, 'logout') },
      { name: 'settings-long', what: '긴 닉네임(12자)으로 로그인', show: () => showSettings({ kind: 'member', nickname: '오늘도한계를넘는드라이버' }, 'remove') },
    ],
  },
  {
    title: '계정 기록 — 로그인 요구(손님이 고르면 계정 카드가 대신 열림)',
    states: [
      gate('gate-challenge', '기록 도전 — 이 PC에서 처음(계정 만들기 탭)', 'challenge'),
      gate('gate-challenge-login', '기록 도전 — 로그인한 적 있음(로그인 탭, 닉네임 미리 채움 · 비밀번호에 포커스)', 'challenge', { mode: 'login', nick: MY_NICK }),
      gate('gate-records', '기록 화면 — 계정 만들기 탭', 'records'),
      gate('gate-records-login', '기록 화면 — 로그인 탭', 'records', { mode: 'login', nick: MY_NICK }),
      gate('gate-leaderboard', '랭킹(L) — 계정 만들기 탭', 'leaderboard'),
      gate('gate-leaderboard-login', '랭킹(L) — 로그인 탭', 'leaderboard', { mode: 'login', nick: MY_NICK }),
    ],
  },
  {
    title: '계정 기록 — 로그인 전 레이스',
    states: [
      { name: 'race-guest-note', what: '결과표 아래 한 줄 + 조작 안내 줄 「L 로그인」', show: () => showRaceResult('guest') },
      { name: 'race-member', what: '로그인(한 줄도 L도 없다 — 지금 모습)', show: () => showRaceResult('member') },
      { name: 'main-guest', what: '메인 「다음 레이스」 손님 꼴(최고 랩 칸 없음)', show: () => void showMenuScreen('main', main) },
      { name: 'main-member', what: '메인 「다음 레이스」 로그인(최고 랩 — 견주기용)', show: () => void showMenuScreen('main', main, { copy: fakeRecords() }) },
    ],
  },
  {
    title: '계정 기록 — 기록 화면 「내 기록」 받기',
    states: [
      { name: 'records-copy', what: '사본 있음(조용히 채움 — 평소 모습)', show: () => void showMenuScreen('records', records, { copy: fakeRecords() }) },
      {
        name: 'records-loading',
        what: '처음 받는 중 · 사본 없음(같은 짜임의 빈 막대, 포커스 없음)',
        show: () => void showMenuScreen('records', records, { load: { state: 'loading', retry: () => {} } }),
      },
      {
        name: 'records-failed',
        what: '못 받음 · 사본 없음(한 줄 + 다시 불러오기에 포커스 — 누르면 받는 중으로 바뀌었다가 다시 못 받음)',
        show: () => showRecordsFailed(),
      },
    ],
  },
];

/** 못 받음: 「다시 불러오기」를 누르면 받는 중(빈 막대)으로 다시 그렸다가 1.2초 뒤 다시 못 받음(실제 게임은 RecordSync 상태 — App recordsLoadOf). */
function showRecordsFailed(): void {
  const draw = (state: RecordsLoad['state']): void => {
    uiRoot.replaceChildren();
    showMenuScreen('records', records, {
      load: {
        state,
        retry: () => {
          draw('loading');
          setTimeout(() => draw('failed'), 1200);
        },
      },
    });
  };
  draw('failed');
}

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
