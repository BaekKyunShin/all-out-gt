import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import './tokens.css';
import './kit.css';
import { FocusScope } from './focus';
import { button, focusable, panel, segmented, swatch } from './parts';
import { worstContrast } from './plateTestKit';

let root: HTMLDivElement;
let screen: HTMLDivElement;
let scope: FocusScope;

beforeEach(() => {
  root = document.createElement('div');
  root.className = 'k-root';
  root.style.cssText = 'position:fixed;left:0;top:0;width:800px;height:600px';
  screen = document.createElement('div');
  screen.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:20px';
  root.append(screen);
  document.body.append(root);
  scope = new FocusScope(root);
});

afterEach(() => {
  root.remove();
});

const platesOn = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.k-plate.is-on')];
const noop = (): void => {};

describe('FocusScope — 포커스와 흰 판', () => {
  it('reset하면 첫 항목에 포커스(.is-focus + 실제 포커스)를 두고 판을 그 자리에 놓는다', () => {
    const a = button(screen, '하나', noop);
    button(screen, '둘', noop);
    scope.reset(screen);
    expect(scope.current).toBe(a);
    expect(a.classList.contains('is-focus')).toBe(true);
    expect(document.activeElement).toBe(a);
    const [plate] = platesOn();
    expect(plate!.parentElement).toBe(screen);
    expect(plate!.style.getPropertyValue('--px')).toBe(`${a.offsetLeft}px`);
    expect(plate!.style.getPropertyValue('--py')).toBe(`${a.offsetTop}px`);
    expect(plate!.style.getPropertyValue('--pw')).toBe(`${a.offsetWidth}px`);
  });

  it('initial = false면 처음에는 아무 항목에도 포커스를 두지 않는다(읽는 화면). 방향키로 옮기면 그때부터', () => {
    const a = button(screen, '하나', noop);
    button(screen, '둘', noop);
    scope.reset(screen, false);
    expect(scope.current).toBeNull();
    expect(platesOn()).toHaveLength(0);
    expect(screen.querySelector('.is-focus')).toBeNull();
    scope.move('down');
    expect(scope.current).toBe(a);
    expect(platesOn()).toHaveLength(1);
  });

  it('initial = false여도 돌아온 자리(mark)가 있으면 그 항목', () => {
    button(screen, '하나', noop);
    const b = button(screen, '둘', noop);
    scope.reset(screen, false, { index: 1, count: 2 });
    expect(scope.current).toBe(b);
  });

  it('move로 옮기면 .is-focus와 판이 따라가고 판은 언제나 하나', () => {
    button(screen, '하나', noop);
    const b = button(screen, '둘', noop);
    scope.reset(screen);
    expect(scope.move('down')).toBe(true);
    expect(scope.current).toBe(b);
    expect(root.querySelectorAll('.is-focus')).toHaveLength(1);
    expect(platesOn()).toHaveLength(1);
    expect(platesOn()[0]!.style.getPropertyValue('--py')).toBe(`${b.offsetTop}px`);
    // 옆으로는 갈 곳이 없다.
    expect(scope.move('right')).toBe(false);
  });

  it('패널([data-plate-host]) 안의 항목은 패널 안의 판이 받치고, 밖의 판은 꺼진다', () => {
    const outside = button(screen, '밖', noop);
    const box = panel(screen);
    box.dataset.plateHost = '';
    const inside = button(box, '안', noop);
    scope.reset(screen);
    scope.move('down');
    expect(scope.current).toBe(inside);
    const on = platesOn();
    expect(on).toHaveLength(1);
    expect(on[0]!.parentElement).toBe(box);
    expect(on[0]!.style.getPropertyValue('--px')).toBe(`${inside.offsetLeft}px`);
    scope.move('up');
    expect(scope.current).toBe(outside);
    expect(platesOn()).toHaveLength(1);
    expect(platesOn()[0]!.parentElement).toBe(screen);
  });

  it('색 견본(data-plate="ring")은 판이 조금 크게 원으로 감싼다', () => {
    const s = swatch(screen, '빨강', '#b5121b', noop);
    scope.reset(screen);
    const [plate] = platesOn();
    expect(plate!.dataset.shape).toBe('ring');
    expect(parseFloat(plate!.style.getPropertyValue('--pw'))).toBeGreaterThan(s.offsetWidth);
    expect(getComputedStyle(plate!).borderTopLeftRadius).not.toBe('0px');
  });

  it('data-plate="none"이면 판 없이 .is-focus만 붙는다', () => {
    const a = button(screen, '판 없음', noop);
    a.dataset.plate = 'none';
    scope.reset(screen);
    expect(a.classList.contains('is-focus')).toBe(true);
    expect(platesOn()).toHaveLength(0);
  });

  it('쓸 수 없는(disabled) 항목과 숨은 항목은 건너뛴다', () => {
    const a = button(screen, '하나', noop);
    const b = button(screen, '둘', noop);
    const c = button(screen, '셋', noop);
    const d = button(screen, '넷', noop);
    b.disabled = true;
    c.hidden = true;
    scope.reset(screen);
    expect(scope.items()).toEqual([a, d]);
    scope.move('down');
    expect(scope.current).toBe(d);
  });

  it('data-nav-skip 묶음은 건너뛰고 포커스도 받지 않지만, 누르는 것은 막지 않는다(할 일은 화면이 정한다)', () => {
    let pressed = 0;
    const a = button(screen, '하나', noop);
    const group = document.createElement('div');
    group.setAttribute('data-nav-skip', '');
    screen.append(group);
    const b = button(group, '둘', () => pressed++);
    scope.reset(screen);
    expect(scope.items()).toEqual([a]);
    b.focus();
    expect(scope.current).toBe(a);
    b.click();
    expect(pressed).toBe(1);
    const r = b.getBoundingClientRect();
    b.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + 3, clientY: r.top + 3 }));
    expect(scope.current).toBe(a);
  });

  it('activate는 지금 항목을 누른다', () => {
    let clicks = 0;
    button(screen, '누르기', () => clicks++);
    scope.reset(screen);
    expect(scope.activate()).toBe(true);
    expect(clicks).toBe(1);
  });

  it('지금 항목이 사라진 뒤 refresh하면 첫 항목으로 옮긴다', () => {
    const a = button(screen, '하나', noop);
    const b = button(screen, '둘', noop);
    scope.reset(screen, b);
    b.remove();
    scope.refresh();
    expect(scope.current).toBe(a);
    expect(platesOn()).toHaveLength(1);
  });

  it('clear하면 포커스 표시와 판이 모두 사라진다', () => {
    const a = button(screen, '하나', noop);
    scope.reset(screen);
    scope.clear();
    expect(scope.current).toBeNull();
    expect(a.classList.contains('is-focus')).toBe(false);
    expect(root.querySelector('.k-plate')).toBeNull();
  });
});

