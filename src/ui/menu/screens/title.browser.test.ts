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

describe('타이틀 — Esc 게임 종료', () => {
  const ASKING = 'Esc한 번 더 누르면 게임을 종료합니다.';
  const escPrompt = (): HTMLButtonElement => m.$$<HTMLButtonElement>('.mn-bar .k-prompt').find((b) => b.textContent!.startsWith('Esc'))!;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    m.menu.show('title');
    vi.advanceTimersByTime(600);
  });
  afterEach(() => vi.useRealTimers());
  const esc = (repeat = false): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', repeat, bubbles: true, cancelable: true }));

  it('첫 번은 되묻기만 하고(하위 화면에서 Esc를 여러 번 누르다 튕겨 나가지 않게), 한 번 더 누르면 나간다', () => {
    expect(m.prompts()).toBe('Enter시작Esc게임 종료');
    esc();
    expect(m.prompts()).toBe(ASKING);
    expect(m.calls.leave).toBe(0);
    vi.advanceTimersByTime(600);
    esc();
    expect(m.calls.leave).toBe(1);
  });

  it('연달아 누른 것은 두 번째로 치지 않는다', () => {
    esc();
    vi.advanceTimersByTime(200);
    esc();
    expect(m.calls.leave).toBe(0);
    expect(m.prompts()).toBe(ASKING);
  });

  it('꾹 누르면(크롬에서 전체 화면 끄기) 물은 것을 거둔다 — 손을 떼고 다시 눌러도 처음부터 묻는다', () => {
    esc();
    vi.advanceTimersByTime(500);
    esc(true);
    expect(m.prompts()).toBe('Enter시작Esc게임 종료');
    vi.advanceTimersByTime(600);
    esc();
    expect(m.calls.leave).toBe(0);
    expect(m.prompts()).toBe(ASKING);
  });

  it('타이틀에 닿은 직후(0.5초)의 Esc는 듣지 않는다 — 하위 화면에서 연달아 누른 것이 질문이 되지 않게', () => {
    m.menu.show('main');
    esc();
    expect(m.screen()).toBe('title');
    vi.advanceTimersByTime(300);
    esc();
    expect(m.prompts()).toBe('Enter시작Esc게임 종료');
    vi.advanceTimersByTime(300);
    esc();
    expect(m.prompts()).toBe(ASKING);
  });

  it('3초가 지나면 원래 안내로 돌아가고, 다시 누르면 처음부터 묻는다', () => {
    esc();
    vi.advanceTimersByTime(2999);
    expect(m.prompts()).toBe(ASKING);
    vi.advanceTimersByTime(1);
    expect(m.prompts()).toBe('Enter시작Esc게임 종료');
    esc();
    expect(m.calls.leave).toBe(0);
    expect(m.prompts()).toBe(ASKING);
  });

  it('조작 안내 줄을 눌러도 같다(게임을 시작하지 않는다)', () => {
    escPrompt().click();
    expect(m.prompts()).toBe(ASKING);
    vi.advanceTimersByTime(600);
    escPrompt().click();
    expect(m.calls.leave).toBe(1);
    expect(m.screen()).toBe('title');
  });

  it('묻는 중에도 Enter로 시작하고, 넘어간 화면의 안내 줄을 뒤늦게 바꾸지 않는다', () => {
    esc();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true, cancelable: true }));
    expect(m.screen()).toBe('main');
    const shown = m.prompts();
    vi.advanceTimersByTime(4000);
    expect(m.prompts()).toBe(shown);
    expect(m.calls.leave).toBe(0);
  });

  it('⌫는 게임 종료가 아니다(메뉴에서 뒤로 가다 한 번 더 눌러도 아무 일이 없다)', () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backspace', bubbles: true, cancelable: true }));
    expect(m.prompts()).toBe('Enter시작Esc게임 종료');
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
