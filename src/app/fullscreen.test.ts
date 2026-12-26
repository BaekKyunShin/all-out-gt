import { describe, expect, it, vi } from 'vitest';
import {
  ESC_SWALLOW_MS,
  FullscreenControl,
  StartFullscreen,
  isFullscreenKey,
  listenFullscreenKeys,
  markFullscreen,
  resumeFullscreen,
  takeFullscreen,
  type FullscreenDoc,
} from './fullscreen';
import { MemStorage } from '../save/storageTestKit';
import { enterFullscreen, type KeyboardLock } from './enterFullscreen';

/** 문서 흉내: 요청하면 바로 전체 화면이 되고 fullscreenchange를 쏜다. */
function fakeDoc(enabled = true): FullscreenDoc & { requests: number; exits: number; refuse: boolean; browserExit(): void } {
  const doc = Object.assign(new EventTarget(), {
    fullscreenEnabled: enabled,
    fullscreenElement: null as Element | null,
    requests: 0,
    exits: 0,
    refuse: false,
    documentElement: {
      requestFullscreen: async (): Promise<void> => {
        doc.requests++;
        // 사용자 입력 없이 부르면 브라우저가 거절한다.
        if (doc.refuse) throw new TypeError('Permissions check failed');
        doc.fullscreenElement = {} as Element;
        doc.dispatchEvent(new Event('fullscreenchange'));
      },
    },
    exitFullscreen: async (): Promise<void> => {
      doc.exits++;
      doc.fullscreenElement = null;
      doc.dispatchEvent(new Event('fullscreenchange'));
    },
    /** 브라우저가 스스로 끈다(사파리·파이어폭스의 Esc, 크롬의 Esc 길게 누르기). */
    browserExit(): void {
      doc.fullscreenElement = null;
      doc.dispatchEvent(new Event('fullscreenchange'));
    },
  });
  return doc;
}

function fakeKeyboard(): KeyboardLock & { locked: string[] | null } {
  const kb = {
    locked: null as string[] | null,
    lock: async (keys?: string[]): Promise<void> => {
      kb.locked = keys ?? [];
    },
    unlock: (): void => {
      kb.locked = null;
    },
  };
  return kb;
}

describe('전체 화면 켜고 끄기', () => {
  it('지원하지 않는 브라우저(아이폰 사파리)에서는 켜지 않는다', async () => {
    const doc = fakeDoc(false);
    const fs = new FullscreenControl(doc);
    expect(fs.supported).toBe(false);
    await fs.toggle();
    expect(doc.requests).toBe(0);
  });

  it('켜면 문서 전체를 전체 화면으로 하고, Esc를 게임이 받도록 키보드를 잠근다(크롬·엣지)', async () => {
    const doc = fakeDoc();
    const kb = fakeKeyboard();
    const fs = new FullscreenControl(doc, kb);
    await fs.toggle();
    expect(doc.requests).toBe(1);
    expect(fs.active).toBe(true);
    expect(kb.locked).toEqual(['Escape']);
  });

  it('한 번 더 누르면 끄고 잠금을 푼다. 우리가 끈 것은 브라우저가 끈 것으로 치지 않는다', async () => {
    const doc = fakeDoc();
    const kb = fakeKeyboard();
    const fs = new FullscreenControl(doc, kb);
    let browserExits = 0;
    fs.addEventListener('browserexit', () => browserExits++);
    await fs.toggle();
    await fs.toggle();
    expect(doc.exits).toBe(1);
    expect(fs.active).toBe(false);
    expect(kb.locked).toBeNull();
    expect(browserExits).toBe(0);
  });

  it('브라우저가 스스로 끄면 browserexit를 알리고 잠금을 푼다', async () => {
    const doc = fakeDoc();
    const kb = fakeKeyboard();
    const fs = new FullscreenControl(doc, kb);
    let browserExits = 0;
    fs.addEventListener('browserexit', () => browserExits++);
    await fs.toggle();
    doc.browserExit();
    expect(browserExits).toBe(1);
    expect(kb.locked).toBeNull();
    // 우리가 끈 뒤에 다시 켜고 브라우저가 끄는 경우도 브라우저 해제다(앞의 '우리가 끔' 표시가 남지 않는다).
    await fs.toggle();
    await fs.toggle();
    await fs.toggle();
    doc.browserExit();
    expect(browserExits).toBe(2);
  });

  it('켜지거나 꺼질 때마다 change를 알린다(메뉴의 F 안내가 따라 바뀐다)', async () => {
    const doc = fakeDoc();
    const fs = new FullscreenControl(doc);
    const seen: boolean[] = [];
    fs.addEventListener('change', () => seen.push(fs.active));
    await fs.toggle();
    await fs.toggle();
    await fs.toggle();
    doc.browserExit();
    expect(seen).toEqual([true, false, true, false]);
  });

  it('키보드 잠금이 없는 브라우저(사파리·파이어폭스)에서도 켜고 끈다', async () => {
    const doc = fakeDoc();
    const fs = new FullscreenControl(doc);
    await fs.toggle();
    expect(fs.active).toBe(true);
    await fs.toggle();
    expect(fs.active).toBe(false);
  });

  it('브라우저가 요청을 거절해도(사용자 입력 없음) 오류 없이 지나간다', async () => {
    const doc = fakeDoc();
    doc.refuse = true;
    const kb = fakeKeyboard();
    const fs = new FullscreenControl(doc, kb);
    await expect(fs.toggle()).resolves.toBeUndefined();
    expect(fs.active).toBe(false);
    expect(kb.locked).toBeNull();
  });
});

