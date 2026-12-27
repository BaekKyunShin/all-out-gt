/// <reference types="@vitest/browser-playwright" />
// ↑ cdp()의 send 타입(움직임 줄이기 흉내).
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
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

  it('줄마다 제목(원본 링크) · 저작자 · 라이선스 표기가 있다', async () => {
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
    // 바로 위에 이 게임을 만든 사람이 있다 — 모델과 사진을 만든 사람들은 랜딩과 같이 「저작자」라고 부른다.
    expect(note).toContain('저작자들이');
    expect(note).not.toContain('제작자');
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

describe('크레딧 — 만든 사람(맨 위)', () => {
  const initialViewport = { width: window.innerWidth, height: window.innerHeight };
  afterAll(() => page.viewport(initialViewport.width, initialViewport.height));

  /** 서명이 써지는 꼴인가. */
  const writing = (): boolean => m.$('.mn-credits__sign')!.classList.contains('is-writing');
  const box = (selector: string): DOMRect => m.$(selector)!.getBoundingClientRect();

  it('머리말 앞에 한 일과 이름이 있고, 서명은 이름이 있는 그림이다', () => {
    m.menu.show('credits');
    const maker = m.$('.mn-credits__maker')!;
    expect(maker.nextElementSibling).toBe(m.$('.mn-credits__note'));
    expect(m.$('.mn-credits__role')!.textContent).toBe('기획·개발');
    expect(m.$('.mn-credits__name')!.textContent).toBe('신백균');
    const sign = m.$('.mn-credits__sign')!;
    expect(sign.getAttribute('role')).toBe('img');
    expect(sign.getAttribute('aria-label')).toBe('Baek Kyun Shin');
  });

  it.each([
    [1280, 720],
    [1536, 864],
    [1920, 1080],
    [2560, 1440],
    [3440, 1440],
    [1024, 768],
  ])('%i×%i: 서명은 이름과 같은 밑줄에 서고, 오른쪽 끝이 라이선스 표기와 맞고, 꼬리가 아래 선에 닿지 않는다', async (w, h) => {
    await page.viewport(w, h);
    m.save.data.seen.signature = true; // 자리를 재려면 가만히 있어야 한다
    m.menu.show('credits');
    await loaded();
    await document.fonts.ready;
    for (const a of m.$('.mn-credits__maker')!.getAnimations()) a.finish();
    const u = parseFloat(getComputedStyle(m.$('.mn-credits__maker')!).paddingBottom) / 24;
    const ink = box('.mn-credits__sign path');
    // 이름의 밑줄(글자가 서는 선): 높이 없는 조각의 아래 끝
    const mark = document.createElement('i');
    mark.style.display = 'inline-block';
    m.$('.mn-credits__name')!.append(mark);
    const baseline = mark.getBoundingClientRect().bottom;
    mark.remove();
    expect(box('.mn-credits__sign').bottom).toBeCloseTo(baseline, 0);
    expect(Math.abs(ink.right - box('.mn-credit__license').right)).toBeLessThanOrEqual(1);
    expect(box('.mn-credits__maker').bottom - ink.bottom).toBeGreaterThan(5 * u);
    // 이름과 붙지 않고, 제목(크레딧)까지 올라가지도 않는다.
    expect(ink.left - box('.mn-credits__name').right).toBeGreaterThan(24 * u);
    expect(ink.top).toBeGreaterThan(box('.mn-head').bottom);
    // 서명이 칸을 키우지 않는다: 칸의 높이는 두 줄 글자의 높이다.
    expect(box('.mn-credits__maker').height).toBeCloseTo(box('.mn-credits__role').height + 8 * u + box('.mn-credits__name').height + 24 * u + 1, 0);
  });

  it('작은 창에서도 목록이 네 줄은 다 보인다', async () => {
    await page.viewport(1280, 720);
    m.menu.show('credits');
    await loaded();
    const list = box('.mn-credits__list');
    expect(m.$$('.mn-credit').filter((el) => el.getBoundingClientRect().bottom <= list.bottom).length).toBeGreaterThanOrEqual(4);
  });

  it('서명은 처음 열 때 한 번만 써진다 — 본 것을 저장하므로 다시 열어도, 다음에 게임을 켜도 바로 보인다', async () => {
    const update = vi.spyOn(m.save, 'update');
    m.menu.show('main');
    await press('c');
    expect(writing()).toBe(true);
    expect(m.save.data.seen.signature).toBe(true);
    // 저장소에 남기는 길은 update뿐이다(다시 읽는 것은 store.test.ts).
    expect(update).toHaveBeenCalledTimes(1);
    await press('{Escape}');
    await press('c');
    expect(writing()).toBe(false);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('써지는 움직임은 이름이 선 뒤에 한 번 돈다', () => {
    m.menu.show('credits');
    const moves = m.$('.mn-credits__sign')!.getAnimations();
    expect(moves).toHaveLength(1);
    const { delay, duration, iterations } = moves[0]!.effect!.getComputedTiming();
    expect(delay).toBeGreaterThanOrEqual(200);
    expect(duration).toBeLessThanOrEqual(1200);
    expect(iterations).toBe(1);
  });

  it('움직임을 줄인 화면에서는 처음 열어도 바로 보인다', async () => {
    const session = cdp();
    await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    try {
      expect(matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true);
      m.menu.show('credits');
      expect(m.$('.mn-credits__sign')!.getAnimations()).toHaveLength(0);
    } finally {
      await session.send('Emulation.setEmulatedMedia', { features: [] });
    }
  });
});
