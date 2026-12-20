import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { LOGO_SIZE } from '../../../core/brand/logo';
import { mount, type Mounted } from './screenTestKit';

let m: Mounted;
beforeEach(() => {
  m = mount();
});
afterEach(() => m.dispose());

const initialViewport = { width: window.innerWidth, height: window.innerHeight };
afterAll(() => page.viewport(initialViewport.width, initialViewport.height));

const ASPECT = LOGO_SIZE.w / LOGO_SIZE.h;
/** 진입 연출을 끝까지 돌린다. */
const settle = (): void => document.getAnimations().forEach((a) => a.finish());
const rect = (el: Element): DOMRect => el.getBoundingClientRect();
const path = (img: HTMLImageElement): string => new URL(img.src).pathname;
/** 로고 그림을 받아 등장 연출이 시작될 때까지(is-in) 기다린다. */
const shown = (): Promise<void> =>
  vi.waitFor(() => {
    if (!m.$('.mn-title__logo.is-in')) throw new Error('로고가 아직 나타나지 않았다');
  });
/** 화면 단위 --u(px). */
function unit(): number {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;width:calc(1000 * var(--u));height:0';
  m.root().append(probe);
  const u = probe.getBoundingClientRect().width / 1000;
  probe.remove();
  return u;
}

describe('타이틀 — 로고', () => {
  it('제목 요소 하나가 이름을 갖고, 그 안의 로고 그림은 장식이다(두 번 읽지 않는다)', () => {
    m.menu.show('title');
    const h1 = m.$$('.mn-title h1');
    expect(h1).toHaveLength(1);
    expect(h1[0]!.getAttribute('aria-label')).toBe('ALL OUT GT');
    const img = m.$$<HTMLImageElement>('.mn-title h1 > img');
    expect(img).toHaveLength(1);
    expect(img[0]!.getAttribute('alt')).toBe('');
    expect(path(img[0]!)).toBe('/assets/brand/logo.svg');
    // 설명 문구 없이 로고만.
    expect(h1[0]!.textContent).toBe('');
    expect(m.$('.mn-title')!.textContent).toBe('');
  });

  it('1920×1080: 폭 617px, 로고 아래 끝과 키 위 끝 사이 65px, 조작 안내 줄과 같은 왼쪽 정렬선', async () => {
    await page.viewport(1920, 1080);
    m.menu.show('title');
    await shown();
    settle();
    const logo = rect(m.$('.mn-title h1 > img')!);
    expect(logo.width).toBeCloseTo(617, 0);
    expect(logo.width / logo.height).toBeCloseTo(ASPECT, 1);
    expect(rect(m.$('.mn-bar .k-key')!).top - logo.bottom).toBeCloseTo(65, 0);
    expect(logo.left).toBeCloseTo(rect(m.$('.mn-bar')!).left, 0);
  });

  it.each([
    [1280, 720],
    [1366, 657],
    [1440, 1080],
    [2560, 1080],
    [1024, 768],
  ] as const)('%i×%i: 왼쪽 아래에서 화면 폭의 32.14%·높이의 57.13%를 넘지 않고(차를 가리지 않게), 키 위로 65u', async (w, h) => {
    await page.viewport(w, h);
    m.menu.show('title');
    await shown();
    settle();
    const logo = rect(m.$('.mn-title h1 > img')!);
    expect(logo.width).toBeLessThanOrEqual(w * 0.3214 + 0.5);
    expect(logo.width).toBeLessThanOrEqual(h * 0.5713 + 0.5);
    expect(logo.width).toBeGreaterThan(Math.min(w * 0.25, h * 0.5));
    expect(logo.width / logo.height).toBeCloseTo(ASPECT, 1);
    expect(logo.left).toBeCloseTo(rect(m.$('.mn-bar')!).left, 0);
    expect(rect(m.$('.mn-bar .k-key')!).top - logo.bottom).toBeCloseTo(65 * unit(), 0);
    expect(logo.top).toBeGreaterThan(h / 2);
  });

  it('그림을 받기 전에는 숨겨 두고, 받으면 로고 전체가 1초 안에 올라오며 나타난다. 끝나면 제자리에 다 보인다', async () => {
    // 아직 받지 않은 그림(이 페이지는 앞 시험이 받아 두어 주소를 넣는 순간 다 받은 상태가 된다 — 그때는 기다리지 않고 바로 나타난다).
    const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
    m.menu.show('title');
    complete.mockRestore();
    const box = m.$('.mn-title__logo')!;
    expect(box.classList.contains('is-in')).toBe(false);
    expect(getComputedStyle(box).opacity).toBe('0');
    await shown();
    const anims = box.getAnimations();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      expect(anims).toHaveLength(1);
      const t = anims[0]!.effect!.getComputedTiming();
      expect(Number(t.endTime)).toBeLessThanOrEqual(1000);
    }
    settle();
    expect(getComputedStyle(box).opacity).toBe('1');
    expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(getComputedStyle(box).transform);
  });

  it('움직임 줄이기 설정이면 연출 없이 그냥 나타난다', () => {
    const rules = [...document.styleSheets].flatMap((s) => {
      try {
        return [...s.cssRules];
      } catch {
        return [];
      }
    });
    const reduced = rules.filter((r): r is CSSMediaRule => r instanceof CSSMediaRule && r.conditionText.includes('prefers-reduced-motion'));
    const logoRules = reduced.flatMap((r) => [...r.cssRules]).filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && r.selectorText.includes('mn-title__logo'));
    expect(logoRules.length).toBeGreaterThan(0);
    expect(logoRules.some((r) => r.style.animationName === 'none' || r.style.animation === 'none')).toBe(true);
  });
});

describe('메인 — 왼쪽 위 상표', () => {
  it('이름을 가진 로고 그림 하나, 글꼴 글자는 없다', () => {
    m.menu.show('main');
    const img = m.$$<HTMLImageElement>('.mn-brand img');
    expect(img).toHaveLength(1);
    expect(img[0]!.alt).toBe('ALL OUT GT');
    expect(path(img[0]!)).toBe('/assets/brand/logo.svg');
    expect(m.$('.mn-brand')!.textContent).toBe('');
  });

  it('1920×1080: 높이 48~72px, 제 비율, 타이틀 로고와 같은 왼쪽 정렬선', async () => {
    await page.viewport(1920, 1080);
    m.menu.show('title');
    const line = rect(m.$('.mn-title h1 > img')!).left;
    m.menu.show('main');
    settle();
    const logo = rect(m.$('.mn-brand img')!);
    expect(logo.height).toBeGreaterThanOrEqual(48);
    expect(logo.height).toBeLessThanOrEqual(72);
    expect(logo.width / logo.height).toBeCloseTo(ASPECT, 1);
    expect(logo.left).toBeCloseTo(line, 0);
  });

  it('작은 창(1280×720)에서도 메뉴 목록과 겹치지 않는다', async () => {
    await page.viewport(1280, 720);
    m.menu.show('main');
    settle();
    const logo = rect(m.$('.mn-brand img')!);
    expect(logo.bottom).toBeLessThan(rect(m.$('.mn-main__nav')!).top);
  });
});
