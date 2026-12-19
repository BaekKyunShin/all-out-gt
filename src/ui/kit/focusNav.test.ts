import { describe, expect, it } from 'vitest';
import { dirFromCode, isBackCode, isFieldKey, isSelectCode, isTyping, nextIndex, type NavItem, type Rect } from './focusNav';

const r = (x: number, y: number, w = 100, h = 40): Rect => ({ x, y, w, h });
const items = (...rects: Rect[]): NavItem[] => rects.map((rect) => ({ rect }));

describe('dirFromCode', () => {
  it('방향키와 WASD를 방향으로 바꾼다', () => {
    expect(dirFromCode('ArrowUp')).toBe('up');
    expect(dirFromCode('KeyW')).toBe('up');
    expect(dirFromCode('ArrowDown')).toBe('down');
    expect(dirFromCode('KeyS')).toBe('down');
    expect(dirFromCode('ArrowLeft')).toBe('left');
    expect(dirFromCode('KeyA')).toBe('left');
    expect(dirFromCode('ArrowRight')).toBe('right');
    expect(dirFromCode('KeyD')).toBe('right');
  });

  it('다른 키는 null', () => {
    expect(dirFromCode('Enter')).toBeNull();
    expect(dirFromCode('KeyQ')).toBeNull();
  });
});

describe('isSelectCode · isBackCode', () => {
  it('선택은 Enter·숫자판 Enter·Space', () => {
    expect(['Enter', 'NumpadEnter', 'Space'].every(isSelectCode)).toBe(true);
    expect(isSelectCode('KeyE')).toBe(false);
  });

  it('뒤로는 Esc·Backspace', () => {
    expect(['Escape', 'Backspace'].every(isBackCode)).toBe(true);
    expect(isBackCode('Enter')).toBe(false);
  });
});

describe('isTyping — 글을 쓰는 칸', () => {
  const at = (target: unknown) => ({ target });

  it('글자를 받는 input(종류 없음·text·password·search·email·number·tel·url)·textarea·contenteditable', () => {
    for (const type of [undefined, 'text', 'password', 'search', 'email', 'number', 'tel', 'url']) {
      expect(isTyping(at({ tagName: 'INPUT', type }))).toBe(true);
    }
    expect(isTyping(at({ tagName: 'TEXTAREA' }))).toBe(true);
    expect(isTyping(at({ tagName: 'DIV', isContentEditable: true }))).toBe(true);
    // contenteditable 안쪽 요소도 글을 쓰는 중이다.
    expect(isTyping(at({ tagName: 'SPAN', isContentEditable: true }))).toBe(true);
  });

  it('단추처럼 누르는 input(checkbox·radio·range·button·submit 등)·단추·그 밖의 요소는 아니다', () => {
    for (const type of ['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file']) {
      expect(isTyping(at({ tagName: 'INPUT', type }))).toBe(false);
    }
    expect(isTyping(at({ tagName: 'BUTTON' }))).toBe(false);
    expect(isTyping(at({ tagName: 'DIV', isContentEditable: false }))).toBe(false);
    expect(isTyping(at(null))).toBe(false);
    expect(isTyping(at(globalThis))).toBe(false);
  });
});

describe('isFieldKey — 글을 쓰는 동안 칸(브라우저)에 맡기는 키', () => {
  const field = { tagName: 'INPUT', type: 'text' };
  const key = (code: string, over: { isComposing?: boolean; keyCode?: number; target?: unknown } = {}) => ({ code, target: field, isComposing: false, keyCode: 0, ...over });

  it('글자·Space·Backspace·←→·Home·End는 칸의 것이다(WASD 이동·선택·뒤로·F 전체 화면이 아니다)', () => {
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyC', 'Space', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Digit1']) {
      expect(isFieldKey(key(code)), code).toBe(true);
    }
  });

  it('Esc(닫기)·Enter(보내기)·Tab(다음 칸)·↑↓(칸 사이)는 메뉴가 받는다', () => {
    for (const code of ['Escape', 'Enter', 'NumpadEnter', 'Tab', 'ArrowUp', 'ArrowDown']) {
      expect(isFieldKey(key(code)), code).toBe(false);
    }
  });

  it('한글 조합 중(isComposing 또는 keyCode 229)이면 Enter·Esc·↑↓도 칸의 것이다(조합 확정·취소가 보내기·닫기로 새지 않는다)', () => {
    for (const code of ['Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'Tab']) {
      expect(isFieldKey(key(code, { isComposing: true })), code).toBe(true);
      expect(isFieldKey(key(code, { keyCode: 229 })), code).toBe(true);
    }
  });

  it('글을 쓰는 칸이 아니면 언제나 메뉴가 받는다', () => {
    const button = { tagName: 'BUTTON' };
    for (const code of ['KeyW', 'Space', 'Backspace', 'KeyF', 'Enter']) {
      expect(isFieldKey(key(code, { target: button })), code).toBe(false);
    }
  });
});

describe('nextIndex — 세로 목록', () => {
  const list = items(r(0, 0), r(0, 50), r(0, 100), r(0, 150));

  it('아래·위로 한 칸씩 옮긴다', () => {
    expect(nextIndex(list, 0, 'down')).toBe(1);
    expect(nextIndex(list, 1, 'down')).toBe(2);
    expect(nextIndex(list, 2, 'up')).toBe(1);
  });

  it('끝에서는 그 자리에 머문다', () => {
    expect(nextIndex(list, 3, 'down')).toBe(3);
    expect(nextIndex(list, 0, 'up')).toBe(0);
  });

  it('wrap이면 끝에서 반대쪽 끝으로 돈다', () => {
    expect(nextIndex(list, 3, 'down', { wrap: true })).toBe(0);
    expect(nextIndex(list, 0, 'up', { wrap: true })).toBe(3);
  });

  it('옆으로는 갈 곳이 없으면 머문다(wrap이어도)', () => {
    expect(nextIndex(list, 1, 'right')).toBe(1);
    expect(nextIndex(list, 1, 'left', { wrap: true })).toBe(1);
  });
});

