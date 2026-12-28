import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, press, type Mounted } from './screenTestKit';

let m: Mounted;
beforeEach(() => {
  m = mount();
});
afterEach(() => m.dispose());

const fPrompt = (): HTMLButtonElement | undefined => m.$$<HTMLButtonElement>('.mn-bar .k-prompt').find((b) => b.textContent === 'F전체 화면');

describe('조작 안내 줄의 「F 전체 화면」', () => {
  it('타이틀·메인·일시정지 화면 끝에 붙는다', () => {
    m.fullscreen = true;
    m.menu.show('title');
    expect(m.prompts()).toBe('Enter시작Esc게임 종료F전체 화면');
    m.menu.show('main');
    expect(m.prompts().endsWith('Esc타이틀F전체 화면')).toBe(true);
    m.menu.show('pause');
    expect(m.prompts()).toBe('↑↓항목Enter선택Esc계속하기F전체 화면');
  });

  it('누르면 전체 화면을 켜고 끈다(타이틀에서 눌러도 시작하지 않는다)', () => {
    m.fullscreen = true;
    m.menu.show('title');
    fPrompt()!.click();
    expect(m.calls.fullscreen).toBe(1);
    expect(m.screen()).toBe('title');
    expect(m.calls.titleStart).toBe(0);
  });

  it('이미 전체 화면이면 「전체 화면 끄기」 — 보는 동안 켜고 끄면 바로 따라 바뀐다', () => {
    m.fullscreen = m.isFullscreen = true;
    m.menu.show('title');
    expect(m.prompts()).toBe('Enter시작Esc게임 종료F전체 화면 끄기');
    m.setFullscreen(false);
    expect(m.prompts()).toBe('Enter시작Esc게임 종료F전체 화면');
    for (const screen of ['main', 'pause'] as const) {
      m.setFullscreen(true);
      m.menu.show(screen);
      expect(m.prompts().endsWith('F전체 화면 끄기'), screen).toBe(true);
      m.setFullscreen(false);
      expect(m.prompts().endsWith('F전체 화면'), screen).toBe(true);
    }
  });

  it('지원하지 않는 브라우저(아이폰 사파리)에서는 보이지 않는다', () => {
    m.menu.show('title');
    expect(m.prompts()).toBe('Enter시작Esc게임 종료');
    m.menu.show('pause');
    expect(fPrompt()).toBeUndefined();
  });
});

describe('타이틀에서 시작', () => {
  // 랜딩의 게임 시작 버튼으로 온 사람은 이 순간(사용자 입력 안)에 전체 화면이 켜진다(App · StartFullscreen).
  it('Enter로 시작하면 게임에 알리고 메인으로 간다', async () => {
    m.menu.show('title');
    await press('{Enter}');
    expect(m.calls.titleStart).toBe(1);
    expect(m.screen()).toBe('main');
  });

  it('화면을 눌러 시작해도 알린다', () => {
    m.menu.show('title');
    m.$('.mn-title')!.click();
    expect(m.calls.titleStart).toBe(1);
    expect(m.screen()).toBe('main');
  });
});
