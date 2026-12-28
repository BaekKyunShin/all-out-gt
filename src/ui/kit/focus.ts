import { isTyping, nextIndex, type Dir, type NavItem } from './focusNav';

/**
 * 포커스 범위: 한 화면 안의 포커스 가능한 부품(`.k-f`) 사이를 방향키·마우스로 옮기고,
 * 흰 판(`.k-plate`)을 지금 항목 밑으로 미끄러뜨린다. 어느 항목으로 갈지는 focusNav.ts(순수 계산)가 정한다.
 *
 * 마크업 약속
 * - `.k-f`                   포커스 가능한 부품(버튼). 포커스되면 `.is-focus`가 붙는다.
 * - `.is-selected`           묶음에서 지금 고른 값. 밖에서 묶음으로 들어오면 이 칸이 포커스를 받는다.
 * - `[data-nav-entry]`       (부품에) 고른 값이 없는 묶음에서 밖에서 들어오는 포커스를 받는 칸(버튼 줄의 주 행동).
 * - `[data-nav-group]`       묶음(세그먼트 한 줄·탭 줄·차 목록·버튼 줄).
 * - `[data-nav-auto]`        (묶음에) 방향키로 묶음 안에서 옮기면 바로 고른다(= click). 마우스 올림은 고르지 않는다 —
 *                            고르지 않은 칸에 올려 둔 포커스는 포인터가 묶음을 떠나면 고른 칸으로 돌아간다.
 * - `[data-nav-press]`       (묶음에) 마우스를 올려도 포커스를 옮기지 않는다 — 눌러야 옮긴다(차 고르기: 지금 단계가 아닌 줄).
 * - `[data-nav-skip]`        (묶음에) 방향키 · Tab · 마우스 올림이 건너뛴다. 누르는 것은 막지 않는다 — 할 일과 포커스는 화면이 정한다(차 고르기: 둘러보는 차의 색).
 * - `[data-plate-host]`      판을 품는 요소(패널·스크롤 영역처럼 자기 바탕이 있는 곳, position 필요). 없으면 화면 뿌리.
 * - `data-plate="ring"`      (부품에) 판이 원으로 감싼다(색 견본). `data-plate="none"`이면 판 없이 `.is-focus`만.
 *
 * 끝에서 도는 규칙(설계 8절): 위아래는 화면 전체에서 언제나 돌고, 좌우는 어떤 묶음에서도 줄 끝에서 멈춘다.
 * 마우스 올림은 포커스를 옮기지만, 글을 쓰는 칸(input·textarea)에 있는 동안은 누를 때만 옮긴다.
 * 실제 포커스(document.activeElement)는 언제나 흰 판이 있는 항목이다 — Tab도, 빈 곳을 누르는 것도 둘을 갈라놓지 않는다.
 */

const FOCUSABLE = '.k-f';
const AUTO_GROUP = '[data-nav-auto]';

/** 묶음에 밖에서 들어올 때 받는 칸인가: 지금 고른 값이거나 받는 칸으로 표시한 것. */
function isEntry(el: HTMLElement): boolean {
  return el.classList.contains('is-selected') || el.hasAttribute('data-nav-entry');
}

/**
 * 포커스 자리: 범위 안의 포커스 가능한 부품 가운데 몇 번째였는가(+ 그때의 부품 수).
 * 화면을 치웠다가 다시 그린 뒤에도 같은 자리의 항목을 찾을 수 있다(뒤로 가기로 돌아온 화면).
 */
export interface FocusMark {
  index: number;
  count: number;
}

export interface FocusOptions {
  /** 판을 미끄러뜨리지 않고 그 자리에 놓는다. */
  instant?: boolean;
  /** 화면 진입: 판도 항목과 같은 차례로 떠오른다. */
  enter?: boolean;
  /** 스크롤 영역(.k-scroll) 안이면 보이게 스크롤한다. */
  scroll?: boolean;
}

function disabled(el: HTMLElement): boolean {
  return (el as HTMLButtonElement).disabled === true;
}

/** 지금 포커스를 받을 수 있나: 쓸 수 있고, 건너뛰는 묶음이 아니고, 보인다(숨은 항목은 상자가 없다). */
function usable(el: HTMLElement): boolean {
  return !disabled(el) && !el.closest('[data-nav-skip]') && el.getClientRects().length > 0;
}

/** host 안쪽(패딩 상자) 기준 el의 위치. transform(진입 연출)의 영향을 받지 않도록 offset 사슬로 잰다. */
function offsetIn(host: HTMLElement, el: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let n: HTMLElement | null = el;
  while (n && n !== host) {
    x += n.offsetLeft;
    y += n.offsetTop;
    const p = n.offsetParent as HTMLElement | null;
    if (p && p !== host) {
      x += p.clientLeft - p.scrollLeft;
      y += p.clientTop - p.scrollTop;
    }
    n = p;
  }
  if (n === host) return { x, y };
  const a = host.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  return { x: b.left - a.left - host.clientLeft + host.scrollLeft, y: b.top - a.top - host.clientTop + host.scrollTop };
}

