import './leaderboard.css';
import type { CarClass } from '../../sim/vehicle/types';
import { PICK_CHIP_LABEL, PICK_NOTE, RELOAD_LABEL } from '../copy';
import { h } from '../kit/dom';
import { button, trackHead, type TrackHeadData } from '../kit/parts';
import { keycap } from '../kit/promptBar';
import { CLASS_TABS, pickLines, type BoardLine, type BoardView, type ClassTab } from './boardModel';
import { medal } from './medal';

/**
 * 랭킹 화면의 판(설계 2-0 · 2-3): 코스 머리(지도 · 트랙 이름 · 노면 · 인원) + 등급 탭 → 순위표.
 * 화면 제목·조작 안내 줄·키는 메뉴 화면(5.6 `leaderboard`)이 맡고, 이것은 그 안의 판 하나만 그린다(시안 lab/leaderboard.ts도 같은 것을 부른다).
 *
 * 순위표 한 줄 = 순위 · 닉네임 · 차(등급 + 짧은 이름) · 시각 · 1위와의 차이. 숫자 열은 오른쪽 끝에 맞춘다(레이스 결과표와 같다).
 * 주행 보조 단계는 보이지 않는다(사용자 결정 2026-12-13).
 * 등급은 「전체」 탭에서만 차 이름 앞에 넓은 글꼴 글자 하나로(테두리 없이 — 키캡처럼 보이지 않게). 등급 탭(S·A·B)에서는 뺀다.
 * - 줄을 고를 수 있으면(onPick — 1-c 설계 2-1: 남의 줄은 상대로, 내 줄은 내 최고 기록과) 줄마다 포커스 대상이고 포커스는 흰 판(킷 그대로).
 *   그래서 내 줄은 흰 판이 아니라 옅은 판 + 굵은 글자다(흰 판은 늘 포커스 하나 — 내 줄에 포커스가 오면 옅은 판 대신 흰 판). 내 줄은 화면 읽기에도 aria-current로 알린다. 등급 탭은 포커스 판 없이 ←→로 바로 바뀐다.
 *   Enter가 하는 일은 그 자리에서 보인다(사용자 결정 3.6 — 판에 data-pick): 줄 끝 칸에 「[Enter] 도전」(포커스한 줄에만 — 내 줄도 같은 말),
 *   표 아래에 고정 안내 한 줄(PICK_NOTE — 나 말고 아무도 없으면 없다). 판 폭은 그대로 두고 열을 다시 나눠 칩 칸을 내고, 줄 높이를 줄여 안내 줄 자리를 낸다
 *   (leaderboard.css). 조작 안내 줄의 Enter 칸은 메뉴 화면이 뺀다(같은 뜻이 두 번).
 *   화면 읽기에는 고를 줄마다 aria-keyshortcuts="Enter"와, 안내 줄이 있을 때만 그 줄을 가리키는 aria-describedby(id는 판마다 다르다 — 판이 여럿이어도
 *   제 판의 안내 줄을 가리킨다)로 알린다. 칩은 화면 읽기가 건너뛴다.
 * - 순위 숫자는 오른쪽 끝을 맞추고, 1~3위는 그 숫자 왼쪽에 금·은·동 메달(숫자와 겹치지 않게 — medal.ts, 사용자 결정 2026-12-13).
 *   1위 시각은 전체 최고 보라.
 * - 내가 10위 밖이면 맨 아래에 내 줄, 내가 12위 밖이면 그 앞에 내 바로 위 줄(서버 Board.above). 상위 줄과 그 줄들 사이에 건너뛴 순위가 있으면 「⋮」 줄.
 * - 불러오는 동안은 같은 짜임의 빈 막대 열 줄. 빈 순위표·못 불러옴은 표 자리 가운데에 한 줄(못 불러옴은 다시 불러오기 단추).
 *   표 자리 높이는 늘 가장 긴 순위표(10줄 + ⋮ + 바로 위 + 내 줄, 줄을 고르는 판은 + 안내 줄)와 같다 — 탭을 오가도·줄이 적어도 판 높이가 그대로다(leaderboard.css `.ol-lb__body`).
 * 닉네임은 글자(textContent)로만 넣는다(설계 6절).
 */

export type BoardState = { kind: 'loading' } | { kind: 'error' } | { kind: 'board'; view: BoardView };

export interface LeaderboardData {
  /** 트랙 머리(지도 · 이름). sub는 이 판이 「노면 · 인원」으로 바꿔 쓴다. */
  track: TrackHeadData;
  /** 노면 이름(「마른 노면」). */
  surface: string;
  tab: ClassTab;
  state: BoardState;
  /** 보던 판을 바꿔 그린다(다시 물은 답): 줄이 떠오르는 연출 없이. */
  still?: boolean;
}

