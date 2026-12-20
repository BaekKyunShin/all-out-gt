import { expect, test, type Page } from '@playwright/test';

/**
 * 첫 화면 로딩(index.html의 #boot, src/ui/bootScreen.ts): 게임 스크립트가 돌기 전 첫 그림부터 로고와 막대가 서고,
 * 여는 길마다 제때 걷힌다(App.ts bootEnd) — 타이틀은 같은 자리의 로고를 넘겨받는다.
 */

/** 게임 첫 화면 스크립트(빌드의 진입 모듈). */
const GAME_JS = '**/assets/game-*.js';

interface Handoff {
  bootCls: string;
  barVisible: boolean;
  bootLogoVisible: boolean;
  titleAnims: number;
  handoff: boolean;
}
interface BootWatch {
  /** #boot의 class·hidden이 바뀔 때마다. */
  log: { cls: string; hidden: boolean }[];
  /** 타이틀 로고가 나타난 순간(is-in)의 모습. */
  handoff: Handoff | null;
  title: boolean;
}

/** 페이지 스크립트보다 먼저: #boot와 타이틀 로고의 바뀜을 그 순간에 적는다(MutationObserver — 같은 작업 안, 그리기 전). */
function watchBoot(): void {
  const w = window as unknown as { __boot: BootWatch };
  const watch: BootWatch = { log: [], handoff: null, title: false };
  w.__boot = watch;
  const seen = (el: Element): boolean => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target as HTMLElement;
      if (el.id === 'boot') watch.log.push({ cls: el.className, hidden: el.hidden === true });
      if (el.classList?.contains('mn-title__logo')) watch.title = true;
      if (!watch.handoff && el.classList?.contains('mn-title__logo') && el.classList.contains('is-in')) {
        const boot = document.getElementById('boot')!;
        watch.handoff = {
          bootCls: boot.className,
          barVisible: seen(boot.querySelector('.boot-bar')!),
          bootLogoVisible: seen(boot.querySelector('.boot-mark img')!),
          titleAnims: el.getAnimations().length,
          handoff: el.classList.contains('is-handoff'),
        };
      }
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
}

const watched = (page: Page): Promise<BootWatch> => page.evaluate(() => (window as unknown as { __boot: BootWatch }).__boot);

/** #boot이 거친 모습(class 또는 hidden) 차례 — 한 번에 온 바뀜들은 그때 모습을 읽으므로 이어진 같은 것은 하나로. */
async function bootStates(page: Page): Promise<string[]> {
  const out: string[] = [];
  for (const l of (await watched(page)).log) {
    const s = l.hidden ? 'hidden' : l.cls;
    if (out.at(-1) !== s) out.push(s);
  }
  return out;
}

/** 로딩 화면 로고와 타이틀 로고의 자리(숨었으면 잠깐 꺼내 잰다 — 같은 작업 안이라 그려지지 않는다). */
function logoRects(page: Page): Promise<{ boot: DOMRect; title: DOMRect }> {
  return page.evaluate(() => {
    const boot = document.getElementById('boot')!;
    const hidden = boot.hidden === true;
    boot.hidden = false;
    const r = {
      boot: boot.querySelector('.boot-mark img')!.getBoundingClientRect().toJSON() as DOMRect,
      title: document.querySelector('.mn-title__logo img')!.getBoundingClientRect().toJSON() as DOMRect,
    };
    boot.hidden = hidden;
    return r;
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(watchBoot);
});

test('게임 스크립트가 돌기 전, 첫 그림부터 로고와 흐르는 막대가 선다(빈 화면 없음) @smoke', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route(GAME_JS, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/play/', { waitUntil: 'commit' });
  // 첫 그림(로고 = 내용 있는 첫 그림)이 게임 스크립트를 받기 전에 그려졌다.
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('first-contentful-paint').length)).toBe(1);
  await expect(page.locator('#boot')).toBeVisible();
  await expect(page.locator('#boot .boot-mark img')).toBeVisible();
  await expect(page.locator('#boot .boot-bar')).toBeVisible();
  await expect(page.locator('#boot .boot-status')).toHaveText('불러오는 중');
  expect(await page.locator('.mn').count()).toBe(0);
  // 막대가 돈다(합성기 애니메이션 — 시각이 흐른다).
  const time = (): Promise<number> =>
    page.evaluate(() => Number(document.getAnimations().find((a) => (a as CSSAnimation).animationName === 'boot-slide')?.currentTime ?? -1));
  const t0 = await time();
  await page.waitForTimeout(200);
  expect(await time()).toBeGreaterThan(t0);
  release();
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.mn-title')).toBeVisible();
});