// 판은 옮긴 그 프레임에 선다. 글자색이 늦게 따라오면 그동안 흰 판 위의 흰 글자, 어두운 바탕의 먹색 글자라 둘 다 안 읽힌다.
describe('흰 판과 글자색은 같은 프레임에 바뀐다', () => {
  const point = (el: Element): void => {
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  };
  const box = (): HTMLElement => {
    const el = panel(screen);
    el.dataset.plateHost = '';
    return el;
  };
  const MADE: [string, () => [HTMLElement, HTMLElement]][] = [
    ['맨 글자', () => [focusable(screen, 'k-item', '하나', noop), focusable(screen, 'k-item', '둘', noop)]],
    ['단추', () => [button(screen, '하나', noop), button(screen, '둘', noop)]],
    ['단추 → 주 행동', () => [button(screen, 'AI 차 추가', noop), button(screen, '출발', noop, 'go')]],
    ['다른 판으로 옮겨 탈 때', () => [button(screen, '밖', noop), button(box(), '안', noop)]],
  ];
  for (const [name, make] of MADE) {
    it.each([
      ['방향키', () => void scope.move('down')],
      ['마우스를 올릴 때', (to: HTMLElement) => point(to)],
      ['바로 누를 때', (to: HTMLElement) => to.focus()],
    ])(`${name} · %s`, async (_, act) => {
      const [from, to] = make();
      scope.reset(screen, from, null, false);
      const worst = await worstContrast(from, to, () => act(to));
      expect(scope.current).toBe(to);
      expect(worst).toBeGreaterThan(7);
    });
  }
});