describe('브라우저가 끈 직후의 Esc', () => {
  const esc = (timeStamp: number) => ({ code: 'Escape', timeStamp });

  it('브라우저가 Esc로 전체 화면을 끈 직후 같은 Esc가 뒤따라 오면 삼킨다(일시정지가 곧바로 풀리지 않게)', async () => {
    const doc = fakeDoc();
    let now = 1000;
    const fs = new FullscreenControl(doc, undefined, () => now);
    await fs.toggle();
    now = 5000;
    doc.browserExit();
    expect(fs.swallowsEsc(esc(5000 + 50))).toBe(true);
    expect(fs.swallowsEsc(esc(5000 + ESC_SWALLOW_MS + 1))).toBe(false);
  });

  it('브라우저 해제가 없었거나 우리가 끈 경우, Esc가 아닌 키는 삼키지 않는다', async () => {
    const doc = fakeDoc();
    let now = 1000;
    const fs = new FullscreenControl(doc, undefined, () => now);
    expect(fs.swallowsEsc(esc(1000))).toBe(false);
    await fs.toggle();
    now = 2000;
    await fs.toggle();
    expect(fs.swallowsEsc(esc(2010))).toBe(false);
    await fs.toggle();
    now = 3000;
    doc.browserExit();
    expect(fs.swallowsEsc({ code: 'KeyF', timeStamp: 3010 })).toBe(false);
  });
});

describe('F 키', () => {
  const key = (over: Partial<Parameters<typeof isFullscreenKey>[0]> = {}) => ({
    code: 'KeyF',
    repeat: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: null,
    ...over,
  });

  it('F 한 번(꾹 누른 반복은 아님)', () => {
    expect(isFullscreenKey(key())).toBe(true);
    expect(isFullscreenKey(key({ repeat: true }))).toBe(false);
    expect(isFullscreenKey(key({ code: 'KeyG' }))).toBe(false);
  });

  it('조합키(⌘F·Ctrl+F 찾기 등)는 브라우저에 맡긴다', () => {
    expect(isFullscreenKey(key({ metaKey: true }))).toBe(false);
    expect(isFullscreenKey(key({ ctrlKey: true }))).toBe(false);
    expect(isFullscreenKey(key({ altKey: true }))).toBe(false);
  });

  it('글자를 입력하는 칸에서는 F가 글자다', () => {
    expect(isFullscreenKey(key({ target: { tagName: 'INPUT' } }))).toBe(false);
    expect(isFullscreenKey(key({ target: { tagName: 'TEXTAREA' } }))).toBe(false);
    expect(isFullscreenKey(key({ target: { tagName: 'DIV', isContentEditable: true } }))).toBe(false);
    expect(isFullscreenKey(key({ target: { tagName: 'BUTTON' } }))).toBe(true);
  });

  it('글을 쓰는 칸의 기준은 메뉴와 같다: 비밀번호 칸의 F는 글자, 체크 상자처럼 누르는 input에서는 전체 화면', () => {
    expect(isFullscreenKey(key({ target: { tagName: 'INPUT', type: 'password' } }))).toBe(false);
    expect(isFullscreenKey(key({ target: { tagName: 'INPUT', type: 'checkbox' } }))).toBe(true);
  });
});

