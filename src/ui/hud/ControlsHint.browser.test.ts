// 폭을 게임과 같은 글꼴 · 상자 규칙으로 잰다.
import '../styles/fonts';
import '../styles/global.css';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { ControlsHint } from './ControlsHint';

let host: HTMLElement;
const before = { width: window.innerWidth, height: window.innerHeight };
beforeEach(() => {
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0';
  document.body.appendChild(host);
});
afterEach(async () => {
  host.remove();
  await page.viewport(before.width, before.height);
});

/** 아래 줄의 [키캡, 설명]. */
const sub = (): string[][] => [...host.querySelectorAll('.keys--sub .keys__item')].map((item) => [item.querySelector('kbd')!.textContent!, item.querySelector('.keys__label')!.textContent!]);

describe('친구 방의 조작 안내', () => {
  it('Esc는 레이스 포기다. 다른 키는 그대로고, 방을 떠나면 일시정지로 돌아온다', () => {
    const hint = new ControlsHint(host, { fullscreen: true });
    const alone = sub();
    hint.setRoom(true);
    expect(sub()).toEqual([['C', '시점 바꾸기'], ['R', '트랙으로 복귀'], ['Esc', '레이스 포기'], ['H', '안내 숨기기'], ['F', '전체 화면']]);
    hint.setRoom(false);
    expect(sub()).toEqual(alone);
    expect(alone[2]).toEqual(['Esc', '일시정지']);
  });

  it.each([[1280, 720], [1920, 1080]])('%i×%i에서도 두 줄이 저마다 한 줄에 들어간다', async (width, height) => {
    await page.viewport(width, height);
    const hint = new ControlsHint(host, { fullscreen: true });
    hint.setRoom(true);
    hint.setLayout('normal');
    await document.fonts.ready;
    for (const row of host.querySelectorAll('.ctl-hint .keys')) {
      const tops = [...row.querySelectorAll('.keys__item')].map((el) => Math.round(el.getBoundingClientRect().top));
      expect(tops).toHaveLength(5);
      expect(new Set(tops).size).toBe(1);
    }
  });
});