describe('FocusScope — 포커스 자리(mark): 다시 그린 화면에서 같은 항목 찾기', () => {
  /** 화면을 치우고 같은 구성으로 다시 그린다(뒤로 가기로 돌아온 화면). */
  const redraw = (labels: readonly string[]): HTMLButtonElement[] => {
    screen.replaceChildren();
    return labels.map((l) => button(screen, l, noop));
  };

  it('mark는 지금 항목이 몇 번째인지 적고, reset에 넘기면 같은 자리의 항목에 포커스를 둔다', () => {
    redraw(['하나', '둘', '셋']);
    scope.reset(screen);
    scope.move('down');
    const mark = scope.mark();
    expect(mark).toEqual({ index: 1, count: 3 });
    const again = redraw(['하나', '둘', '셋']);
    scope.reset(screen, again[0], mark);
    expect(scope.current).toBe(again[1]);
    expect(document.activeElement).toBe(again[1]);
    expect(platesOn()).toHaveLength(1);
    expect(platesOn()[0]!.style.getPropertyValue('--py')).toBe(`${again[1]!.offsetTop}px`);
  });

  it('포커스가 없으면 mark는 null', () => {
    scope.reset(screen);
    expect(scope.mark()).toBeNull();
  });

  it('쓸 수 없는 항목도 자리로 센다(꺼져 있던 항목이 켜져도 자리가 밀리지 않는다)', () => {
    const first = redraw(['하나', '둘', '셋']);
    first[0]!.disabled = true;
    scope.reset(screen);
    expect(scope.current).toBe(first[1]);
    const mark = scope.mark();
    expect(mark).toEqual({ index: 1, count: 3 });
    const again = redraw(['하나', '둘', '셋']);
    scope.reset(screen, null, mark);
    expect(scope.current).toBe(again[1]);
  });

  it('화면 구성이 달라졌으면(부품 수가 다르다) mark를 버리고 initial로 간다', () => {
    redraw(['하나', '둘', '셋']);
    scope.reset(screen);
    scope.move('down');
    const mark = scope.mark();
    const again = redraw(['하나', '둘', '셋', '넷']);
    scope.reset(screen, again[3], mark);
    expect(scope.current).toBe(again[3]);
  });

  it('mark가 가리키는 항목을 지금 쓸 수 없으면 initial, 그것도 없으면 첫 항목', () => {
    redraw(['하나', '둘', '셋']);
    scope.reset(screen);
    scope.move('down');
    const mark = scope.mark();
    let again = redraw(['하나', '둘', '셋']);
    again[1]!.disabled = true;
    scope.reset(screen, again[2], mark);
    expect(scope.current).toBe(again[2]);
    again = redraw(['하나', '둘', '셋']);
    again[1]!.hidden = true;
    scope.reset(screen, null, mark);
    expect(scope.current).toBe(again[0]);
  });

  /** 위에 버튼 하나 + 버튼 줄(묶음) 하나: 줄의 단추는 상태에 따라 숨는다(설정 「계정」 줄 — 로그인 ↔ 로그아웃 · 계정 지우기). */
  const drawRow = (): { top: HTMLButtonElement; login: HTMLButtonElement; logout: HTMLButtonElement; remove: HTMLButtonElement } => {
    screen.replaceChildren();
    const top = button(screen, '위', noop);
    const row = document.createElement('div');
    row.dataset.navGroup = '';
    row.style.cssText = 'display:flex;gap:8px';
    screen.append(row);
    const login = button(row, '로그인', noop);
    const logout = button(row, '로그아웃', noop);
    const remove = button(row, '계정 지우기', noop);
    login.dataset.navEntry = '';
    logout.dataset.navEntry = '';
    return { top, login, logout, remove };
  };

  it('떠날 때의 항목이 숨었으면(그 줄의 모양이 바뀜) 같은 묶음의 받는 칸 — initial보다 먼저', () => {
    let r = drawRow();
    r.logout.hidden = true;
    r.remove.hidden = true;
    scope.reset(screen, r.top);
    scope.focus(r.login);
    const mark = scope.mark();
    // 돌아와 보니 로그인했다: 로그인 단추는 숨고 로그아웃 · 계정 지우기
    r = drawRow();
    r.login.hidden = true;
    scope.reset(screen, r.top, mark);
    expect(scope.current).toBe(r.logout);
    // 계정 지우기에서 떠났는데 돌아와 보니 로그인 전: 보이는 하나(로그인)
    scope.focus(r.remove);
    const mark2 = scope.mark();
    r = drawRow();
    r.logout.hidden = true;
    r.remove.hidden = true;
    scope.reset(screen, r.top, mark2);
    expect(scope.current).toBe(r.login);
  });

  it('받는 칸이 숨어 있으면 받는 칸으로 치지 않는다(처음 포커스 · 묶음 안의 보이는 칸)', () => {
    const r = drawRow();
    r.top.remove();
    r.login.hidden = true;
    scope.reset(screen);
    expect(scope.current).toBe(r.logout);
  });
});