describe('nextIndex — 한 줄', () => {
  const row = items(r(0, 0), r(110, 0), r(220, 0));

  it('좌우로 옆 칸으로 옮긴다', () => {
    expect(nextIndex(row, 0, 'right')).toBe(1);
    expect(nextIndex(row, 2, 'left')).toBe(1);
  });

  it('줄 끝에서는 머물고, wrap이면 같은 줄의 반대쪽 끝으로 간다', () => {
    expect(nextIndex(row, 2, 'right')).toBe(2);
    expect(nextIndex(row, 2, 'right', { wrap: true })).toBe(0);
    expect(nextIndex(row, 0, 'left', { wrap: true })).toBe(2);
  });

  it('높이가 조금 어긋나도 같은 줄로 본다', () => {
    const uneven = items(r(0, 0, 100, 40), r(110, 6, 100, 28), r(220, -4, 100, 48));
    expect(nextIndex(uneven, 0, 'right')).toBe(1);
    expect(nextIndex(uneven, 1, 'right')).toBe(2);
    expect(nextIndex(uneven, 2, 'left')).toBe(1);
  });
});

describe('nextIndex — 여러 줄', () => {
  // 줄 0: 넓게 3칸 / 줄 1: 짧게 2칸 / 줄 2: 왼쪽 1칸
  const grid = items(r(0, 0), r(110, 0), r(220, 0), r(0, 50), r(110, 50), r(0, 100));

  it('좌우 이동은 줄을 넘지 않는다(줄 끝에서 다른 줄의 오른쪽 칸으로 튀지 않음)', () => {
    expect(nextIndex(grid, 4, 'right')).toBe(4);
    expect(nextIndex(grid, 5, 'right')).toBe(5);
  });

  it('위아래는 가장 가까운 줄로 가고, 그 줄에서 가로로 가장 가까운 칸을 고른다', () => {
    expect(nextIndex(grid, 1, 'down')).toBe(4);
    expect(nextIndex(grid, 2, 'down')).toBe(4);
    expect(nextIndex(grid, 4, 'down')).toBe(5);
    expect(nextIndex(grid, 5, 'up')).toBe(3);
  });

  it('줄을 건너뛰지 않는다(바로 위에 정렬된 칸이 두 줄 위에 있어도 가까운 줄 먼저)', () => {
    const skip = items(r(300, 0), r(0, 50), r(300, 100));
    expect(nextIndex(skip, 2, 'up')).toBe(1);
  });

  it('wrap이면 맨 아래 줄에서 맨 윗줄의 가까운 칸으로 간다', () => {
    expect(nextIndex(grid, 5, 'down', { wrap: true })).toBe(0);
    expect(nextIndex(grid, 2, 'up', { wrap: true })).toBe(5);
  });
});

describe('nextIndex — 묶음(세그먼트·탭)', () => {
  // 줄 0: 목록 항목 / 줄 1: 세그먼트 3칸(가운데가 지금 값) / 줄 2: 버튼
  const withGroup: NavItem[] = [
    { rect: r(0, 0) },
    { rect: r(0, 50), group: 'tod' },
    { rect: r(110, 50), group: 'tod' },
    { rect: r(220, 50), group: 'tod', entry: true },
    { rect: r(0, 100) },
  ];

  it('다른 묶음으로 들어갈 때는 가까운 칸이 아니라 그 묶음의 지금 값(entry)으로 간다', () => {
    expect(nextIndex(withGroup, 0, 'down')).toBe(3);
    expect(nextIndex(withGroup, 4, 'up')).toBe(3);
  });

  it('같은 묶음 안에서는 옆 칸으로 옮긴다', () => {
    expect(nextIndex(withGroup, 3, 'left')).toBe(2);
    expect(nextIndex(withGroup, 2, 'left')).toBe(1);
  });

  it('entry가 없는 묶음은 가까운 칸으로 간다', () => {
    const noEntry = withGroup.map((it) => ({ rect: it.rect, group: it.group }));
    expect(nextIndex(noEntry, 0, 'down')).toBe(1);
  });

  it('묶음에서 나갈 때는 평소처럼 가까운 칸으로 간다', () => {
    expect(nextIndex(withGroup, 3, 'down')).toBe(4);
    expect(nextIndex(withGroup, 1, 'up')).toBe(0);
  });
});

describe('nextIndex — 시작점이 없을 때', () => {
  it('지금 포커스가 없으면 맨 위 왼쪽 항목', () => {
    const list = items(r(200, 80), r(0, 80), r(0, 0), r(200, 0));
    expect(nextIndex(list, -1, 'down')).toBe(2);
    expect(nextIndex(list, 9, 'up')).toBe(2);
  });

  it('항목이 없으면 -1', () => {
    expect(nextIndex([], -1, 'down')).toBe(-1);
    expect(nextIndex([], 0, 'left')).toBe(-1);
  });

  it('항목이 하나면 그 자리', () => {
    expect(nextIndex(items(r(0, 0)), 0, 'down', { wrap: true })).toBe(0);
  });
});
