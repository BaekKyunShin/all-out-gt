import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, type Mounted } from './screenTestKit';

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
    expect(m.prompts()).toBe('Enter시작F전체 화면');
    m.menu.show('main');
    expect(m.prompts().endsWith('C크레딧F전체 화면')).toBe(true);
    m.menu.show('pause');
    expect(m.prompts()).toBe('↑↓항목Enter선택Esc계속하기F전체 화면');
  });

  it('누르면 전체 화면을 켜고 끈다(타이틀에서 눌러도 시작하지 않는다)', () => {
    m.fullscreen = true;
    m.menu.show('title');
    fPrompt()!.click();
    expect(m.calls.fullscreen).toBe(1);
    expect(m.screen()).toBe('title');
  });

  it('지원하지 않는 브라우저(아이폰 사파리)에서는 보이지 않는다', () => {
    m.menu.show('title');
    expect(m.prompts()).toBe('Enter시작');
    m.menu.show('pause');
    expect(fPrompt()).toBeUndefined();
  });
});