describe('FocusScope — 묶음(세그먼트)', () => {
  const tod = (onChange: (v: string) => void) =>
    segmented(screen, {
      label: '시간대',
      choices: [
        { value: 'day', label: '낮' },
        { value: 'sunset', label: '노을' },
        { value: 'night', label: '밤' },
      ],
      value: 'sunset',
      onChange,
    });

  it('밖에서 들어오면 지금 값 칸으로 가고, 안에서 좌우로 옮기면 바로 고른다', () => {
    const picked: string[] = [];
    button(screen, '위', noop);
    const seg = tod((v) => picked.push(v));
    scope.reset(screen);
    scope.move('down');
    expect(scope.current).toBe(seg.options[1]);
    expect(picked).toEqual([]);
    scope.move('right');
    expect(scope.current).toBe(seg.options[2]);
    expect(picked).toEqual(['night']);
    expect(seg.value).toBe('night');
    expect(seg.options[2]!.getAttribute('aria-checked')).toBe('true');
    expect(seg.options[1]!.getAttribute('aria-checked')).toBe('false');
    // 줄 끝: 머문다(다시 고르지 않는다).
    expect(scope.move('right')).toBe(false);
    expect(picked).toEqual(['night']);
  });

  it('가로는 어떤 묶음에서도 줄 끝에서 멈춘다 — data-nav-wrap이 붙어 있어도 돌지 않는다', () => {
    const picked: string[] = [];
    const seg = segmented(screen, { label: '날씨', choices: [{ value: 'a', label: '가' }, { value: 'b', label: '나' }, { value: 'c', label: '다' }], value: 'c', onChange: (v) => picked.push(v) });
    // 돌게 하는 옵션은 킷에서 없앴다. 예전 표시가 묶음에 남아 있어도 무시된다.
    seg.el.dataset.navWrap = '';
    scope.reset(screen);
    expect(scope.current).toBe(seg.options[2]);
    expect(scope.move('right')).toBe(false);
    expect(scope.current).toBe(seg.options[2]);
    expect(picked).toEqual([]);
    scope.move('left');
    scope.move('left');
    expect(scope.move('left')).toBe(false);
    expect(scope.current).toBe(seg.options[0]);
  });

  it('색 견본 줄도 좌우 끝에서 멈춘다', () => {
    const row = document.createElement('div');
    row.dataset.navGroup = '';
    row.dataset.navAuto = '';
    row.style.cssText = 'display:flex;gap:8px';
    screen.append(row);
    const picked: string[] = [];
    const dots = ['빨강', '파랑', '노랑'].map((name) => swatch(row, name, '#b5121b', () => picked.push(name)));
    dots[0]!.classList.add('is-selected');
    scope.reset(screen);
    expect(scope.move('left')).toBe(false);
    scope.move('right');
    scope.move('right');
    expect(scope.move('right')).toBe(false);
    expect(scope.current).toBe(dots[2]);
    expect(picked).toEqual(['파랑', '노랑']);
  });

  it('위아래는 끝에서 반대쪽 끝으로 돈다', () => {
    const top = button(screen, '위', noop);
    const seg = tod(noop);
    const bottom = button(screen, '아래', noop);
    scope.reset(screen, bottom);
    scope.move('down');
    expect(scope.current).toBe(top);
    scope.move('up');
    expect(scope.current).toBe(bottom);
    scope.move('up');
    expect(scope.current).toBe(seg.options[1]);
  });

  it('첫 항목이 묶음이면 처음 포커스는 그 묶음의 지금 값', () => {
    const seg = tod(noop);
    scope.reset(screen);
    expect(scope.current).toBe(seg.options[1]);
  });

  it('data-nav-entry: 고른 값이 없는 묶음(버튼 줄)은 이 칸이 밖에서 들어오는 포커스를 받는다', () => {
    const top = button(screen, '위', noop);
    top.style.marginLeft = '300px';
    const row = document.createElement('div');
    row.dataset.navGroup = '';
    row.style.cssText = 'display:flex;gap:8px';
    screen.append(row);
    const go = button(row, '출발', noop, 'go');
    go.dataset.navEntry = '';
    const other = button(row, '차 바꾸기', noop);
    scope.reset(screen, top);
    // 가로로는 '차 바꾸기'가 더 가깝지만 묶음의 받는 칸(출발)으로 간다.
    scope.move('down');
    expect(scope.current).toBe(go);
    // 묶음 안에서는 평소처럼 옆 칸으로(자동 선택 없음).
    scope.move('right');
    expect(scope.current).toBe(other);
  });

  it('set()은 표시만 바꾸고 onChange를 부르지 않는다', () => {
    const picked: string[] = [];
    const seg = tod((v) => picked.push(v));
    seg.set('day');
    expect(seg.value).toBe('day');
    expect(seg.options[0]!.classList.contains('is-selected')).toBe(true);
    expect(picked).toEqual([]);
  });
});