export interface LeaderboardHandlers {
  onTab(tab: ClassTab): void;
  onRetry(): void;
  /**
   * 줄을 골랐다(클릭 · 포커스한 줄에서 Enter — 메뉴의 공통 선택이 누른다). 주면 줄마다 포커스 대상(.k-f)이고 줄 끝 칩 · 표 아래 안내 줄이 있다.
   * 없으면 읽는 표(칩·안내 줄 없이 원래 열 폭 · 줄 높이).
   */
  onPick?(line: BoardLine): void;
}

const COLS: readonly string[] = ['순위', '닉네임', '차', '기록', '차이'];
/** 빈 막대 줄의 닉네임 폭(줄마다 다르게 — 한 덩어리 줄무늬로 보이지 않게). */
const SKEL_NICK = [0.62, 0.48, 0.7, 0.4, 0.56, 0.66, 0.44, 0.58, 0.5, 0.36];

function classMark(parent: Element, c: CarClass | undefined): void {
  if (!c) return;
  h('span', 'ol-cls k-wide', parent, c).setAttribute('aria-label', `${c} 등급`);
}

/** 판마다 다른 안내 줄 id를 내는 번호(판이 여럿이어도 줄의 aria-describedby가 겹치지 않게). */
let notes = 0;

/** 순위표 한 줄. noteId = 표 아래 안내 줄의 id(줄을 고르는 판에서 안내 줄이 있을 때만). */
function boardLine(parent: Element, l: BoardLine, onPick: ((line: BoardLine) => void) | undefined, noteId: string | undefined): HTMLElement {
  const row = h('div', `ol-lb__row${l.me ? ' is-me' : ''}${l.podium ? ' is-podium' : ''}`, parent);
  row.setAttribute('role', 'row');
  // 내 줄의 판은 눈에만 보인다 — 화면 읽기에도 「현재 항목」으로 알린다.
  if (l.me) row.setAttribute('aria-current', 'true');
  if (onPick) {
    // 포커스는 방향키(FocusScope)로만 옮긴다 — 브라우저 Tab 순서에는 넣지 않는다(다른 메뉴 부품과 같다).
    row.classList.add('k-f');
    row.tabIndex = -1;
    row.addEventListener('click', () => onPick(l));
    // 화면 읽기: Enter로 고르고, 고르면 무엇을 하는지는 표 아래 안내 줄이 말한다(나 말고 아무도 없어 안내 줄이 없으면 가리키지 않는다).
    row.setAttribute('aria-keyshortcuts', 'Enter');
    if (noteId) row.setAttribute('aria-describedby', noteId);
  }
  if (l.podium) row.dataset.place = String(l.podium);
  const cell = (cls: string, text?: string): HTMLElement => {
    const c = h('span', `ol-lb__c ${cls}`, row, text);
    c.setAttribute('role', 'cell');
    return c;
  };
  // 숫자를 먼저 넣어 화면 읽기가 「1 금메달」로 읽고, 메달은 CSS(order)로 숫자 왼쪽에 선다. 숫자 글꼴(k-num)은 칸에 — 내 줄 굵기를 칸이 받는다.
  const rank = cell('ol-lb__rank k-num');
  h('span', 'ol-lb__n', rank, l.rank);
  if (l.podium) medal(rank, l.podium);
  cell('ol-lb__nick', l.nickname);
  const car = cell('ol-lb__car');
  classMark(car, l.carClass);
  h('span', 'ol-lb__carname', car, l.car);
  cell(`ol-lb__time k-num${l.leader ? ' is-leader' : ''}`, l.time);
  cell('ol-lb__gap k-num', l.gap ?? '');
  if (onPick) {
    // 끝 칸 「[Enter] 도전」: 줄마다 두고 포커스한 줄에서만 보인다(leaderboard.css — 칸 자리는 늘 있어 열이 흔들리지 않는다). 화면 읽기는 건너뛴다.
    const chip = h('span', 'ol-lb__c ol-lb__chip', row);
    chip.setAttribute('aria-hidden', 'true');
    keycap(chip, 'Enter');
    h('span', 'ol-lb__chiplabel', chip, PICK_CHIP_LABEL);
  }
  return row;
}

function skeletonLine(parent: Element, i: number): void {
  const row = h('div', 'ol-lb__row is-skel', parent);
  row.setAttribute('aria-hidden', 'true');
  const bar = (cls: string, w?: number): void => {
    const c = h('span', `ol-lb__c ${cls}`, row);
    const b = h('span', 'k-skel', c);
    if (w !== undefined) b.style.width = `${Math.round(w * 100)}%`;
  };
  bar('ol-lb__rank');
  bar('ol-lb__nick', SKEL_NICK[i % SKEL_NICK.length]);
  bar('ol-lb__car');
  bar('ol-lb__time');
  bar('ol-lb__gap');
}

