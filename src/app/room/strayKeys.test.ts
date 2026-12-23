import { describe, expect, it, vi } from 'vitest';
import { StrayKeys } from './strayKeys';

/** 창 하나와, 그 뒤에서 듣는 게임. heard = 게임까지 온 키. */
function bench() {
  const win = new EventTarget(), stray = new StrayKeys(), heard: string[] = [];
  stray.listen(win);
  win.addEventListener('keydown', (e) => heard.push((e as KeyboardEvent).code), { capture: true });
  let now = 1000;
  const press = (code: string, after = 100, more: Partial<KeyboardEvent> = {}): Event => {
    const e = Object.assign(new Event('keydown', { cancelable: true }), { code, repeat: false, metaKey: false, ctrlKey: false, ...more });
    now += after;
    Object.defineProperty(e, 'timeStamp', { value: now });
    win.dispatchEvent(e);
    return e;
  };
  return { stray, heard, press, arm: () => stray.arm(now) };
}

describe('StrayKeys — 채팅을 치던 중에 출발하면 이어 치는 글이 레이스로 새지 않는다', () => {
  it('걸지 않으면 아무 키도 막지 않는다', () => {
    const { heard, press } = bench();
    press('KeyR');
    expect(heard).toEqual(['KeyR']);
  });

  it('이어 치는 글자 · 스페이스 · Enter · 지우기를 삼킨다: 시점 바꾸기 · 트랙 복귀 · 전체 화면 · 포기로 읽히지 않게', () => {
    const { heard, press, arm } = bench();
    arm();
    const typed = ['KeyC', 'KeyR', 'KeyF', 'KeyH', 'Space', 'Backspace', 'Enter', 'Escape', 'Digit1'].map((code) => press(code));
    expect(heard).toEqual([]);
    expect(typed.every((e) => e.defaultPrevented)).toBe(true);
  });

  it('1초를 쉬면 풀린다. 치는 동안에는 길어진다', () => {
    const { heard, press, arm } = bench();
    arm();
    for (let k = 0; k < 5; k++) press('KeyC', 700);
    expect(heard).toEqual([]);
    press('KeyC', 1001);
    press('KeyR');
    expect(heard).toEqual(['KeyC', 'KeyR']);
  });

  it('누르고 있는 키의 반복은 치는 것으로 세지 않는다', () => {
    const { heard, press, arm } = bench();
    arm();
    press('Space');
    for (let k = 0; k < 12; k++) press('Space', 100, { repeat: true });
    expect(heard).toHaveLength(2);
  });

  it('방향키를 누르면 알아챈 것이다: 그 키도 뒤의 키도 레이스의 것이다', () => {
    const { heard, press, arm } = bench();
    arm();
    press('ShiftLeft');
    press('KeyC');
    press('ArrowUp');
    press('Space');
    expect(heard).toEqual(['ShiftLeft', 'ArrowUp', 'Space']);
  });

  it('브라우저 단축키는 건드리지 않는다', () => {
    const { heard, press, arm } = bench();
    arm();
    expect(press('KeyR', 100, { metaKey: true }).defaultPrevented).toBe(false);
    expect(press('KeyT', 100, { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(heard).toEqual(['KeyR', 'KeyT']);
  });

  it('돌려준 함수를 부르면 그만 듣는다', () => {
    const win = new EventTarget(), stray = new StrayKeys(), heard = vi.fn();
    stray.listen(win)();
    win.addEventListener('keydown', heard);
    stray.arm(0);
    win.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyC' }));
    expect(heard).toHaveBeenCalledOnce();
  });
});