describe('FocusScope — Tab(정거장 순서)', () => {
  /** 위 버튼 · 세그먼트(지금 값 노을) · 버튼 줄(출발 · 차 바꾸기). */
  function build(): { top: HTMLButtonElement; seg: ReturnType<typeof segmented<string>>; go: HTMLButtonElement; other: HTMLButtonElement; picked: string[] } {
    const picked: string[] = [];
    const top = button(screen, '위', noop);
    const seg = segmented(screen, {
      label: '시간대',
      choices: [
        { value: 'day', label: '낮' },
        { value: 'sunset', label: '노을' },
        { value: 'night', label: '밤' },
      ],
      value: 'sunset',
      onChange: (v) => picked.push(v),
    });
    const row = document.createElement('div');
    row.dataset.navGroup = '';
    row.style.cssText = 'display:flex;gap:8px';
    screen.append(row);
    const go = button(row, '출발', noop, 'go');
    go.dataset.navEntry = '';
    const other = button(row, '차 바꾸기', noop);
    return { top, seg, go, other, picked };
  }

  it('문서 순서로 다음 정거장: 자동 선택 묶음은 지금 값 칸 하나, 버튼은 하나씩. 끝에서는 처음으로 돈다', () => {
    const { top, seg, go, other, picked } = build();
    scope.reset(screen, top);
    const seen: (HTMLElement | null)[] = [];
    for (let i = 0; i < 5; i++) {
      expect(scope.tab()).toBe(true);
      seen.push(scope.current);
    }
    expect(seen).toEqual([seg.options[1], go, other, top, seg.options[1]]);
    // 지나가기만 한다: 값은 바뀌지 않는다.
    expect(picked).toEqual([]);
    expect(seg.value).toBe('sunset');
    expect(document.activeElement).toBe(scope.current);
    expect(platesOn()).toHaveLength(1);
  });

  it('거꾸로(Shift+Tab)는 이전 정거장, 처음에서는 끝으로 돈다', () => {
    const { top, seg, go, other } = build();
    scope.reset(screen, top);
    const seen: (HTMLElement | null)[] = [];
    for (let i = 0; i < 4; i++) {
      scope.tab(true);
      seen.push(scope.current);
    }
    expect(seen).toEqual([other, go, seg.options[1], top]);
  });

  it('묶음 안에서 옮겨 값을 바꾼 뒤에는 그 값 칸이 정거장이다', () => {
    const { top, seg } = build();
    scope.reset(screen, top);
    scope.tab();
    scope.move('right');
    expect(scope.current).toBe(seg.options[2]);
    scope.tab(true);
    expect(scope.current).toBe(top);
    scope.tab();
    expect(scope.current).toBe(seg.options[2]);
  });

  it('포커스가 없으면 첫 정거장(거꾸로면 마지막)으로 가고, 항목이 없으면 아무 일도 하지 않는다', () => {
    scope.reset(screen);
    expect(scope.current).toBeNull();
    expect(scope.tab()).toBe(false);
    const { top, other } = build();
    expect(scope.tab()).toBe(true);
    expect(scope.current).toBe(top);
    scope.clear();
    scope.tab(true);
    expect(scope.current).toBe(other);
  });

  it('정거장이 하나뿐이면 그 자리에 머문다', () => {
    const only = button(screen, '하나', noop);
    scope.reset(screen);
    expect(scope.tab()).toBe(false);
    expect(scope.current).toBe(only);
  });
});

