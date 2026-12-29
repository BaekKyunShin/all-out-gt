import '../kit/tokens.css';
import '../kit/kit.css';
import './menu.css';
import { CARS } from '../../data/cars';
import type { BoardCourse } from '../../online/api';
import { paintFor, setPaint, type SaveStore } from '../../save/store';
import type { CarSpec } from '../../sim/vehicle/types';
import { h } from '../kit/dom';
import { FocusScope, type FocusMark } from '../kit/focus';
import { dirFromCode, isBackCode, isFieldKey, isSelectCode, isTyping } from '../kit/focusNav';
import { settleTrackMaps, stagger, trackMapNames } from '../kit/parts';
import { PromptBar } from '../kit/promptBar';
import { isLoginGate, type LoginGate } from '../online/accountModel';
import { sceneOf, setupDeskOf, type Scene } from '../online/setupDesk';
import { ScreenHistory } from './history';
import { PAINTS } from './model';
import { canStay, roomPlace, type LobbyScreen, type RoomPlace } from './roomPlace';
import { account } from './screens/account';
import { isGuest } from './screens/common';
import { credits } from './screens/credits';
import { friends } from './screens/friends';
import { garage } from './screens/garage';
import { leaderboard } from './screens/leaderboard';
import { weatherFor } from './screens/leaderboardModel';
import { main } from './screens/main';
import { pause } from './screens/pause';
import { quality } from './screens/quality';
import { records } from './screens/records';
import { results } from './screens/results';
import { room } from './screens/room';
import { settings } from './screens/settings';
import { challenge, setup } from './screens/setup';
import { title } from './screens/title';
import type { AccountIntent, MenuContext, MenuHandlers, MenuScreen, RaceKind, ScreenHandle, ScreenRender } from './types';

export { PAINTS } from './model';
export type { AccountIntent, MenuContext, MenuHandlers, MenuOnline, MenuScreen, RaceKind, ScreenHandle, ScreenRender } from './types';

const SCREENS: Readonly<Record<MenuScreen, ScreenRender>> = { title, main, garage, setup, challenge, records, settings, credits, pause, results, quality, account, leaderboard, friends, room };

/**
 * 이력이 비었을 때 뒤로(Esc/Backspace) 가는 곳: 그 화면의 윗단계. 평소에는 온 화면(이력)으로 돌아간다.
 * 일시정지는 레이스로 돌아가고, 타이틀·결과는 뒤가 없다. 랭킹 화면은 openLeaderboard(go)로만 열려 늘 온 화면이 이력에 있다.
 * 계정 화면은 이력 없이 열리는 때가 로그인 문뿐이다(일시정지·결과의 트랙·차 바꾸기 — 가려던 기록 도전의 윗단계로, 초대 링크 — 메인으로).
 */
const PARENT: Readonly<Partial<Record<MenuScreen, MenuScreen>>> = {
  main: 'title',
  garage: 'main',
  setup: 'main',
  challenge: 'main',
  records: 'main',
  settings: 'main',
  credits: 'main',
  quality: 'setup',
  account: 'main',
  friends: 'main',
  room: 'friends',
};

/** 이 화면에 닿으면 이력을 비우고 친구 방에서도 나온다(메뉴의 출발점 — 화면 없이 방에 남아 있지 않게). */
const HOME: ReadonlySet<MenuScreen> = new Set<MenuScreen>(['title', 'main']);

/**
 * 기록 도전 밖: 이 화면에 닿으면 고른 상대를 지운다 — 이번 도전이 끝났다(1-c 설계 2-2). 설정 Esc → 메인 · 기록 화면에서 연 설정의 Esc ·
 * 일시정지 「메뉴로」가 모두 여기를 지난다. 차고 · 랭킹 · 결과 · 일시정지 · 계정 · 품질 안내는 도전 안에서도 오가므로 남긴다
 * (그 밖의 화면은 메인을 거쳐야 닿는다). 코스를 바꿀 때 지우는 것은 설정 화면.
 */
const OUTSIDE_CHALLENGE: ReadonlySet<MenuScreen> = new Set<MenuScreen>(['title', 'main', 'records']);

/** 조용히 다시 그리기 전 화면에서 적어 두는 것: 스크롤 영역(.k-scroll)의 자리(차례대로)와 보이던 트랙 머리 지도(이름). */
interface Still {
  scroll: readonly number[];
  maps: readonly string[];
}

