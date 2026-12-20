import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, press, type Mounted } from './screenTestKit';

let m: Mounted;
beforeEach(() => {
  m = mount();
});
afterEach(() => m.dispose());

const go = (): HTMLElement => m.$$('.k-btn').find((b) => b.textContent === '출발')!;
const btn = (name: string): HTMLElement => m.$$('.mn-quality .k-btn').find((b) => b.textContent === name)!;

describe('품질 안내 — 출발 전', () => {
  it('권할 단계가 없으면 출발은 바로(지금 그대로)', () => {
    m.menu.show('setup');
    go().click();
    expect(m.calls.start).toBe(1);
    expect(m.menu.visible).toBe(false);
  });

  it('권할 단계가 있으면 출발 전에 가운데 창으로 묻는다: 주 행동(낮추고 출발)에 포커스', () => {
    m.advice = { current: 'high', advice: 'medium' };
    m.menu.show('setup');
    go().click();
    expect(m.calls.start).toBe(0);
    expect(m.screen()).toBe('quality');
    const dialog = m.$('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain('이 PC에서는 ‘높음’으로 달리면');
    expect(m.texts('.mn-quality .k-btn')).toEqual(['중간으로 바꾸고 출발', '그대로 출발']);
    expect(m.focused()).toBe(btn('중간으로 바꾸고 출발'));
    expect(m.prompts()).toBe('←→이동Enter선택Esc레이스 설정');
  });

  it('낮추고 출발: 게임에 맡긴다(저장·다시 열기는 App)', async () => {
    m.advice = { current: 'high', advice: 'low' };
    m.menu.show('setup');
    go().click();
    await press('{Enter}');
    expect(m.calls.applyQuality).toEqual(['low']);
    expect(m.calls.start).toBe(0);
  });

  it('그대로 출발: 답한 것으로 적고 지금 품질로 출발', () => {
    m.advice = { current: 'high', advice: 'medium' };
    m.menu.show('setup');
    go().click();
    btn('그대로 출발').click();
    expect(m.save.data.settings.qualityCheck).toBe('answered');
    expect(m.calls.start).toBe(1);
    expect(m.menu.visible).toBe(false);
  });

  it('Esc: 답하지 않고 레이스 설정으로 돌아간다(다음 출발 때 다시 묻는다)', async () => {
    m.advice = { current: 'high', advice: 'medium' };
    m.menu.show('setup');
    go().click();
    await press('{Escape}');
    expect(m.screen()).toBe('setup');
    expect(m.save.data.settings.qualityCheck).toBe('pending');
    go().click();
    expect(m.screen()).toBe('quality');
  });
});

describe('품질 안내 — 기록 도전 출발 전', () => {
  it('기록 도전 설정의 출발도 같은 안내를 거친다: 그대로 출발은 기록 도전으로, Esc는 기록 도전 설정으로', async () => {
    m.advice = { current: 'high', advice: 'medium' };
    m.menu.show('challenge');
    go().click();
    expect(m.calls.startChallenge).toBe(0);
    expect(m.screen()).toBe('quality');
    expect(m.prompts()).toBe('←→이동Enter선택Esc기록 도전');
    await press('{Escape}');
    expect(m.screen()).toBe('challenge');
    go().click();
    btn('그대로 출발').click();
    expect(m.calls.startChallenge).toBe(1);
    expect(m.calls.start).toBe(0);
    expect(m.menu.visible).toBe(false);
  });

  it('낮추고 출발: 다시 열린 뒤 기록 도전으로 출발하도록 종류를 함께 넘긴다', async () => {
    m.advice = { current: 'high', advice: 'low' };
    m.menu.show('challenge');
    go().click();
    await press('{Enter}');
    expect(m.calls.applyQuality).toEqual(['low']);
    expect(m.calls.applyKind).toEqual(['challenge']);
  });

  it('레이스 설정에서 왔으면 종류는 레이스', async () => {
    m.advice = { current: 'high', advice: 'low' };
    m.menu.show('setup');
    go().click();
    await press('{Enter}');
    expect(m.calls.applyKind).toEqual(['race']);
  });
});
