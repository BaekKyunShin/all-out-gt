import { describe, expect, it } from 'vitest';
import { emptyInput } from '../sim/vehicle/types';
import { DEFAULT_BINDINGS, KeyboardInput } from './keyboard';

function key(target: EventTarget, type: 'keydown' | 'keyup', code: string, extra: Record<string, unknown> = {}): void {
  target.dispatchEvent(Object.assign(new Event(type), { code, key: '', repeat: false, ...extra }));
}

describe('KeyboardInput', () => {
  it('maps arrow keys to driving input by physical key code', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    const inp = emptyInput();
    key(t, 'keydown', 'ArrowUp');
    kb.readDriver(inp);
    expect(inp.throttle).toBe(1);
    key(t, 'keyup', 'ArrowUp');
    key(t, 'keydown', 'ArrowDown');
    kb.readDriver(inp);
    expect(inp.throttle).toBe(0);
    expect(inp.brake).toBe(1);
  });

  it('steers left and right and cancels when both are held', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    const inp = emptyInput();
    key(t, 'keydown', 'ArrowLeft');
    kb.readDriver(inp);
    expect(inp.steer).toBe(-1);
    key(t, 'keydown', 'ArrowRight');
    kb.readDriver(inp);
    expect(inp.steer).toBe(0);
    key(t, 'keyup', 'ArrowLeft');
    kb.readDriver(inp);
    expect(inp.steer).toBe(1);
    expect(inp.steerMode).toBe('keyboard');
  });

  it('reports one-shot presses once and ignores key repeat', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    key(t, 'keydown', 'KeyC');
    expect(kb.wasPressed('camera')).toBe(true);
    kb.endFrame();
    key(t, 'keydown', 'KeyC', { repeat: true });
    expect(kb.wasPressed('camera')).toBe(false);
    expect(kb.isDown('camera')).toBe(true);
  });

  it('releases everything when the window loses focus', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    const inp = emptyInput();
    key(t, 'keydown', 'ArrowUp');
    key(t, 'keydown', 'Space');
    t.dispatchEvent(new Event('blur'));
    kb.readDriver(inp);
    expect(inp.throttle).toBe(0);
    expect(inp.handbrake).toBe(false);
  });

  // 사용자 결정(2026-12-02): 키가 많으면 헷갈린다 → 운전은 방향키만, 부스트는 Shift만, 일시정지는 Esc만.
  describe('레이스 키는 하나씩만', () => {
    it('WASD로는 운전하지 않는다(한글 자판 상태여도)', () => {
      const t = new EventTarget();
      const kb = new KeyboardInput(t);
      const inp = emptyInput();
      for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) key(t, 'keydown', code, { key: 'ㅈ' });
      kb.readDriver(inp);
      expect([inp.throttle, inp.brake, inp.steer]).toEqual([0, 0, 0]);
    });

    it('부스트는 왼쪽·오른쪽 Shift로만 켠다(N은 아니다)', () => {
      const t = new EventTarget();
      const kb = new KeyboardInput(t);
      const inp = emptyInput();
      key(t, 'keydown', 'KeyN');
      expect(kb.readDriver(inp).nitro).toBe(false);
      key(t, 'keydown', 'ShiftRight');
      expect(kb.readDriver(inp).nitro).toBe(true);
      key(t, 'keyup', 'ShiftRight');
      key(t, 'keydown', 'ShiftLeft');
      expect(kb.readDriver(inp).nitro).toBe(true);
    });

    it('Q/E 수동 변속은 없다(언제나 자동 변속)', () => {
      const t = new EventTarget();
      const kb = new KeyboardInput(t);
      const inp = emptyInput();
      key(t, 'keydown', 'KeyQ');
      key(t, 'keydown', 'KeyE');
      kb.readDriver(inp);
      expect([inp.shiftUp, inp.shiftDown]).toEqual([false, false]);
    });

    it('주행 키 목록에 P(일시정지)·B(뒤 보기)·Q/E·N·WASD가 없다', () => {
      const codes = Object.values(DEFAULT_BINDINGS).flat();
      for (const code of ['KeyP', 'KeyB', 'KeyQ', 'KeyE', 'KeyN', 'KeyW', 'KeyA', 'KeyS', 'KeyD']) expect(codes).not.toContain(code);
    });

    it('게임 키가 아닌 WASD는 브라우저 기본 동작을 막지 않는다', () => {
      const t = new EventTarget();
      new KeyboardInput(t);
      const e = Object.assign(new Event('keydown', { cancelable: true }), { code: 'KeyW', repeat: false });
      t.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
    });
  });
});