describe('F 키 듣기(listenFullscreenKeys)', () => {
  /** 창 흉내: 등록된 keydown 처리기를 keydown 꼴의 값으로 바로 부른다. */
  function fakeWin() {
    let onKey: ((e: Event) => void) | null = null;
    return {
      addEventListener: (_type: string, h: EventListenerOrEventListenerObject | null): void => {
        onKey = h as (e: Event) => void;
      },
      removeEventListener: (): void => {
        onKey = null;
      },
      press(over: Record<string, unknown> = {}): void {
        const e = {
          code: 'KeyF',
          repeat: false,
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          target: null,
          timeStamp: 0,
          preventDefault: (): void => {},
          stopImmediatePropagation: (): void => {},
          ...over,
        };
        onKey?.(e as unknown as Event);
      },
    };
  }

  it('toggle을 주면 F는 그것을 부르고 control.toggle은 부르지 않는다(App이 StartFullscreen도 거둔다)', () => {
    const win = fakeWin();
    const fs = new FullscreenControl(fakeDoc());
    const own = vi.spyOn(fs, 'toggle');
    const toggle = vi.fn();
    listenFullscreenKeys(win, fs, toggle);
    win.press();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(own).not.toHaveBeenCalled();
  });

  it('toggle이 없으면 F는 control.toggle을 부른다', () => {
    const win = fakeWin();
    const fs = new FullscreenControl(fakeDoc());
    const own = vi.spyOn(fs, 'toggle');
    listenFullscreenKeys(win, fs);
    win.press();
    expect(own).toHaveBeenCalledTimes(1);
  });

  it('글을 쓰는 칸(글자·비밀번호 input)의 F는 둘 다 부르지 않는다', () => {
    const win = fakeWin();
    const fs = new FullscreenControl(fakeDoc());
    const own = vi.spyOn(fs, 'toggle');
    const toggle = vi.fn();
    listenFullscreenKeys(win, fs, toggle);
    win.press({ target: { tagName: 'INPUT', type: 'text' } });
    win.press({ target: { tagName: 'INPUT', type: 'password' } });
    expect(toggle).not.toHaveBeenCalled();
    expect(own).not.toHaveBeenCalled();

    const plain = fakeWin();
    const fs2 = new FullscreenControl(fakeDoc());
    const own2 = vi.spyOn(fs2, 'toggle');
    listenFullscreenKeys(plain, fs2);
    plain.press({ target: { tagName: 'INPUT', type: 'password' } });
    expect(own2).not.toHaveBeenCalled();
  });
});

describe('켜기만(enter)', () => {
  it('꺼져 있으면 켜고 키보드를 잠근다. 이미 켜져 있으면 끄지 않는다', async () => {
    const doc = fakeDoc();
    const kb = fakeKeyboard();
    const fs = new FullscreenControl(doc, kb);
    await fs.enter();
    expect(fs.active).toBe(true);
    expect(kb.locked).toEqual(['Escape']);
    await fs.enter();
    expect(fs.active).toBe(true);
    expect(doc.requests).toBe(1);
    expect(doc.exits).toBe(0);
  });

  it('지원하지 않거나 거절하면 조용히 지나간다', async () => {
    const off = fakeDoc(false);
    await new FullscreenControl(off).enter();
    expect(off.requests).toBe(0);
    const refused = fakeDoc();
    refused.refuse = true;
    await expect(new FullscreenControl(refused).enter()).resolves.toBeUndefined();
    expect(refused.fullscreenElement).toBeNull();
  });
});

describe('전체 화면 켜기(enterFullscreen — 랜딩의 「게임 시작」과 게임이 같이 쓴다)', () => {
  it('켜지면 참을 돌려주고 Esc를 게임이 받게 키보드를 잠근다', async () => {
    const doc = fakeDoc();
    const kb = fakeKeyboard();
    await expect(enterFullscreen(doc, kb)).resolves.toBe(true);
    expect(kb.locked).toEqual(['Escape']);
  });

  it('이미 켜져 있으면 다시 켜지 않고 참', async () => {
    const doc = fakeDoc();
    await enterFullscreen(doc);
    await expect(enterFullscreen(doc)).resolves.toBe(true);
    expect(doc.requests).toBe(1);
  });

  it('지원하지 않거나 거절하면 거짓(던지지 않는다 — 게임은 창으로 이어진다)', async () => {
    await expect(enterFullscreen(fakeDoc(false))).resolves.toBe(false);
    const refused = fakeDoc();
    refused.refuse = true;
    await expect(enterFullscreen(refused)).resolves.toBe(false);
  });

  it('키보드 잠금만 거절해도 전체 화면은 켜진 것이다', async () => {
    const kb: KeyboardLock = { lock: () => Promise.reject(new Error('막힘')), unlock: () => {} };
    await expect(enterFullscreen(fakeDoc(), kb)).resolves.toBe(true);
  });

  it('부르는 그 순간에 요청한다(브라우저는 누른 순간에만 허락한다)', () => {
    const doc = fakeDoc();
    void enterFullscreen(doc);
    expect(doc.requests).toBe(1);
  });
});