function stillOf(view: HTMLElement): Still {
  return { scroll: [...view.querySelectorAll<HTMLElement>('.k-scroll')].map((el) => el.scrollTop), maps: trackMapNames(view) };
}

/**
 * 조용히 다시 그린 화면(redraw): 진입 연출(.k-enter)을 떼고, 스크롤 영역을 보던 자리로(차례대로 — 개수가 다르면 짜임이 달라 두지 않는다).
 * 트랙 지도도 같은 규칙: 전에도 서 있던 지도(같은 트랙)는 그리기 연출 없이 다 그린 꼴로, 처음 나타나는 지도(기록 화면의 못 받음 →
 * 다시 불러오기 → 받는 중 · 받은 답에 늘어난 트랙)는 그려진다.
 */
function still(view: HTMLElement, was: Still): void {
  for (const el of view.querySelectorAll('.k-enter')) el.classList.remove('k-enter');
  const areas = view.querySelectorAll<HTMLElement>('.k-scroll');
  if (areas.length === was.scroll.length) areas.forEach((el, i) => (el.scrollTop = was.scroll[i]!));
  settleTrackMaps(view, was.maps);
}

/**
 * 메뉴(타이틀 → 메인 → 레이스 설정·기록 도전(↔ 차 고르기 garage) → (품질 안내) → 출발), 기록·설정·크레딧, 일시정지, 결과 뒤 행동.
 * 3D 장면은 뒤에서 계속 그려지고 메뉴는 그 위에 겹친 DOM이다. 장면이 주인공이라 화면 가장자리(왼쪽·아래)만 쓴다.
 *
 * 이 클래스는 화면 전환·키 입력 분배·조작 안내 줄·진입 연출만 맡는다. 화면 내용은 `screens/<이름>.ts`.
 *
 * ── 화면 모듈 계약 (`types.ts`) ──────────────────────────────────────────
 *   export const <이름>: ScreenRender = (ctx, root) => ScreenHandle
 *
 * - root: 화면 전체를 덮는 빈 `section.mn-screen.mn-screen--<이름>`. 화면이 바뀌면 메뉴가 통째로 지운다.
 * - ctx(MenuContext): 저장 데이터(`save`), 고른 차(`car`·`selectCar`·`selectPaint`), 전환(`go`·`back` — 아래 "뒤로 가기",
 *   계정 화면은 `openAccount(의도)` — 화면은 `accountIntent`로 읽고 할 일을 마치면 `closeAccount`, 랭킹 화면은 `openLeaderboard(코스)` — 화면은 `boardCourse`로 읽고
 *   줄을 고르면 `openChallenge(코스)`로 그 코스의 기록 도전 설정),
 *   게임 동작(`startRace`·`startChallenge`·`restart`·`toMenu`·`toSetup`·`resume`·`on.previewConditions`),
 *   지금 준비 중인 종류(`preparing` — 레이스 설정·기록 도전 중 마지막으로 연 것, 친구 방에 있으면 방), 포커스 범위(`focus`), `setPrompts`.
 * - 돌려주는 ScreenHandle: `prompts`(조작 안내 줄), `focus?`(처음 포커스할 항목), `onKey?`(공통 처리보다 먼저, true면 끝),
 *   `dispose?`(정리).
 * - 값 하나를 바꿀 때 화면을 다시 그리지 않는다(`ctx.go(같은 화면)` 금지): 바뀐 글자·클래스만 고친다.
 *   그래야 진입 연출이 다시 돌지 않고 포커스가 남는다. 목록을 갈아 끼웠으면 `ctx.focus.refresh()`.
 *   화면의 짜임이나 보이는 값이 통째로 바뀔 때만(기록 화면의 받는 중 → 채움) `ctx.redraw()` — 진입 연출(이미 보이던 트랙 지도의 그리기 포함) 없이 이력·포커스 자리·스크롤 그대로.
 * - 진입 연출: 차례로 떠오를 요소에 `.k-enter`(순서는 문서 순서, 메뉴가 `stagger`로 매긴다).
 * - 포커스 가능한 것은 킷 부품(`button.k-f`)으로 만든다. 그러면 방향키·마우스 올림·Enter가 저절로 된다(`kit/focus.ts`).
 *
 * ── 뒤로 가기 (`history.ts`) ─────────────────────────────────────────────
 *   `ctx.go`로 옮길 때마다 떠나는 화면과 그때의 포커스 자리를 이력에 쌓고, 뒤로(Esc·Backspace·`ctx.back`)는 그것을 꺼내
 *   온 화면으로 돌아가 떠날 때의 항목에 포커스를 둔다. 같은 화면은 이력에 한 번만 남는다. 차를 다 고르면 뒤로가 아니라 온 설정 화면을 새로 연다(`ctx.carDone` — 포커스는 출발).
 *   메인·타이틀에 닿거나 메뉴가 숨으면(레이스 시작) 이력을 비운다. 밖에서 `show()`로 바로 띄운 화면은 이력이 없어
 *   그 화면의 윗단계(PARENT)로 간다.
 *
 * ── 로그인 문 (계정 기록 설계 4절) ───────────────────────────────────────
 *   손님(온라인 기록판이 있고 로그인 전)이 기록 도전·기록·랭킹·친구 방을 열려 하면 `open`이 계정 화면을 대신 연다(까닭 한 줄 — 화면마다 검사하지 않는다).
 *   로그인하면 가려던 화면으로(`closeAccount`), Esc는 계정 화면을 연 화면으로(출발이 문에 걸렸으면 그 앞 화면 — 문에 걸린 화면은 이력에서 뺀다). 뒤로는 로그인 문에 닿지 않는다(그사이 로그아웃했으면
 *   이력의 로그인해야 열리는 화면을 건너뛴다). 기록 도전 출발(`start` — 설정의 출발 · 품질 안내 · App의 다시 열린 바로 출발)과
 *   다시 시작(결과·일시정지의 ⌫)도 그사이 다른 탭에서 로그아웃했으면 문을 지난다(기록 도전 설정을 열려 한 것과 같다 — 자동 주행만 문 없이).
 *
 * ── 친구 방 (`roomPlace.ts`) ─────────────────────────────────────────────
 *   들어가기(friends)와 대기실(room)은 어느 쪽을 열려 하든 방 연결(online.room)의 모습이 정한다: 방에 서기 전과 끝난 뒤에는 들어가기 화면이
 *   기다림과 까닭을 보이고(손님에게도), 로그인을 기다리던 방이면 로그인한 뒤 이어서 들어간다. 대기실을 보는 동안 방이 끝나면 메뉴가 옮긴다.
 *   대기실에서 들어가기 화면이나 메인·타이틀로 물러나면 방에서 나온다. 차 고르기 · 레이스 설정은 다녀오는 화면이라 남는다: 다 고르거나 Esc면 대기실로
 *   돌아오고, 그동안 방이 끝나거나 방장이 바뀌면 메뉴가 옮긴다(canStay). 방에 있는 동안 배경은 방의 설정을 따른다(showScene).
 *
 * ── 키 (전 화면 공통, `KeyboardEvent.code`) ──────────────────────────────
 *   ↑↓←→ / WASD 포커스 이동(위아래는 끝에서 돌고, 좌우는 끝에서 멈춘다) · Tab/Shift+Tab 다음·이전 정거장 ·
 *   Enter/Space 선택 · Esc/Backspace 뒤로 · 마우스 올림 = 포커스, 클릭 = 선택.
 *   글을 쓰는 칸(input·textarea)에 있을 때는 Esc(뒤로)·Tab·↑↓(칸 사이)만 받고 Enter는 칸에 맡긴다(폼이면 보내기).
 *   글자·Space·Backspace·←→는 칸의 것이고 화면 키(onKey)에도 가지 않는다. 한글 조합 중이면 아무 키도 받지 않는다.
 *   글을 쓰는 칸은 `.k-f`로 만든다(흰 판·↑↓·Tab이 닿고, 눌러도 포커스가 판이 있는 항목으로 되돌아가지 않는다).
 *   메뉴가 숨어 있을 때(레이스 중)는 Esc(일시정지)만 듣고 나머지는 건드리지 않는다.
 */