describe('기록 도전 키', () => {
  function down(t: EventTarget, code: string, target?: object): Event {
    const e = Object.assign(new Event('keydown', { cancelable: true }), { code, repeat: false });
    if (target) Object.defineProperty(e, 'target', { value: target });
    t.dispatchEvent(e);
    return e;
  }

  it('방향키 위쪽의 Delete(맥의 ⌦)는 게임 키가 아니다: 달리다 스쳐도 판이 다시 시작되지 않는다', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    expect(down(t, 'Delete').defaultPrevented).toBe(false);
    expect(kb.wasPressed('retry')).toBe(false);
  });

  it('Backspace = 다시 시작(retry), Enter·숫자판 Enter = 확인(confirm): 한 번 눌림으로 알리고 브라우저 기본 동작은 막는다', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    expect(down(t, 'Backspace').defaultPrevented).toBe(true);
    expect(kb.wasPressed('retry')).toBe(true);
    expect(kb.wasPressed('confirm')).toBe(false);
    kb.endFrame();
    expect(down(t, 'Enter').defaultPrevented).toBe(true);
    expect(kb.wasPressed('confirm')).toBe(true);
    expect(kb.wasPressed('retry')).toBe(false);
    kb.endFrame();
    expect(down(t, 'NumpadEnter').defaultPrevented).toBe(true);
    expect(kb.wasPressed('confirm')).toBe(true);
  });

  it('clearPresses: 쌓인 한 번 눌림만 지우고 누르고 있는 키는 그대로(메뉴의 Enter·Backspace가 레이스 첫 프레임으로 새지 않게)', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    down(t, 'ArrowUp');
    down(t, 'Enter');
    down(t, 'Backspace');
    kb.clearPresses();
    expect(kb.wasPressed('confirm')).toBe(false);
    expect(kb.wasPressed('retry')).toBe(false);
    expect(kb.wasPressed('throttle')).toBe(false);
    expect(kb.isDown('throttle')).toBe(true);
    expect(kb.readDriver(emptyInput()).throttle).toBe(1);
  });

  it('글을 쓰는 칸(input·textarea·select·contenteditable)에서 친 키는 가로채지 않는다(기본 동작도 막지 않는다)', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    const fields = [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'DIV', isContentEditable: true }];
    for (const field of fields) {
      expect(down(t, 'Backspace', field).defaultPrevented).toBe(false);
      expect(down(t, 'ArrowUp', field).defaultPrevented).toBe(false);
      expect(kb.wasPressed('retry')).toBe(false);
      expect(kb.isDown('throttle')).toBe(false);
    }
    // 그 밖의 요소(메뉴 단추 등)에 포커스가 있어도 게임 키는 그대로 듣는다.
    expect(down(t, 'ArrowUp', { tagName: 'BUTTON', isContentEditable: false }).defaultPrevented).toBe(true);
    expect(kb.isDown('throttle')).toBe(true);
  });

  it('입력칸에 포커스가 있어도 키를 떼면 놓은 것으로 친다(누른 채 남지 않게)', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    down(t, 'ArrowUp');
    const up = new Event('keyup');
    Object.assign(up, { code: 'ArrowUp' });
    Object.defineProperty(up, 'target', { value: { tagName: 'INPUT' } });
    t.dispatchEvent(up);
    expect(kb.isDown('throttle')).toBe(false);
  });
});

describe('조합키(⌘ · Ctrl · Alt)와 함께 누른 글자 키는 브라우저의 단축키다', () => {
  const CHORDS = [{ metaKey: true }, { ctrlKey: true }, { altKey: true }];
  const press = (t: EventTarget, code: string, extra: object = {}): Event => {
    const e = Object.assign(new Event('keydown', { cancelable: true }), { code, repeat: false, ...extra });
    t.dispatchEvent(e);
    return e;
  };

  it('⌘R · Ctrl+R(새로 고침)을 막지 않고 「트랙으로 복귀」로도 읽지 않는다: 달리다 새로 고치면 차가 멈춰 섰다', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    for (const chord of CHORDS) {
      expect(press(t, 'KeyR', chord).defaultPrevented).toBe(false);
      expect(kb.wasPressed('reset')).toBe(false);
      expect(kb.isDown('reset')).toBe(false);
    }
    expect(press(t, 'KeyR').defaultPrevented).toBe(true);
    expect(kb.wasPressed('reset')).toBe(true);
  });

  it('게임이 쓰는 다른 글자 키도 같다(⌘C 복사 · ⌘[ 뒤로)', () => {
    const t = new EventTarget();
    const kb = new KeyboardInput(t);
    for (const [action, codes] of Object.entries(DEFAULT_BINDINGS)) {
      for (const code of codes.filter((c) => /^(Key|Bracket)/.test(c))) {
        expect(press(t, code, { metaKey: true }).defaultPrevented, code).toBe(false);
        expect(kb.wasPressed(action as keyof typeof DEFAULT_BINDINGS), code).toBe(false);
      }
    }
  });

  it('운전 키는 조합키를 누른 채여도 그대로다: Ctrl에 손을 얹고 달리는 사람이 조작을 잃지 않는다', () => {
    for (const chord of CHORDS) {
      const t = new EventTarget();
      const kb = new KeyboardInput(t);
      for (const code of ['ArrowUp', 'ArrowRight', 'Space', 'ShiftLeft']) expect(press(t, code, chord).defaultPrevented, code).toBe(true);
      expect(kb.readDriver(emptyInput())).toMatchObject({ throttle: 1, steer: 1, handbrake: true, nitro: true });
      key(t, 'keyup', 'ArrowUp', chord);
      expect(kb.readDriver(emptyInput()).throttle).toBe(0);
    }
  });
});
