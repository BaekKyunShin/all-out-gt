/**
 * 방향키 포커스 이동의 순수 계산. 화면의 포커스 가능 항목을 사각형 목록으로 받아 다음 항목의 번호를 고른다.
 * DOM 연결(사각형 재기·실제 포커스·흰 판 이동)은 focus.ts가 맡는다.
 * 키 가르기도 여기: 방향·선택·뒤로 키, 글을 쓰는 칸에서 친 키인가(isTyping·isFieldKey — 메뉴와 전체 화면 F가 같은 기준을 쓴다).
 *
 * 규칙
 * - 좌우: 같은 줄(세로로 절반 이상 겹침)의 옆 칸만. 줄 끝이면 머문다(다른 줄로 튀지 않는다).
 * - 위아래: 가장 가까운 줄로 가서, 그 줄에서 가로로 가장 가까운 칸.
 * - wrap: 그 방향에 더 없으면 반대쪽 끝으로 돈다(좌우는 같은 줄 안에서만).
 * - 묶음(group): 다른 묶음으로 들어갈 때는 그 묶음의 entry(지금 고른 값) 칸으로 간다 — 세그먼트·탭.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Dir = 'up' | 'down' | 'left' | 'right';

export interface NavItem {
  rect: Rect;
  /** 같은 묶음(세그먼트 한 줄, 탭 줄) 이름. */
  group?: string;
  /** 묶음에 밖에서 들어올 때 받는 칸(지금 고른 값). */
  entry?: boolean;
}

export interface NavOptions {
  /** 끝에서 반대쪽 끝으로 돈다. */
  wrap?: boolean;
}

const CODES: Readonly<Record<string, Dir>> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};

/** `KeyboardEvent.code` → 이동 방향(방향키·WASD). 아니면 null. */
export function dirFromCode(code: string): Dir | null {
  return CODES[code] ?? null;
}

/** 선택 키인가(Enter·숫자판 Enter·Space). */
export function isSelectCode(code: string): boolean {
  return code === 'Enter' || code === 'NumpadEnter' || code === 'Space';
}

/** 뒤로 키인가(Esc·Backspace). */
export function isBackCode(code: string): boolean {
  return code === 'Escape' || code === 'Backspace';
}

/** 누르는 것이지 글을 쓰는 칸이 아닌 input 종류. 그 밖의 종류(없음·text·password·search·email·number 등)는 글자를 받는다. */
const PRESS_INPUTS: ReadonlySet<string> = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'image', 'file', 'color', 'hidden']);

/** keydown이 글을 쓰는 칸(글자를 받는 input · textarea · contenteditable)에서 왔는가. 게임 입력의 isEditable(src/input/keyboard.ts)은 이보다 넓다(select·누르는 input도 건너뛴다). */
export function isTyping(e: { target: unknown }): boolean {
  const t = e.target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown } | null;
  if (!t || typeof t !== 'object') return false;
  if (t.isContentEditable === true || t.tagName === 'TEXTAREA') return true;
  if (t.tagName !== 'INPUT') return false;
  return typeof t.type !== 'string' || !PRESS_INPUTS.has(t.type.toLowerCase());
}

/** 글을 쓰는 동안에도 메뉴가 받는 키: Esc(닫기·뒤로) · Enter(보내기) · Tab(다음 칸) · ↑↓(칸 사이). */
const MENU_WHILE_TYPING: ReadonlySet<string> = new Set(['Escape', 'Enter', 'NumpadEnter', 'Tab', 'ArrowUp', 'ArrowDown']);

/**
 * 글을 쓰는 칸에 맡길 키인가(메뉴·전체 화면이 건드리지 않고 기본 동작도 막지 않는다).
 * 글을 쓰는 중이면 글자·Space·Backspace·←→·Home·End는 칸의 것이다 — WASD 이동·선택·뒤로·F 전체 화면이 아니다.
 * 한글 조합 중(isComposing, 또는 그것이 늦는 브라우저의 keyCode 229)이면 Enter·Esc·↑↓도 조합 확정·취소라 칸의 것이다.
 */
export function isFieldKey(e: { code: string; target: unknown; isComposing?: boolean; keyCode?: number }): boolean {
  if (!isTyping(e)) return false;
  if (e.isComposing === true || e.keyCode === 229) return true;
  return !MENU_WHILE_TYPING.has(e.code);
}

/** 이동 방향이 늘어나는 쪽이 되도록 돌려 놓은 구간: m = 이동 축, c = 가로지르는 축. */
interface Span {
  m0: number;
  m1: number;
  c0: number;
  c1: number;
}