describe('FocusScope — 마우스', () => {
  /** el 가운데로 포인터를 옮긴다(실제 포인터를 움직이는 대신 이벤트를 직접 보낸다). */
  const pointTo = (el: Element): void => {
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  };
  /** 화면의 빈 곳(x, y)으로 포인터를 옮긴다. */
  const pointAt = (x: number, y: number): boolean => screen.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));

  const seg3 = (onChange: (v: string) => void = noop) =>
    segmented(screen, {
      label: '시간대',
      choices: [
        { value: 'day', label: '낮' },
        { value: 'sunset', label: '노을' },
        { value: 'night', label: '밤' },
      ],
      value: 'sunset',
      onChange,
    });

  it('올리면 포커스가 옮겨 가고(고르지는 않는다), 가만히 있는 포인터는 포커스를 뺏지 않는다', () => {
    const picked: string[] = [];
    const a = button(screen, '하나', noop);
    const seg = seg3((v) => picked.push(v));
    scope.reset(screen);
    pointTo(seg.options[2]!);
    expect(scope.current).toBe(seg.options[2]);
    expect(picked).toEqual([]);
    // 같은 자리의 이벤트(화면이 바뀌어 포인터 밑이 달라졌을 때)는 무시한다.
    scope.focus(a);
    pointTo(seg.options[2]!);
    expect(scope.current).toBe(a);
  });

  it('data-nav-press 묶음은 올려도 포커스를 옮기지 않는다(지나가던 다른 묶음의 포커스는 고른 칸으로 돌린다). 누르면 옮긴다', () => {
    const far = seg3(), near = seg3();
    near.options[0]!.closest('[data-nav-group]')!.setAttribute('data-nav-press', '');
    scope.reset(screen);
    pointTo(far.options[2]!);
    expect(scope.current).toBe(far.options[2]);
    pointTo(near.options[0]!);
    expect(scope.current).toBe(far.options[1]);
    near.options[0]!.focus();
    expect(scope.current).toBe(near.options[0]);
  });

  it('자동 선택 묶음: 고르지 않은 칸에 올려 둔 포커스는 포인터가 묶음을 떠나면 고른 칸으로 돌아간다', () => {
    const picked: string[] = [];
    button(screen, '하나', noop);
    const seg = seg3((v) => picked.push(v));
    scope.reset(screen);
    pointTo(seg.options[2]!);
    expect(scope.current).toBe(seg.options[2]);
    pointAt(700, 500);
    expect(scope.current).toBe(seg.options[1]);
    expect(document.activeElement).toBe(seg.options[1]);
    expect(platesOn()).toHaveLength(1);
    expect(picked).toEqual([]);
  });

  it('포인터가 떠날 때 돌아갈 받는 칸이 숨어 있으면 건너뛰고 보이는 고른 칸으로', () => {
    button(screen, '하나', noop);
    const seg = seg3();
    // 문서 앞쪽에 숨은 받는 칸
    seg.options[0]!.dataset.navEntry = '';
    seg.options[0]!.hidden = true;
    scope.reset(screen);
    pointTo(seg.options[2]!);
    expect(scope.current).toBe(seg.options[2]);
    pointAt(700, 500);
    expect(scope.current).toBe(seg.options[1]);
  });

  it('묶음 안의 틈(칸 사이)을 지나는 동안에는 올려 둔 칸에 그대로 있다', () => {
    const seg = seg3();
    seg.el.style.cssText = 'display:flex;gap:40px;padding:10px';
    scope.reset(screen);
    pointTo(seg.options[0]!);
    const r = seg.options[0]!.getBoundingClientRect();
    seg.el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.right + 20, clientY: r.top + 2 }));
    expect(scope.current).toBe(seg.options[0]);
  });

  it('올려 둔 칸을 Enter로 고르면 그 칸이 고른 칸이 되어, 포인터가 떠나도 그 자리에 남는다', () => {
    const seg = seg3();
    scope.reset(screen);
    pointTo(seg.options[2]!);
    scope.activate();
    expect(seg.value).toBe('night');
    pointAt(700, 500);
    expect(scope.current).toBe(seg.options[2]);
  });

  it('묶음을 떠나 다른 항목 위로 가면 그 항목이 포커스를 받는다', () => {
    const a = button(screen, '하나', noop);
    const seg = seg3();
    scope.reset(screen);
    pointTo(seg.options[0]!);
    pointTo(a);
    expect(scope.current).toBe(a);
  });

  it('글을 쓰는 칸에 있는 동안은 포인터를 움직이기만 해서는 포커스를 옮기지 않는다(치던 글자가 다른 칸·단추로 새지 않게) — 누르면 옮긴다', async () => {
    const field = document.createElement('input');
    field.type = 'password';
    field.className = 'k-f';
    screen.append(field);
    const ok = button(screen, '보내기', noop);
    scope.reset(screen, field);
    expect(document.activeElement).toBe(field);
    pointTo(ok);
    expect(scope.current).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(ok.classList.contains('is-focus')).toBe(false);
    await userEvent.type(field, 'ab');
    expect(field.value).toBe('ab');
    // 누르면 그대로 옮긴다
    await userEvent.click(ok);
    expect(scope.current).toBe(ok);
    expect(document.activeElement).toBe(ok);
    // 칸을 떠난 뒤에는 다시 올리기만 해도 옮긴다
    const other = button(screen, '하나 더', noop);
    pointTo(other);
    expect(scope.current).toBe(other);
  });

  it('포인터가 화면 밖으로 나가도 고른 칸으로 돌아간다', () => {
    const seg = seg3();
    scope.reset(screen);
    pointTo(seg.options[0]!);
    root.dispatchEvent(new PointerEvent('pointerleave'));
    expect(scope.current).toBe(seg.options[1]);
  });

  it('자동 선택이 아닌 목록·버튼 줄에서는 포인터가 떠나도 포커스가 남는다', () => {
    button(screen, '하나', noop);
    const b = button(screen, '둘', noop);
    scope.reset(screen);
    pointTo(b);
    pointAt(700, 500);
    expect(scope.current).toBe(b);
  });

  it('빈 곳이나 포커스 대상이 아닌 버튼을 눌러도 실제 포커스가 흰 판을 떠나지 않는다', async () => {
    const a = button(screen, '하나', noop);
    const blank = document.createElement('div');
    blank.style.cssText = 'width:200px;height:80px';
    screen.append(blank);
    let pressed = 0;
    const side = document.createElement('button');
    side.type = 'button';
    side.tabIndex = -1;
    side.textContent = '안내 줄 버튼';
    side.addEventListener('click', () => pressed++);
    screen.append(side);
    scope.reset(screen);
    await userEvent.click(blank);
    expect(scope.current).toBe(a);
    expect(document.activeElement).toBe(a);
    await userEvent.click(side);
    expect(pressed).toBe(1);
    expect(document.activeElement).toBe(a);
    expect(platesOn()).toHaveLength(1);
  });
});