export class Menu {
  private readonly root: HTMLDivElement;
  private readonly save: SaveStore;
  private readonly on: MenuHandlers;
  private readonly bar: PromptBar;
  private readonly focus: FocusScope;
  private readonly ctx: MenuContext;
  private readonly history = new ScreenHistory<MenuScreen, FocusMark | null>();
  private screen: MenuScreen = 'title';
  private view: HTMLElement | null = null;
  private handle: ScreenHandle | null = null;
  private carIndex: number;
  /** 지금 준비 중인 종류(마지막으로 연 설정 화면). 차를 다 고르고 돌아갈 곳·품질 안내의 출발이 따른다. */
  private preparing: RaceKind = 'race';
  /** 계정 화면을 연 까닭(마지막 openAccount · 로그인 문). */
  private accountIntent: AccountIntent = { kind: 'login' };
  /** 랭킹 화면이 볼 코스(마지막 openLeaderboard). */
  private boardCourse: BoardCourse | undefined;
  /** 랭킹 화면을 연 화면(마지막 openLeaderboard) — 줄을 고른 뒤 기록 도전 설정으로 가는 길이 이것으로 갈린다(openChallenge). */
  private boardFrom: MenuScreen = 'main';
  /** 대기실과 거기서 다녀오는 화면에 있는 동안 방을 듣는 것을 끊는다. */
  private unwatchRoom: (() => void) | undefined;
  /** 배경에 걸어 둔 친구 방의 트랙과 조건. 방에 있지 않으면 null이다(그때 배경은 저장된 마지막 것 — 레이스 설정 화면이 직접 바꾼다). */
  private scene: Scene | null = null;