/** 스크롤 영역(.k-scroll)의 보이는 띠(화면 좌표): 영역의 scroll-padding(가장자리를 덮는 것 — 기록 화면 목록 끝 흐림)을 뺀 위·아래. */
export function scrollBand(area: HTMLElement): { top: number; bottom: number } {
  const a = area.getBoundingClientRect();
  const pad = getComputedStyle(area);
  return { top: a.top + (parseFloat(pad.scrollPaddingTop) || 0), bottom: a.bottom - (parseFloat(pad.scrollPaddingBottom) || 0) };
}

/** 스크롤 영역(.k-scroll) 안이면 보이는 띠(scrollBand) 안에 들게 스크롤한다. */
function scrollIntoArea(el: HTMLElement): void {
  const area = el.closest<HTMLElement>('.k-scroll');
  if (!area) return;
  const { top, bottom } = scrollBand(area);
  const b = el.getBoundingClientRect();
  if (b.top < top) area.scrollTop -= top - b.top;
  else if (b.bottom > bottom) area.scrollTop += b.bottom - bottom;
}

export class FocusScope {
  private readonly root: HTMLElement;
  private scope: HTMLElement;
  private cur: HTMLElement | null = null;
  private readonly plates = new Map<HTMLElement, HTMLElement>();
  private readonly groupIds = new WeakMap<Element, string>();
  private groupSeq = 0;
  private lastX = NaN;
  private lastY = NaN;
  private readonly observer: ResizeObserver | null;