export class LeaderboardView {
  readonly el: HTMLDivElement;
  private readonly head: ReturnType<typeof trackHead>;
  private readonly tabs: HTMLButtonElement[] = [];
  private readonly body: HTMLDivElement;
  private readonly on: LeaderboardHandlers;
  /** 이 판의 표 아래 안내 줄 id(다시 그려도 같다). */
  private readonly noteId = `ol-lb-note-${++notes}`;
  /** 못 불러옴 상태의 다시 불러오기 단추(포커스 대상). 다른 상태면 null. */
  retry: HTMLButtonElement | null = null;
  /** 그린 순위표 줄(고를 줄 목록 pickLines와 같은 차례 — onPick이 있으면 포커스 대상). 순위표가 아니면(빈 막대 · 빈 순위표 · 못 불러옴) 비었다. */
  rows: HTMLElement[] = [];
  /** rows 각 줄의 값(같은 차례 — rows[i]가 lines[i]). 순위표가 아니면 비었다. */
  lines: BoardLine[] = [];

  constructor(parent: Element, on: LeaderboardHandlers) {
    this.on = on;
    this.el = h('div', 'ol-lb', parent);
    // 다시 불러오기 단추의 흰 판이 이 판 안에서 움직인다.
    this.el.dataset.plateHost = '';
    // 줄을 고르는 판: 열을 다시 나누고 줄 높이를 줄인다(leaderboard.css).
    if (on.onPick) this.el.dataset.pick = '';
    const top = h('div', 'ol-lb__head', this.el);
    this.head = trackHead(top, { cls: 'ol-lb__track' });
    const tabs = h('div', 'k-seg ol-lb__tabs', top);
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '차 등급');
    for (const t of CLASS_TABS) {
      const b = h('button', 'k-seg__opt ol-lb__tab', tabs, t.label);
      b.type = 'button';
      b.tabIndex = -1;
      b.setAttribute('role', 'tab');
      b.dataset.tab = t.value;
      b.addEventListener('click', () => this.on.onTab(t.value));
      this.tabs.push(b);
    }
    this.body = h('div', 'ol-lb__body', this.el);
  }

  set(d: LeaderboardData): void {
    const total = d.state.kind === 'board' && !d.state.view.empty ? ` · ${d.state.view.total}` : '';
    this.head.set({ ...d.track, sub: `${d.surface}${total}` });
    this.el.setAttribute('aria-label', `${d.track.name} ${d.surface} 랭킹`);
    for (const b of this.tabs) {
      const on = b.dataset.tab === d.tab;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-selected', String(on));
    }

    this.body.replaceChildren();
    this.retry = null;
    this.rows = [];
    this.lines = [];
    this.el.dataset.state = d.state.kind;
    if (d.still) this.el.dataset.still = '';
    else delete this.el.dataset.still;
    const s = d.state;
    if (s.kind === 'error') {
      const msg = h('div', 'ol-lb__msg', this.body);
      h('p', 'ol-lb__msgline', msg, '랭킹을 불러오지 못했습니다');
      this.retry = button(msg, RELOAD_LABEL, () => this.on.onRetry());
      this.retry.classList.add('ol-lb__retry');
      return;
    }
    if (s.kind === 'board' && s.view.empty) {
      const msg = h('div', 'ol-lb__msg', this.body);
      h('p', 'ol-lb__msgline', msg, '아직 기록이 없습니다');
      return;
    }

    const table = h('div', 'ol-lb__table', this.body);
    table.setAttribute('role', 'table');
    const cols = h('div', 'ol-lb__cols', table);
    cols.setAttribute('role', 'row');
    COLS.forEach((c, i) => h('span', `ol-lb__c ol-lb__col${i}`, cols, c).setAttribute('role', 'columnheader'));
    if (s.kind === 'loading') {
      this.el.setAttribute('aria-busy', 'true');
      for (let i = 0; i < 10; i++) skeletonLine(table, i);
      return;
    }
    this.el.removeAttribute('aria-busy');
    const { view } = s;
    const top = view.lines.length;
    const lines = pickLines(view);
    this.lines = lines;
    // 표 아래 고정 안내: 나 말고 아무도 없으면 겨룰 사람이 없어 뺀다(자리는 표 자리 높이가 잡아 둔다).
    const noteId = this.on.onPick && lines.some((l) => !l.me) ? this.noteId : undefined;
    lines.forEach((l, i) => {
      if (i === top && view.skipped) {
        const gap = h('div', 'ol-lb__more', table);
        gap.setAttribute('aria-hidden', 'true');
        h('span', 'ol-lb__dots', gap, '⋮');
      }
      this.rows.push(boardLine(table, l, this.on.onPick, noteId));
    });
    // 안내 줄은 마지막 줄 바로 아래를 따라온다(줄이 적으면 위로).
    if (noteId) h('p', 'ol-lb__note', this.body, PICK_NOTE).id = noteId;
  }
}