function span(r: Rect, dir: Dir): Span {
  switch (dir) {
    case 'down':
      return { m0: r.y, m1: r.y + r.h, c0: r.x, c1: r.x + r.w };
    case 'up':
      return { m0: -(r.y + r.h), m1: -r.y, c0: r.x, c1: r.x + r.w };
    case 'right':
      return { m0: r.x, m1: r.x + r.w, c0: r.y, c1: r.y + r.h };
    case 'left':
      return { m0: -(r.x + r.w), m1: -r.x, c0: r.y, c1: r.y + r.h };
  }
}

const mid = (a: number, b: number): number => (a + b) / 2;

/** 가로지르는 축에서 두 구간이 떨어진 거리(겹치면 0). */
function crossGap(a: Span, b: Span): number {
  return Math.max(0, Math.max(a.c0, b.c0) - Math.min(a.c1, b.c1));
}

/** 같은 줄인가: 가로지르는 축에서 작은 쪽의 절반 이상 겹친다. */
function sameBand(a: Span, b: Span): boolean {
  const overlap = Math.min(a.c1, b.c1) - Math.max(a.c0, b.c0);
  return overlap >= 0.5 * Math.min(a.c1 - a.c0, b.c1 - b.c0);
}

/** b가 a보다 확실히 앞(이동 방향)에 있는가. 조금 겹쳐 놓인 배치도 받아 준다. */
function ahead(a: Span, b: Span): boolean {
  const tol = 0.5 * Math.min(a.m1 - a.m0, b.m1 - b.m0);
  return b.m0 >= a.m1 - tol && mid(b.m0, b.m1) > mid(a.m0, a.m1);
}

interface Cand {
  i: number;
  s: Span;
}

/** 후보들 가운데 from에 가로로 가장 가까운 것(겹치면 중심 거리로). */
function nearestAcross(from: Span, cands: readonly Cand[]): number {
  let best = -1;
  let bestGap = Infinity;
  let bestCenter = Infinity;
  for (const c of cands) {
    const gap = crossGap(from, c.s);
    const center = Math.abs(mid(c.s.c0, c.s.c1) - mid(from.c0, from.c1));
    if (gap < bestGap - 1e-6 || (Math.abs(gap - bestGap) <= 1e-6 && center < bestCenter - 1e-6)) {
      best = c.i;
      bestGap = gap;
      bestCenter = center;
    }
  }
  return best;
}

/** 후보들 가운데 이동 축에서 맨 앞(m0가 가장 작은) 줄에 속한 것들. */
function firstRow(cands: readonly Cand[]): Cand[] {
  let lead: Cand | undefined;
  for (const c of cands) if (!lead || c.s.m0 < lead.s.m0) lead = c;
  if (!lead) return [];
  const limit = lead.s.m0 + 0.5 * (lead.s.m1 - lead.s.m0);
  return cands.filter((c) => c.s.m0 <= limit);
}

function topLeft(items: readonly NavItem[]): number {
  const cands = items.map((it, i) => ({ i, s: span(it.rect, 'down') }));
  let best = -1;
  let bestX = Infinity;
  for (const c of firstRow(cands)) {
    if (c.s.c0 < bestX) {
      best = c.i;
      bestX = c.s.c0;
    }
  }
  return best;
}

function pick(items: readonly NavItem[], from: number, dir: Dir, wrap: boolean): number {
  const f = span(items[from]!.rect, dir);
  const others: Cand[] = [];
  items.forEach((it, i) => {
    if (i !== from) others.push({ i, s: span(it.rect, dir) });
  });
  const horizontal = dir === 'left' || dir === 'right';
  const pool = horizontal ? others.filter((c) => sameBand(f, c.s)) : others;

  const front = pool.filter((c) => ahead(f, c.s));
  if (front.length > 0) return nearestAcross(f, firstRow(front));
  if (!wrap) return from;

  // 반대쪽 끝: from보다 뒤에 있는 것들 가운데 가장 먼 줄.
  const behind = pool.filter((c) => ahead(c.s, f));
  if (behind.length === 0) return from;
  return nearestAcross(f, firstRow(behind));
}

/**
 * from에서 dir 방향으로 옮겼을 때의 항목 번호.
 * 갈 곳이 없으면 from, from이 없는 번호면 맨 위 왼쪽 항목, 항목이 없으면 -1.
 */
export function nextIndex(items: readonly NavItem[], from: number, dir: Dir, opts: NavOptions = {}): number {
  if (items.length === 0) return -1;
  if (from < 0 || from >= items.length) return topLeft(items);
  const to = pick(items, from, dir, opts.wrap ?? false);
  if (to === from) return from;
  const group = items[to]!.group;
  if (group !== undefined && group !== items[from]!.group) {
    const entry = items.findIndex((it) => it.group === group && it.entry);
    if (entry >= 0) return entry;
  }
  return to;
}