test('타이틀은 같은 자리의 로고를 연출 없이 넘겨받고, 막대는 장면이 밝아지기 시작할 때까지 남았다가 걷힌다 @smoke', async ({ page }) => {
  await page.goto('/play/?quality=low');
  await expect(page.locator('.mn-title__logo.is-in')).toBeVisible();
  const h = (await watched(page)).handoff!;
  expect(h).toEqual({ bootCls: 'is-bar', barVisible: true, bootLogoVisible: false, titleAnims: 0, handoff: true });
  await expect(page.locator('#boot')).toBeHidden({ timeout: 30_000 });
  expect(await bootStates(page)).toEqual(['is-bar', 'is-bar is-out', 'hidden']);
  // 자리가 같다(넘겨받을 때 움직이지 않는다): 창 크기마다.
  for (const [width, height] of [
    [1600, 900],
    [1920, 1080],
    [1024, 768],
  ] as const) {
    await page.setViewportSize({ width, height });
    const r = await logoRects(page);
    for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(r.boot[k] - r.title[k]), `${width}×${height} ${k}`).toBeLessThan(0.01);
  }
});

test('주소로 바로 달리면 첫 프레임을 그린 뒤 걷힌다(로고를 넘겨받는 타이틀 없이)', async ({ page }) => {
  await page.goto('/play/?laps=1&ai=0&quality=low&cine=0&perfcheck=0&tod=day&weather=clear');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#boot')).toBeHidden();
  const w = await watched(page);
  expect(w.title).toBe(false);
  expect(await bootStates(page)).toEqual(['is-out', 'hidden']);
});

test('hud=0(소개용 캡처)이면 곧바로 숨는다', async ({ page }) => {
  await page.goto('/play/?hud=0&laps=1&ai=0&quality=low&cine=0&perfcheck=0&tod=day&weather=clear');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  expect(await page.locator('#boot').evaluate((b) => (b as HTMLElement).hidden === true)).toBe(true);
  expect(await bootStates(page)).toEqual(['hidden']);
});

test('품질을 바꿔 다시 연 바로 출발: 메뉴 없이 처음 모습 그대로 서 있다가 장면이 밝아지기 시작하면 걷힌다', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('apex-overdrive:quick-start', '1'));
  await page.goto('/play/?quality=low');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#boot .boot-mark img')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro', { timeout: 60_000 });
  await expect(page.locator('#boot')).toBeHidden();
  const w = await watched(page);
  expect(w.title).toBe(false);
  expect(await bootStates(page)).toEqual(['is-out', 'hidden']);
});

test('게임 스크립트를 받지 못하면 막대를 멈추고 그 자리에 안내 한 줄(끝없이 돌지 않는다)', async ({ page }) => {
  await page.route(GAME_JS, (route) => route.abort());
  await page.goto('/play/');
  await expect(page.locator('#boot')).toHaveClass('is-failed');
  await expect(page.locator('#boot .boot-bar')).toBeHidden();
  await expect(page.locator('#boot .boot-status')).toBeVisible();
  await expect(page.locator('#boot .boot-status')).toHaveText('게임을 불러오지 못했습니다. 새로 고침해 주세요');
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('WebGL2를 못 쓰는 브라우저면 시작이 실패한 자리에 새로 고침 대신 브라우저 안내', async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === 'webgl2' || kind === 'webgl' ? null : (get as (...a: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof get;
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/play/');
  await expect(page.locator('#boot')).toHaveClass('is-failed');
  await expect(page.locator('#boot .boot-bar')).toBeHidden();
  await expect(page.locator('#boot .boot-status')).toBeVisible();
  await expect(page.locator('#boot .boot-status')).toContainText('이 브라우저는 3D 화면을 지원하지 않습니다');
  await expect(page.locator('#boot .boot-status')).not.toContainText('새로 고침');
  // 오류는 그대로 콘솔에 남는다(던진다).
  expect(errors.length).toBeGreaterThan(0);
});

test('움직임 줄이기 설정이면 막대가 흐르지 않고 천천히 밝아졌다 흐려진다', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route(GAME_JS, () => {}); // 스크립트를 붙잡아 로딩 화면만
  await page.goto('/play/', { waitUntil: 'commit' });
  await expect(page.locator('#boot .boot-bar')).toBeVisible();
  const anim = await page.evaluate(() => {
    const a = document.getAnimations()[0] as CSSAnimation;
    return { name: a.animationName, props: [...new Set((a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k)))].sort() };
  });
  expect(anim.name).toBe('boot-breathe');
  expect(anim.props).not.toContain('transform');
  expect(anim.props).toContain('opacity');
});
