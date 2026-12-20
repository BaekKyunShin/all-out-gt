import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import './styles/global.css';
import { bootScreen } from './bootScreen';
import { mountBoot } from './bootTestKit';
import { mount, type Mounted } from './menu/screens/screenTestKit';

/** 첫 화면 로딩(index.html의 #boot) → 타이틀: 같은 자리의 로고를 넘겨받는다(src/ui/menu/screens/title.ts). */

let boot: ReturnType<typeof mountBoot> | undefined;
let m: Mounted;
beforeEach(() => {
  boot = mountBoot();
  m = mount();
});
afterEach(() => {
  m.dispose();
  boot?.cleanup();
});

const initialViewport = { width: window.innerWidth, height: window.innerHeight };
afterAll(() => page.viewport(initialViewport.width, initialViewport.height));

const shown = (): Promise<void> =>
  vi.waitFor(() => {
    if (!m.$('.mn-title__logo.is-in')) throw new Error('로고가 아직 나타나지 않았다');
  });
const visible = (el: Element): boolean => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
const bootLogo = (): HTMLImageElement => boot!.boot.querySelector<HTMLImageElement>('.boot-mark img')!;
const bootBar = (): HTMLElement => boot!.boot.querySelector<HTMLElement>('.boot-bar')!;

describe('첫 화면 로딩 → 타이틀 로고 넘겨받기', () => {
  it('로딩 화면이 서 있으면: 타이틀 로고는 올라오는 연출 없이 바로 그 자리에 서고, 로딩 화면은 로고를 내주고 막대만 남긴다', async () => {
    m.menu.show('title');
    // 그림을 받기 전에는 로딩 화면의 로고가 그대로(타이틀 로고는 아직 숨김).
    expect(visible(bootLogo())).toBe(true);
    await shown();
    const box = m.$('.mn-title__logo')!;
    expect(box.classList.contains('is-handoff')).toBe(true);
    expect(box.getAnimations()).toHaveLength(0);
    expect(getComputedStyle(box).opacity).toBe('1');
    expect(visible(bootLogo())).toBe(false);
    expect(visible(bootBar())).toBe(true);
    expect(getComputedStyle(boot!.boot).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });

  it('로딩 화면이 같은 로고 그림을 받아 두었으면 load를 기다리지 않고 타이틀이 선 그 작업 안에서 넘겨받는다 — 그 사이 한 프레임이라도 그려지면 그늘이 두 겹으로 짙어진다', async () => {
    await vi.waitFor(() => {
      if (!bootLogo().complete || bootLogo().naturalWidth === 0) throw new Error('로딩 화면 로고를 아직 받지 못했다');
    });
    const shade = getComputedStyle(boot!.boot).backgroundImage;
    const handOff = vi.spyOn(bootScreen()!, 'handOffLogo');
    m.menu.show('title');
    // 기다리지 않고(같은 작업 안) 바로.
    const box = m.$('.mn-title__logo')!;
    // 타이틀의 load 듣기 다음에 거는 듣기 — 뒤늦은 load가 지나간 뒤를 잰다.
    const loaded = new Promise((r) => m.$<HTMLImageElement>('.mn-title__logo img')!.addEventListener('load', r, { once: true }));
    expect(box.classList.contains('is-in')).toBe(true);
    expect(box.classList.contains('is-handoff')).toBe(true);
    expect(boot!.boot.classList.contains('is-bar')).toBe(true);
    // 그늘을 내주면 같은 그늘을 타이틀 화면이 그 자리에 세운다(로고 뒤 밝기가 그대로).
    expect(getComputedStyle(boot!.boot).backgroundImage).toBe('none');
    expect(getComputedStyle(m.root(), '::before').backgroundImage).toBe(shade);
    expect(handOff).toHaveBeenCalledTimes(1);
    // 뒤늦게 오는 load가 다시 하지 않는다(넘겨받기를 다시 묻지 않는다).
    await loaded;
    expect(handOff).toHaveBeenCalledTimes(1);
    expect(box.getAnimations()).toHaveLength(0);
  });

  it.each([
    [1600, 900],
    [1920, 1080],
    [1024, 768],
    [1280, 720],
    [2560, 1080],
  ] as const)('%i×%i: 로딩 화면 로고와 타이틀 로고가 같은 자리·크기(넘겨받을 때 움직이지 않는다), 막대는 조작 안내 정렬선에서 GT 판 아래 모서리까지, 로고와 조작 안내 사이', async (w, h) => {
    await page.viewport(w, h);
    m.menu.show('title');
    await shown();
    const a = bootLogo().getBoundingClientRect();
    const b = m.$('.mn-title__logo img')!.getBoundingClientRect();
    for (const k of ['left', 'top', 'width', 'height'] as const) expect(Math.abs(a[k] - b[k]), k).toBeLessThan(0.01);
    const bar = bootBar().getBoundingClientRect();
    expect(bar.left).toBeCloseTo(b.left, 2);
    expect(bar.left).toBeCloseTo(m.$('.mn-bar .k-key')!.getBoundingClientRect().left, 1);
    expect(bar.right).toBeLessThanOrEqual(b.right - b.width * 0.0788 + 0.01);
    expect(bar.top).toBeGreaterThan(b.bottom);
    expect(bar.bottom).toBeLessThan(m.$('.mn-bar .k-key')!.getBoundingClientRect().top);
  });

  it('밝아지기 전에 타이틀을 떠나면(Enter) 막대도 걷는다 — 다음 화면에는 그 자리에 다른 것이 선다', async () => {
    m.menu.show('title');
    await shown();
    await userEvent.keyboard('{Enter}');
    expect(m.$('.mn-title')).toBeNull();
    expect(boot!.boot.classList.contains('is-out')).toBe(true);
  });

  it('로딩 화면이 이미 걷혔으면(또는 없는 페이지) 평소처럼 올라오며 나타난다', async () => {
    bootScreen()!.drop();
    m.menu.show('title');
    await shown();
    const box = m.$('.mn-title__logo')!;
    expect(box.classList.contains('is-handoff')).toBe(false);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) expect(box.getAnimations()).toHaveLength(1);
    // 숨은 로딩 화면은 다시 서지 않는다.
    expect(boot!.boot.hidden).toBe(true);
  });
});