describe('랜딩에서 켜지 못한 사람: 타이틀에서 시작할 때 전체 화면', () => {
  it('처음 시작할 때 한 번만 켠다(나중에 꺼서 타이틀로 돌아와 다시 시작해도 켜지 않는다)', async () => {
    const doc = fakeDoc();
    const fs = new FullscreenControl(doc);
    const start = new StartFullscreen(fs, true);
    start.onStart();
    await Promise.resolve();
    expect(fs.active).toBe(true);
    await fs.toggle();
    start.onStart();
    await Promise.resolve();
    expect(fs.active).toBe(false);
    expect(doc.requests).toBe(1);
  });

  it('바라지 않았으면(랜딩에서 오지 않았거나 이미 켰으면) 켜지 않는다', () => {
    const doc = fakeDoc();
    new StartFullscreen(new FullscreenControl(doc), false).onStart();
    expect(doc.requests).toBe(0);
  });

  it('시작 전에 F로 직접 켜고 껐으면 그 뜻을 따른다(다시 켜지 않는다)', async () => {
    const doc = fakeDoc();
    const fs = new FullscreenControl(doc);
    const start = new StartFullscreen(fs, true);
    start.cancel();
    start.onStart();
    expect(doc.requests).toBe(0);
  });
});

describe('페이지를 다시 열 때(품질 낮추기 · 새 버전) 전체 화면을 잇는다', () => {
  const press = (win: EventTarget, type: string, code?: string): void =>
    void win.dispatchEvent(Object.assign(new Event(type), { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false }));

  it('전체 화면이었으면 적어 두고, 다시 열린 페이지가 한 번만 읽는다', () => {
    const s = new MemStorage();
    markFullscreen(s, true);
    expect([takeFullscreen(s), takeFullscreen(s)]).toEqual([true, false]);
    markFullscreen(s, false);
    expect(takeFullscreen(s)).toBe(false);
    markFullscreen(null, true);
    expect(takeFullscreen(null)).toBe(false);
  });

  it.each([
    ['키', 'keydown', 'Space'],
    ['마우스', 'pointerdown', undefined],
  ])('다시 열린 뒤 첫 누름(%s)에 켠다 — 한 번만', async (_name, type, code) => {
    const win = new EventTarget();
    const doc = fakeDoc();
    const fs = new FullscreenControl(doc);
    resumeFullscreen(win, fs, () => true);
    expect(doc.requests).toBe(0);
    press(win, type, code);
    expect(doc.requests).toBe(1);
    await fs.toggle();
    press(win, type, code);
    expect(doc.requests).toBe(1);
  });

  it('Esc는 치지 않는다(브라우저가 이 키에는 켜 주지 않는다) — 다음 누름을 기다린다', () => {
    const win = new EventTarget();
    const doc = fakeDoc();
    resumeFullscreen(win, new FullscreenControl(doc), () => true);
    press(win, 'keydown', 'Escape');
    expect(doc.requests).toBe(0);
    press(win, 'keydown', 'ArrowUp');
    expect(doc.requests).toBe(1);
  });

  it('첫 누름이 F면 사람이 직접 켜고 끄는 것이라 맡기고, 이미 달리는 중이면 켜지 않는다(화면 크기가 바뀌며 멈칫한다)', () => {
    for (const [code, ready] of [
      ['KeyF', true],
      ['ArrowUp', false],
    ] as const) {
      const win = new EventTarget();
      const doc = fakeDoc();
      resumeFullscreen(win, new FullscreenControl(doc), () => ready);
      press(win, 'keydown', code);
      press(win, 'keydown', 'Space');
      expect(doc.requests, code).toBe(0);
    }
  });
});
