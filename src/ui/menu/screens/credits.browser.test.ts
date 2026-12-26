import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CREDITS_URL } from '../../../data/credits';
import { mount, press, type Mounted } from './screenTestKit';

let m: Mounted;
beforeEach(() => {
  m = mount();
});
afterEach(() => {
  m.dispose();
  vi.restoreAllMocks();
});

/** 목록이 채워질 때까지(출처 파일을 받아 온 뒤) 기다린다. */
const loaded = (): Promise<void> => expect.poll(() => m.$$('.mn-credit').length).toBeGreaterThan(0);

describe('크레딧 — 에셋 출처와 라이선스', () => {
  it('출처 파일의 모든 항목을 종류별로 묶어 보여 준다(차 모델이 맨 앞)', async () => {
    const all = ((await (await fetch(CREDITS_URL)).json()) as { source: string }[]).filter((c) => c.source.startsWith('https://'));
    m.menu.show('credits');
    expect(m.$('.mn-head')!.textContent).toBe('크레딧');
    await loaded();
    expect(m.$$('.mn-credit')).toHaveLength(all.length);
    expect(m.texts('.mn-credits__group')[0]).toContain('차 모델');
  });

  it('줄마다 제목(원본 링크) · 제작자 · 라이선스 표기가 있다', async () => {
    m.menu.show('credits');
    await loaded();
    const first = m.$('.mn-credit')!;
    const link = first.querySelector<HTMLAnchorElement>('a.mn-credit__title')!;
    expect(link.href).toMatch(/^https:\/\/sketchfab\.com\//);
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
    expect(first.querySelector('.mn-credit__by')!.textContent).not.toBe('');
    expect(first.querySelector('.mn-credit__license')!.textContent).toMatch(/^CC BY/);
  });

  it('머리말이 무엇을 바꿨는지와 비상업 조건을 알린다', () => {
    m.menu.show('credits');
    const note = m.$('.mn-credits__note')!.textContent!;
    expect(note).toContain('줄였');
    expect(note).toContain('비상업');
    // 분류 이름(「노면·벽 재질」)과 같은 낱말 — 「텍스처」를 쓰지 않는다.
    expect(note).toContain('재질');
    expect(note).not.toContain('텍스처');
    // CC BY 모델(관중 · 나무 · 덤불 · 집)은 바꿔 썼다고 밝히는 것이 조건이다.
    expect(note).toContain('관중·나무·덤불·산골 집은');
    // 차 모델로 우리가 만든 그림(차 썸네일)의 조건도 여기서 밝힌다.
    expect(note).toContain('같은 조건');
  });

  it('읽는 화면이라 포커스 판이 없고, ↑↓로 스크롤한다', async () => {
    m.menu.show('credits');
    await loaded();
    expect(m.$$('.k-plate.is-on')).toHaveLength(0);
    expect(m.prompts()).toContain('스크롤');
    const list = m.$('.mn-credits__list')!;
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    expect(list.scrollTop).toBe(0);
    // 위아래로 더 있는 쪽 끝만 흐리게 지운다.
    expect(list.classList.contains('is-more')).toBe(true);
    expect(list.classList.contains('is-less')).toBe(false);
    await press('{ArrowDown}');
    expect(list.scrollTop).toBeGreaterThan(0);
    await expect.poll(() => list.classList.contains('is-less')).toBe(true);
    await press('{ArrowUp}');
    expect(list.scrollTop).toBe(0);
    await expect.poll(() => list.classList.contains('is-less')).toBe(false);
  });

  it('출처 파일을 못 받으면 그 사실과 파일 자리를 알린다', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    m.menu.show('credits');
    await expect.poll(() => m.$('.mn-credits__error')?.textContent ?? '').toContain('불러오지 못했습니다');
    expect(m.$('.mn-credits__error')!.textContent).toContain(CREDITS_URL);
    expect(m.$$('.mn-credit')).toHaveLength(0);
  });

  it('메인에서 C로 들어가고, Esc로 돌아오면 떠날 때의 항목에 포커스가 있다', async () => {
    m.menu.show('main');
    expect(m.prompts()).toContain('C크레딧');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    await press('c');
    expect(m.screen()).toBe('credits');
    expect(m.calls.stage.at(-1)).toBe('credits');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(m.focused()?.textContent).toContain('차고');
  });

  it('메인의 조작 안내 줄 "크레딧"을 마우스로 눌러도 들어간다 — 크레딧은 메인 목록에 없다', () => {
    m.menu.show('main');
    expect(m.texts('.mn-main__nav button').some((t) => t.includes('크레딧'))).toBe(false);
    m.$$<HTMLButtonElement>('.mn-bar button').find((b) => b.textContent?.includes('크레딧'))!.click();
    expect(m.screen()).toBe('credits');
  });

  it('밖에서 바로 띄운 크레딧에서 Esc는 메인으로', async () => {
    m.menu.show('credits');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });
});