describe('FocusScope — 스크롤 영역', () => {
  it('보이지 않는 항목으로 옮기면 .k-scroll 영역을 스크롤해 보여 준다', () => {
    const area = document.createElement('div');
    area.className = 'k-scroll';
    area.dataset.plateHost = '';
    area.style.cssText = 'height:100px;width:200px;display:flex;flex-direction:column;flex:none';
    screen.append(area);
    const items = Array.from({ length: 8 }, (_, i) => {
      const b = focusable(area, 'k-item', `항목 ${i}`, noop);
      b.style.cssText = 'min-height:40px;font-size:16px;flex:none';
      return b;
    });
    scope.reset(screen);
    for (let i = 0; i < 5; i++) scope.move('down');
    expect(scope.current).toBe(items[5]);
    expect(area.scrollTop).toBeGreaterThan(0);
    const a = area.getBoundingClientRect();
    const b = items[5]!.getBoundingClientRect();
    expect(b.bottom).toBeLessThanOrEqual(a.bottom + 0.5);
    // 판은 스크롤 영역 안에서 항목과 함께 움직인다(내용 기준 좌표).
    expect(platesOn()[0]!.parentElement).toBe(area);
    expect(platesOn()[0]!.style.getPropertyValue('--py')).toBe(`${items[5]!.offsetTop}px`);
  });
});