  /** root: 포인터·포커스 이벤트를 듣는 바깥 요소(메뉴 뿌리). 화면이 바뀔 때마다 reset()으로 범위를 바꾼다. */
  constructor(root: HTMLElement) {
    this.root = root;
    this.scope = root;
    root.addEventListener('pointermove', (e) => this.onPointer(e));
    root.addEventListener('pointerleave', () => this.settle(null));
    root.addEventListener('focusin', (e) => this.onFocusIn(e));
    // 빈 곳·포커스 대상이 아닌 버튼(조작 안내 줄)을 누르면 브라우저가 실제 포커스를 옮기거나 지운다: 판이 있는 항목으로 되돌린다.
    root.addEventListener('click', () => this.holdFocus());
    this.observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.refresh());
    // 글꼴이 늦게 도착하면 글자 폭이 바뀐다.
    document.fonts?.addEventListener?.('loadingdone', () => this.refresh());
  }

  /** 지금 포커스된 항목. */
  get current(): HTMLElement | null {
    return this.cur;
  }

  /** 범위 안의 포커스 가능한 항목(보이고 쓸 수 있는 것만, 문서 순서). */
  items(): HTMLElement[] {
    return [...this.scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(usable);
  }

  /**
   * 새 화면: 범위를 scope로 바꾸고 포커스를 둔다. 자리는 mark(떠날 때 적어 둔 자리)가 가리키는 항목(숨었으면 같은 묶음의 받는 칸) →
   * initial → 첫 항목 순서로 고른다. initial = false면 (돌아온 자리가 없을 때) 처음에는 아무 항목에도 두지 않는다(읽는 화면).
   * enter = 판도 화면 진입처럼 떠오른다(같은 화면을 조용히 다시 그릴 때는 거짓 — 판이 그 자리에 바로 선다).
   */
  reset(scope: HTMLElement, initial?: HTMLElement | null | false, mark?: FocusMark | null, enter = true): void {
    this.drop();
    this.scope = scope;
    this.observer?.observe(scope);
    const first = (mark ? this.at(mark) : null) ?? (initial === false ? null : (initial ?? this.entry(this.items()[0])));
    if (first) this.focus(first, { instant: true, enter });
    else if (this.root.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }

  /** 지금 포커스의 자리. 포커스가 없으면 null. */
  mark(): FocusMark | null {
    if (!this.cur || !this.cur.isConnected) return null;
    const all = [...this.scope.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const index = all.indexOf(this.cur);
    return index < 0 ? null : { index, count: all.length };
  }

  /**
   * mark가 가리키는 항목. 그 항목을 지금 쓸 수 없는데(숨음·꺼짐) 묶음 안에 있으면 같은 묶음의 받는 칸(없으면 보이는 첫 칸) — 떠난 사이 그 줄의
   * 모양만 바뀐 것이다(설정 「계정」 줄: 로그인하고 돌아오면 로그인 단추가 숨고 로그아웃). 화면 구성이 달라졌거나(부품 수가 다르다)
   * 묶음에도 쓸 칸이 없으면 null.
   */
  private at(mark: FocusMark): HTMLElement | null {
    const all = [...this.scope.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const el = all.length === mark.count ? all[mark.index] : undefined;
    if (!el) return null;
    if (usable(el)) return el;
    const group = el.closest('[data-nav-group]');
    if (!group) return null;
    const near = [...group.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(usable);
    return near.find(isEntry) ?? near[0] ?? null;
  }

  /** 범위를 비운다(메뉴를 숨길 때). */
  clear(): void {
    this.drop();
    this.scope = this.root;
  }

  focus(el: HTMLElement | null, opts: FocusOptions = {}): void {
    if (!el) return;
    if (el !== this.cur) {
      if (this.cur) {
        this.cur.classList.remove('is-focus');
        this.observer?.unobserve(this.cur);
      }
      this.cur = el;
      el.classList.add('is-focus');
      this.observer?.observe(el);
    }
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    if (opts.scroll) scrollIntoArea(el);
    this.place(opts.instant ?? false, opts.enter ?? false);
  }

  /** 방향키 이동. 옮겼으면 true. */
  move(dir: Dir): boolean {
    const els = this.items();
    if (els.length === 0) return false;
    const from = this.cur ? els.indexOf(this.cur) : -1;
    const group = from >= 0 ? this.cur!.closest('[data-nav-group]') : null;
    // 위아래는 돌고, 좌우는 줄 끝에서 멈춘다.
    const wrap = dir === 'up' || dir === 'down';
    const to = nextIndex(els.map((el) => this.navItem(el)), from, dir, { wrap });
    if (to < 0 || to === from) return false;
    const target = els[to]!;
    this.focus(target, { scroll: true });
    if (group?.hasAttribute('data-nav-auto') && target.closest('[data-nav-group]') === group) target.click();
    return true;
  }

  /**
   * Tab: 문서 순서의 다음(back이면 이전) 정거장으로 간다. 끝에서는 돈다. 옮겼으면 true.
   * 자동 선택 묶음(세그먼트 한 줄·차 목록)은 지금 값 칸 하나가 정거장이고, 지나가도 값을 바꾸지 않는다.
   */
  tab(back = false): boolean {
    const stops = this.stops();
    if (stops.length === 0) return false;
    const cur = this.cur && this.cur.isConnected ? this.cur : null;
    const group = cur?.closest(AUTO_GROUP) ?? null;
    const at = cur ? stops.findIndex((s) => s === cur || (group !== null && s.closest(AUTO_GROUP) === group)) : -1;
    const to = at < 0 ? (back ? stops.length - 1 : 0) : (at + (back ? -1 : 1) + stops.length) % stops.length;
    const target = stops[to]!;
    if (target === this.cur) return false;
    this.focus(target, { scroll: true });
    return true;
  }

  /** 선택(Enter/Space): 지금 항목을 누른다. */
  activate(): boolean {
    const el = this.cur;
    if (!el || !el.isConnected || disabled(el)) return false;
    el.click();
    return true;
  }

  /** 배치가 바뀐 뒤(목록을 다시 그렸을 때 등) 판을 다시 맞춘다. 지금 항목이 사라졌으면 첫 항목으로. */
  refresh(): void {
    if (this.cur && !this.cur.isConnected) {
      this.observer?.unobserve(this.cur);
      this.cur = null;
      const first = this.entry(this.items()[0]);
      if (first) this.focus(first, { instant: true });
      else this.place(true, false);
      return;
    }
    this.place(true, false);
  }

  /** 항목이 묶음 안에 있으면 그 묶음의 받는 칸(지금 값 또는 data-nav-entry — 숨은 칸은 빼고), 아니면 그 항목. */
  private entry(el: HTMLElement | undefined): HTMLElement | null {
    if (!el) return null;
    const group = el.closest('[data-nav-group]');
    if (!group) return el;
    const entry = [...group.querySelectorAll<HTMLElement>(FOCUSABLE)].find((e) => isEntry(e) && usable(e));
    return entry ?? el;
  }

  /** Tab 정거장: 자동 선택 묶음마다 받는 칸 하나, 그 밖의 항목은 하나씩(문서 순서). */
  private stops(): HTMLElement[] {
    const out: HTMLElement[] = [];
    const seen = new Set<Element>();
    for (const el of this.items()) {
      const group = el.closest(AUTO_GROUP);
      if (!group) out.push(el);
      else if (!seen.has(group)) {
        seen.add(group);
        out.push(this.entry(el) ?? el);
      }
    }
    return out;
  }

  /**
   * 자동 선택 묶음에서 고르지 않은 칸에 (마우스로) 올라가 있는 포커스를 그 묶음의 고른 칸으로 돌린다.
   * over = 지금 포인터 밑의 요소(없으면 화면 밖). 포인터가 아직 그 묶음 안에 있으면 그대로 둔다.
   * 그래야 포인터가 떠난 뒤에는 "포커스한 칸 = 고른 칸"이라, 조작 안내 줄이 말하는 Enter와 실제 Enter가 어긋나지 않는다.
   */
  private settle(over: Element | null): void {
    const cur = this.cur;
    if (!cur || !cur.isConnected || isEntry(cur)) return;
    const group = cur.closest(AUTO_GROUP);
    if (!group || (over && group.contains(over))) return;
    const chosen = [...group.querySelectorAll<HTMLElement>(FOCUSABLE)].find((e) => isEntry(e) && usable(e));
    if (chosen) this.focus(chosen);
  }

  /** 실제 포커스가 판이 있는 항목을 떠났으면 되돌린다. */
  private holdFocus(): void {
    const cur = this.cur;
    if (!cur || !cur.isConnected || disabled(cur) || document.activeElement === cur) return;
    cur.focus({ preventScroll: true });
  }

  private drop(): void {
    this.cur?.classList.remove('is-focus');
    this.cur = null;
    this.observer?.disconnect();
    for (const plate of this.plates.values()) plate.remove();
    this.plates.clear();
  }

  private navItem(el: HTMLElement): NavItem {
    const r = el.getBoundingClientRect();
    const item: NavItem = { rect: { x: r.left, y: r.top, w: r.width, h: r.height } };
    const group = el.closest('[data-nav-group]');
    if (group) {
      let id = this.groupIds.get(group);
      if (id === undefined) {
        id = `g${this.groupSeq++}`;
        this.groupIds.set(group, id);
      }
      item.group = id;
      item.entry = isEntry(el);
    }
    return item;
  }

  private hostOf(el: HTMLElement): HTMLElement {
    const host = el.closest<HTMLElement>('[data-plate-host]');
    return host && this.scope.contains(host) ? host : this.scope;
  }

  private place(jump: boolean, enter: boolean): void {
    const el = this.cur && this.cur.isConnected ? this.cur : null;
    const host = el && el.dataset.plate !== 'none' ? this.hostOf(el) : null;
    for (const [h, p] of this.plates) if (h !== host) p.classList.remove('is-on');
    if (!el || !host) return;

    let plate = this.plates.get(host);
    if (!plate) {
      plate = document.createElement('div');
      plate.className = 'k-plate';
      plate.setAttribute('aria-hidden', 'true');
      host.prepend(plate);
      this.plates.set(host, plate);
    }
    const fresh = !plate.classList.contains('is-on');
    const ring = el.dataset.plate === 'ring';
    const pad = ring ? Math.max(3, Math.round(el.offsetWidth * 0.14)) : 0;
    const o = offsetIn(host, el);
    plate.classList.toggle('is-jump', jump || fresh);
    if (ring) plate.dataset.shape = 'ring';
    else delete plate.dataset.shape;
    const s = plate.style;
    s.setProperty('--px', `${o.x - pad}px`);
    s.setProperty('--py', `${o.y - pad}px`);
    s.setProperty('--pw', `${el.offsetWidth + pad * 2}px`);
    s.setProperty('--ph', `${el.offsetHeight + pad * 2}px`);
    if (enter) {
      const lead = el.closest<HTMLElement>('.k-enter');
      s.setProperty('--i', lead?.style.getPropertyValue('--i') || '0');
      plate.classList.add('k-enter');
      plate.addEventListener('animationend', () => plate.classList.remove('k-enter'), { once: true });
    }
    plate.classList.add('is-on');
  }

  private onPointer(e: PointerEvent): void {
    // 실제로 움직였을 때만: 화면이 바뀌어 가만히 있는 포인터 밑에 새 항목이 생겨도 포커스를 뺏지 않는다.
    if (e.clientX === this.lastX && e.clientY === this.lastY) return;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    // 글을 쓰는 칸에 있는 동안은 올리기만으로 옮기지 않는다(누르면 옮긴다): 비밀번호를 치다 손이 트랙패드에 닿아 포커스가 닉네임 칸·보내기 단추로
    // 넘어가면 나머지 글자가 다른 칸에 평문으로 들어가거나 Space가 덜 친 비밀번호를 보낸다.
    if (isTyping({ target: document.activeElement })) return;
    const over = e.target instanceof Element ? e.target : null;
    const target = over?.closest<HTMLElement>(FOCUSABLE) ?? null;
    if (target === this.cur) return;
    if (!target || disabled(target) || !this.scope.contains(target) || target.closest('[data-nav-press], [data-nav-skip]')) {
      this.settle(over);
      return;
    }
    this.focus(target);
  }

  private onFocusIn(e: FocusEvent): void {
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>(FOCUSABLE) : null;
    if (!target || target === this.cur || !this.scope.contains(target) || target.closest('[data-nav-skip]')) return;
    this.focus(target, { scroll: true });
  }
}