  constructor(parent: HTMLElement, save: SaveStore, handlers: MenuHandlers) {
    this.root = h('div', 'mn k-root', parent);
    // 필요할 때 show()로 띄운다. 주소로 바로 레이스를 열면 끝까지 숨어 있어야 장면을 덮지 않는다.
    this.root.hidden = true;
    this.save = save;
    this.on = handlers;
    this.carIndex = Math.max(0, CARS.findIndex((c) => c.id === save.data.last.carId));
    this.bar = new PromptBar(this.root, 'mn-bar');
    this.focus = new FocusScope(this.root);
    this.ctx = this.makeContext();
    // 레이스 설정에서 시간대·날씨를 바꾸면(저장 데이터가 바뀐다) 뿌리의 장면 조건도 따라 고친다.
    save.subscribe(() => this.markConditions());
    handlers.onFullscreen?.(() => this.bar.refresh());
    window.addEventListener('keydown', (e) => this.onKey(e));
    // Space를 뗄 때 브라우저가 버튼을 한 번 더 누르지 않게 한다(선택은 누를 때 직접 처리한다).
    this.root.addEventListener('keyup', (e) => {
      if (e.code === 'Space') e.preventDefault();
    });
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  get car(): CarSpec {
    return CARS[this.carIndex]!;
  }

  /** 지금 타는 차의 색(차마다 저장한다). 기본 색이면 undefined. */
  get paint(): number | undefined {
    return paintFor(this.save.data, this.car.id);
  }

  /** 화면을 바로 띄운다(앱이 부른다: 타이틀·메인·결과·일시정지). 지나온 이력은 버린다. mark = 포커스를 둘 자리(페이지를 다시 열기 전의 자리). */
  show(screen: MenuScreen, mark: FocusMark | null = null): void {
    this.history.clear();
    this.open(screen, mark);
  }

  /** 숨긴다. fade = 바로 닫되 지금 모습만 서서히 옅어진다(대기실에서 장면이 끊기지 않고 레이스로 이어질 때). */
  hide({ fade = false } = {}): void {
    if (fade && this.visible) this.fadeOut();
    this.history.clear();
    this.dropView();
    this.focus.clear();
    this.root.hidden = true;
  }

  /**
   * 앞으로(화면의 ctx.go와 같다 — App이 주소로 연 기록 도전을 메인 위에 열 때도): 지금 화면과 포커스 자리를 이력에 남기고 옮긴다.
   * 로그인 문을 지난다(open).
   */
  go(screen: MenuScreen): void {
    this.history.leave({ screen: this.screen, memo: this.focus.mark() }, screen);
    this.open(screen);
  }

  /**
   * 계정 화면을 연다(화면의 ctx.openAccount와 같다): 지금 화면이 이력에 남아 닫으면(Esc) 그 화면으로 돌아간다 — 결과 화면에서 열어도
   * 게임을 메뉴 배경으로 돌리지 않는다(backToMenu를 거치면 결과 판의 순위 열쇠가 지워진다). 온라인 기록판이 없거나 로그인 전의 계정 지우기면 아무 일도 없다.
   */
  openAccount(intent: AccountIntent): void {
    const online = this.on.online;
    if (!online) return;
    if (intent.kind === 'delete' && online.account.nickname === undefined) return;
    this.accountIntent = intent;
    this.go('account');
  }

  /**
   * 랭킹 화면을 연다(화면의 ctx.openLeaderboard와 같다): openAccount처럼 지금 화면이 이력에 남아 Esc로 그 화면으로 돌아가고,
   * 결과 화면에서 열어도 게임을 메뉴 배경으로 돌리지 않는다(결과 판·순위 줄이 그대로 남는다). 온라인 기록판이 없으면 아무 일도 없다.
   */
  openLeaderboard(course: BoardCourse): void {
    if (!this.on.online) return;
    this.boardCourse = { trackId: course.trackId, surface: course.surface };
    this.boardFrom = this.screen;
    this.go('leaderboard');
  }

  /**
   * 랭킹에서 줄을 고른 뒤 그 코스의 기록 도전 설정을 연다(화면의 ctx.openChallenge — 1-c 설계 2-1): 고른 트랙·날씨를 그 코스로(날씨는 노면에 맞춘다 — weatherFor.
   * 배경의 트랙은 설정 화면이 열며 맞추고, 날씨는 여기서 — 결과 화면 길이면 게임을 메뉴 배경으로 돌린 뒤에: 돌릴 때 기다리던 미리보기를 버린다). 포커스는 출발.
   * 랭킹 화면은 이력에 남기지 않는다 — 설정이 랭킹 자리를 갈음한다: 기록 도전 설정에서 연 랭킹이면 그 설정으로 돌아간 꼴(이력의 옛 자리를 빼고 다시 연다 —
   * 뒤로는 그 설정의 뒤로), 기록 화면에서 열었으면 뒤로가 기록 화면, 결과 화면에서 열었으면 「M 트랙·차 바꾸기」와 같은 길(결과 판을 떠난다 — 뒤로는 메인).
   */
  private openChallenge(course: BoardCourse): void {
    const now = this.save.data.last.weather;
    const weather = weatherFor(course.surface, now);
    this.save.update((d) => {
      d.last.trackId = course.trackId;
      d.last.weather = weather;
    });
    if (this.boardFrom === 'results') this.ctx.toSetup('challenge');
    else {
      this.history.forget('challenge');
      this.open('challenge');
    }
    if (weather !== now) this.on.previewConditions(this.save.data.last.timeOfDay, weather);
  }

  /**
   * 뒤에 깔린 장면의 조건(시간대·날씨)을 뿌리에 적어 둔다 — 메뉴 배경은 마지막으로 고른 조건으로, 친구 방에 있으면 방의 조건으로 떠 있다.
   * 가림막 세기가 이것을 따른다(menu.css: 낮 눈·안개는 짙게, 노을·밤은 옅게).
   */
  private markConditions(): void {
    const { timeOfDay, weather } = this.scene ?? this.save.data.last;
    this.root.dataset.tod = timeOfDay;
    this.root.dataset.weather = weather;
  }

  /** 배경을 친구 방의 설정에 맞추고(방장이 고르는 중이면 고른 것), 방에서 나왔으면 저장된 마지막 것으로 되돌린다. */
  private showScene(): void {
    const room = this.on.online?.room;
    const config = room && setupDeskOf(room).config;
    const scene = config ? sceneOf(config) : null;
    if (JSON.stringify(scene) !== JSON.stringify(this.scene)) {
      this.scene = scene;
      const { trackId, timeOfDay, weather } = scene ?? this.save.data.last;
      this.on.previewTrack(trackId);
      this.on.previewConditions(timeOfDay, weather);
    }
    this.markConditions();
  }

  /**
   * 화면을 그린다. mark = 돌아온 화면에서 포커스를 둘 자리(떠날 때 적어 둔 것).
   * 로그인 문: 손님이 기록 도전·기록·랭킹·친구 방을 열려 하면(어느 길로 오든 — 메인·기록 화면 줄·트랙·차 바꾸기·L·뒤로) 계정 화면을 대신 연다.
   * 로그인하면 계정 화면이 closeAccount로 가려던 화면을 연다. 문에 걸린 화면은 이력에서 뺀다 — 이력을 거치지 않고 연 길(품질 안내의 출발이
   * 그 앞 기록 도전 설정을 다시 여는 것)에서 남아 있으면 로그인 뒤 그 화면의 뒤로가 같은 화면으로 간다.
   * 친구 방의 두 화면은 방 연결이 정한 쪽을 연다(roomPlace).
   * was가 있으면 같은 화면을 조용히 다시 그린다(redraw — still): 진입 연출 없이, 스크롤 영역(.k-scroll)은 차례대로 그 자리 그대로(개수가 같을 때).
   */
  private open(screen: MenuScreen, mark: FocusMark | null = null, was?: Still): void {
    const from = this.visible ? this.screen : undefined;
    const gate = this.loginGate(screen);
    if (gate) {
      this.history.forget(gate.then);
      this.accountIntent = { kind: 'login', ...gate };
      this.open('account');
      return;
    }
    const place = this.placeOf(screen);
    if (place && 'open' in place && place.open !== screen) {
      this.history.forget(place.open);
      screen = place.open;
      mark = null;
    }
    if (HOME.has(screen)) this.history.clear();
    if (HOME.has(screen) || screen === 'setup') this.preparing = 'race';
    else if (screen === 'challenge') this.preparing = 'challenge';
    this.dropView();
    // 앞 화면(설정)을 치운 뒤에 — 사라질 목표 줄을 다시 그리지 않게.
    if (OUTSIDE_CHALLENGE.has(screen)) this.on.online?.rival.choose(undefined);
    const act = HOME.has(screen) ? 'leave' : place && 'act' in place ? place.act : undefined;
    if (act && !was) this.on.online?.room?.[act]();
    // 화면보다 먼저 듣는다: 끝난 방을 대기실이 그리기 전에 옮긴다.
    if (screen === 'room' || (this.ctx.preparing === 'room' && (screen === 'garage' || screen === 'setup' || screen === 'quality'))) {
      this.unwatchRoom = setupDeskOf(this.on.online!.room!).watch(() => this.roomChanged(screen));
    }
    // 새 화면은 포커스 없이 그린다: 앞 화면(조용히 다시 그리면 같은 화면의 옛 줄)의 포커스가 새 화면이 처음 거는 안내 줄을 정하지 않게.
    // 포커스는 그린 뒤 reset이 두고(focusin), 화면은 그것을 따라 안내 줄을 고친다 — 포커스를 두지 않으면 안내 줄도 포커스 없는 꼴 그대로다.
    this.focus.clear();
    this.screen = screen;
    this.root.hidden = false;
    this.root.dataset.screen = screen;
    this.showScene();
    this.on.stage(screen);
    const view = h('section', `mn-screen mn-screen--${screen}`);
    this.root.insertBefore(view, this.bar.el);
    this.view = view;
    const handle = SCREENS[screen](this.ctx, view);
    this.handle = handle;
    if (was) still(view, was);
    else stagger(view);
    this.bar.set(handle.prompts);
    this.focus.reset(view, handle.focus, mark, !was);
    if (from === 'settings' && screen === 'main') this.on.leftSettings?.(this.focus.mark());
  }

  /**
   * 지금 화면을 조용히 다시 그린다(화면의 ctx.redraw — 짜임이 통째로 바뀔 때): 이력·포커스 자리·스크롤은 그대로, 진입 연출(이미 보이던 지도의 그리기 포함)은 없다.
   * 메뉴가 숨어 있으면(레이스 중) 아무것도 하지 않는다 — 레이스 위에 메뉴가 뜨지 않게.
   */
  private redraw(): void {
    if (!this.visible || !this.view) return;
    this.open(this.screen, this.focus.mark(), stillOf(this.view));
  }

  /** 손님이 열려 하는 로그인해야 열리는 화면(아니면 undefined). 온라인 기록판이 없으면(시험·옛 경로) 로그인할 길이 없어 문도 없다. */
  private loginGate(screen: MenuScreen): { then: LoginGate; host?: string } | undefined {
    const place = this.placeOf(screen);
    if (place) return 'gate' in place ? { then: place.gate, host: place.host } : undefined;
    return isGuest(this.on) && isLoginGate(screen) ? { then: screen } : undefined;
  }

  /** 친구 방의 화면이면 실제로 열 것(roomPlace), 다른 화면이면 undefined. */
  private placeOf(screen: MenuScreen): RoomPlace | undefined {
    if (screen !== 'friends' && screen !== 'room') return undefined;
    return roomPlace(screen, this.on.online?.room?.view() ?? null, isGuest(this.on));
  }

  /** 대기실이나 거기서 다녀오는 화면을 보는 동안 방이 바뀌었다: 더 있을 수 없게 됐으면 대기실로, 방이 끝났으면 들어가기 화면으로 옮긴다. */
  private roomChanged(screen: LobbyScreen): void {
    if (canStay(screen, this.on.online!.room!.view())) return this.showScene();
    this.history.forget('room'); // 옮긴 화면의 뒤로가 이력의 대기실로 가지 않게
    this.open('room');
  }

  /**
   * 할 일을 마친 계정 화면을 닫는다(로그인 성공 · 다른 탭 로그인 · 계정 지우기 끝): 로그인 문으로 열었으면 가려던 화면으로 —
   * 계정 화면은 이력에 남지 않아 그 화면의 뒤로는 계정 화면을 연 화면이다. 아니면 온 화면으로(뒤로와 같다).
   */
  private closeAccount(): void {
    const intent = this.accountIntent;
    if (intent.kind === 'login' && intent.then) this.open(intent.then);
    else this.back();
  }

  /** 지금 모습을 베껴 그 위에서 옅어지게 한다. 베끼면 친 글과 스크롤한 자리가 빠진다. */
  private fadeOut(): void {
    const gone = this.root.cloneNode(true) as HTMLElement;
    gone.classList.add('mn-gone');
    gone.inert = true;
    gone.setAttribute('aria-hidden', 'true');
    this.root.after(gone);
    const copies = gone.querySelectorAll<HTMLElement>('*');
    this.root.querySelectorAll<HTMLElement>('*').forEach((el, i) => {
      const copy = copies[i]!;
      if (el.scrollTop > 0) copy.scrollTop = el.scrollTop;
      if (el instanceof HTMLInputElement) (copy as HTMLInputElement).value = el.value;
    });
    gone.addEventListener('animationend', (e) => e.target === gone && gone.remove());
  }

  private dropView(): void {
    this.unwatchRoom?.();
    this.unwatchRoom = undefined;
    this.handle?.dispose?.();
    this.handle = null;
    this.view?.remove();
    this.view = null;
  }

  private makeContext(): MenuContext {
    // 화면 모듈에는 메뉴 자신이 아니라 필요한 것만 넘긴다.
    const menu = this;
    const toSetup = (kind: RaceKind): void => {
      this.on.backToMenu();
      this.show(kind === 'challenge' ? 'challenge' : 'setup');
    };
    return {
      save: this.save,
      on: this.on,
      focus: this.focus,
      get car() {
        return menu.car;
      },
      get carIndex() {
        return menu.carIndex;
      },
      get preparing() {
        return menu.on.online?.room?.view() ? 'room' : menu.preparing;
      },
      get accountIntent() {
        return menu.accountIntent;
      },
      get boardCourse() {
        return menu.boardCourse;
      },
      go: (screen) => this.go(screen),
      openAccount: (intent) => this.openAccount(intent),
      closeAccount: () => this.closeAccount(),
      openLeaderboard: (course) => this.openLeaderboard(course),
      openChallenge: (course) => this.openChallenge(course),
      back: () => this.back(),
      redraw: () => this.redraw(),
      carDone: () => {
        // 뒤로가 아니라 새로 연다: 포커스가 「차 바꾸기」로 돌아가면 다음 Enter가 이 화면을 또 연다
        const { preparing } = this.ctx, to = preparing === 'race' ? 'setup' : preparing;
        this.history.forget(to);
        this.open(to);
      },
      selectCar: (index) => {
        this.carIndex = ((index % CARS.length) + CARS.length) % CARS.length;
        this.save.update((d) => (d.last.carId = this.car.id));
        this.on.preview(this.car.id, this.paint);
      },
      selectPaint: (index) => {
        const { color } = PAINTS[Math.min(PAINTS.length - 1, Math.max(0, index))]!;
        this.save.update((d) => setPaint(d, this.car.id, color));
        this.on.preview(this.car.id, this.paint);
      },
      startRace: () => this.start('race'),
      startChallenge: () => this.start('challenge'),
      restart: () => {
        // 기록 도전 다시 시작도 로그인 문을 지난다: 그사이 다른 탭에서 로그아웃했으면 메뉴로 돌아가 기록 도전 설정을 연다(문이 계정 화면으로).
        // 자동 주행은 손님도 메모리 사본으로 달리므로 문 없이 다시 시작한다(주행 중 ⌫와 같다).
        if (this.on.raceKind?.() === 'challenge' && !this.on.autopilot && this.loginGate('challenge')) {
          toSetup('challenge');
          return;
        }
        this.hide();
        this.on.restart();
      },
      toMenu: () => {
        this.on.backToMenu();
        this.show('main');
      },
      toSetup,
      resume: () => {
        this.hide();
        this.on.resume();
      },
      setPrompts: (prompts) => this.bar.set(prompts),
    };
  }

  /**
   * 출발(레이스·기록 도전 — 화면의 ctx.startRace·startChallenge, App이 품질을 바꾼 뒤 마지막 설정으로 출발할 때도 이 길이라 로그인 문을 지난다):
   * 처음 출발할 때 이 PC에 낮은 품질을 권하면 먼저 묻는다(답하면 qualityAdvice가 비어 다시 묻지 않는다).
   * 품질 안내 화면은 preparing(지금 준비 중인 종류)으로 출발한다.
   * 기록 도전은 로그인 문을 지난다(그사이 다른 탭에서 로그아웃했으면 기록 도전 설정을 열려 한 것처럼 계정 화면 — 로그인하면 설정).
   * 메뉴가 숨어 있으면(App의 다시 열린 바로 출발) 메인 위에 연다(배경은 메인 구도, Esc로 메인).
   * 친구 방에 있으면 혼자 출발하지 않고 대기실로 돌아간다: 방에 남은 채 달리면 친구들이 오지 않을 사람을 기다린다.
   */
  start(kind: RaceKind): void {
    if (this.on.online?.room?.view()) return this.open('room');
    if (kind === 'challenge' && this.loginGate('challenge')) {
      if (!this.visible) this.show('main');
      this.open('challenge');
      return;
    }
    if (this.screen !== 'quality' && this.on.qualityAdvice?.(true)) {
      this.preparing = kind;
      this.go('quality');
      return;
    }
    this.hide();
    if (kind === 'challenge') this.on.startChallenge();
    else this.on.start();
  }

  private back(): void {
    if (this.screen === 'pause') {
      this.ctx.resume();
      return;
    }
    // 뒤로는 로그인 문에 닿지 않는다: 그사이 로그아웃했으면(다른 탭) 로그인해야 열리는 화면은 건너뛴다.
    let prev = this.history.back();
    while (prev && this.loginGate(prev.screen)) prev = this.history.back();
    if (prev) {
      this.open(prev.screen, prev.memo);
      return;
    }
    let to = PARENT[this.screen];
    while (to && this.loginGate(to)) to = PARENT[to];
    if (to) this.open(to);
  }

  private onKey(e: KeyboardEvent): void {
    // 글을 쓰는 칸(계정 카드의 닉네임·비밀번호): 글자·Space·Backspace·←→는 칸의 것이다(화면 키·이동·선택·뒤로가 아니다).
    // Esc·Enter·Tab·↑↓만 아래로 내려온다 — 한글 조합 중이면 그것도 칸의 것.
    if (isFieldKey(e)) return;
    if (!this.visible) {
      // 레이스 중: 일시정지 키만 듣는다(주행 키를 가로채지 않는다).
      if (e.code === 'Escape' && this.on.canPause()) {
        this.on.pause();
        this.show('pause');
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (this.handle?.onKey?.(e)) {
      e.preventDefault();
      return;
    }
    const dir = dirFromCode(e.code);
    if (dir) {
      e.preventDefault();
      this.focus.move(dir);
      return;
    }
    if (e.code === 'Tab') {
      // 브라우저에 맡기면 실제 포커스만 판을 떠나 메뉴 밖으로 나간다: 다음(Shift면 이전) 정거장으로 직접 옮긴다.
      e.preventDefault();
      this.focus.tab(e.shiftKey);
      return;
    }
    if (isSelectCode(e.code)) {
      // 글을 쓰는 칸의 Enter는 칸의 기본 동작에 맡긴다(폼이면 보내기). 화면이 먼저 받고 싶으면 onKey에서.
      if (isTyping(e)) return;
      // 버튼의 기본 동작(키로 누르기)을 막고 직접 누른다: 포커스를 잃었어도 되고, 두 번 눌리지 않는다.
      e.preventDefault();
      if (!e.repeat) this.focus.activate();
      return;
    }
    if (isBackCode(e.code)) {
      e.preventDefault();
      if (!e.repeat) this.back();
    }
  }
}
