import { expect, test, type Page } from '@playwright/test';
import { pretendGraphics, SOFTWARE } from './graphics';

/**
 * 첫 화면 로딩(index.html의 #boot, src/ui/bootScreen.ts): 게임 스크립트가 돌기 전 첫 그림부터 그늘·로고·막대가 서고(사진 #boot-art가
 * 오면 그 뒤에 깔린다), 여는 길마다 제때 걷힌다(App.ts bootEnd) — 타이틀은 같은 자리의 로고를 넘겨받고, 사진은 장면이 밝아지기 시작할 때 빠진다.
 */

/** 게임 첫 화면 스크립트(빌드의 진입 모듈). */
const GAME_JS = '**/assets/game-*.js';
/** 게임 첫 화면 CSS. */
const GAME_CSS = '**/assets/game-*.css';
/** 로딩 화면 사진(랜딩 첫 장과 같은 후보). */
const ART = /\/site\/sunset-lambo-\d+\.webp\?v=/;

interface Handoff {
  bootCls: string;
  barVisible: boolean;
  bootLogoVisible: boolean;
  titleAnims: number;
  handoff: boolean;
  /** 사진이 서 있다(숨지도 빠지는 중도 아니다). */
  artStanding: boolean;
}
interface Change {
  id: 'boot' | 'boot-art';
  cls: string;
  hidden: boolean;
  /** 같은 작업 안에서 바뀐 것은 같은 번호(MutationObserver 한 번에 함께 온다 — 그 사이에 그려지지 않았다). */
  batch: number;
}
interface BootWatch {
  /** #boot·#boot-art의 class·hidden이 바뀔 때마다. */
  log: Change[];
  /** 타이틀 로고가 나타난 순간(is-in)의 모습. */
  handoff: Handoff | null;
  title: boolean;
  /** 메뉴가 타이틀 화면이 된 작업 번호. */
  titleBatch: number;
}

/** 페이지 스크립트보다 먼저: #boot·#boot-art와 타이틀의 바뀜을 그 순간에 적는다(MutationObserver — 같은 작업 안, 그리기 전). */
function watchBoot(): void {
  const w = window as unknown as { __boot: BootWatch };
  const watch: BootWatch = { log: [], handoff: null, title: false, titleBatch: -1 };
  w.__boot = watch;
  const seen = (el: Element): boolean => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  let batch = 0;
  new MutationObserver((records) => {
    batch++;
    for (const r of records) {
      const el = r.target as HTMLElement;
      if (el.id === 'boot' || el.id === 'boot-art') watch.log.push({ id: el.id, cls: el.className, hidden: el.hidden === true, batch });
      if (el.classList?.contains('mn') && el.dataset.screen === 'title' && watch.titleBatch < 0) watch.titleBatch = batch;
      if (el.classList?.contains('mn-title__logo')) watch.title = true;
      if (!watch.handoff && el.classList?.contains('mn-title__logo') && el.classList.contains('is-in')) {
        const boot = document.getElementById('boot')!;
        const art = document.getElementById('boot-art')!;
        watch.handoff = {
          bootCls: boot.className,
          barVisible: seen(boot.querySelector('.boot-bar')!),
          bootLogoVisible: seen(boot.querySelector('.boot-mark img')!),
          titleAnims: el.getAnimations().length,
          handoff: el.classList.contains('is-handoff'),
          artStanding: !art.hidden && !art.classList.contains('is-out'),
        };
      }
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'data-screen'] });
}

const watched = (page: Page): Promise<BootWatch> => page.evaluate(() => (window as unknown as { __boot: BootWatch }).__boot);

/**
 * #boot(또는 사진 #boot-art)이 거친 모습(class 또는 hidden) 차례 — 한 번에 온 바뀜들은 그때 모습을 읽으므로 이어진 같은 것은 하나로.
 * 사진은 받는 동안의 표시(is-wait·is-late — 인라인 스크립트)를 빼고 걷기만 본다.
 */
async function states(page: Page, id: Change['id'] = 'boot'): Promise<string[]> {
  const out: string[] = [];
  for (const l of (await watched(page)).log) {
    if (l.id !== id) continue;
    const cls = id === 'boot' ? l.cls : l.cls.replace(/\bis-(wait|late)\b/g, '').trim();
    const s = l.hidden ? 'hidden' : cls;
    if (s === '' && id === 'boot-art') continue;
    if (out.at(-1) !== s) out.push(s);
  }
  return out;
}
const bootStates = (page: Page): Promise<string[]> => states(page);
const artStates = (page: Page): Promise<string[]> => states(page, 'boot-art');

/** 처음으로 그 모습이 된 작업 번호. */
async function batchOf(page: Page, id: Change['id'], test: (c: Change) => boolean): Promise<number> {
  return (await watched(page)).log.find((c) => c.id === id && test(c))?.batch ?? -1;
}
/** 사진이 걷히기 시작한 작업이 로딩 화면이 걷히기 시작한 작업과 같다(함께 빠진다). */
async function artLeftWithBoot(page: Page): Promise<void> {
  const art = await batchOf(page, 'boot-art', (c) => c.cls.includes('is-out'));
  expect(art).toBeGreaterThan(0);
  expect(art).toBe(await batchOf(page, 'boot', (c) => c.cls.includes('is-out')));
}
/** 시작하지 않은 판(로딩 화면 이외 걷는 것이 없다)의 사진은 다 받아 서 있다. */
async function artStands(page: Page): Promise<void> {
  await expect(page.locator('#boot-art img')).toBeVisible();
  expect(await page.locator('#boot-art img').evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(await page.locator('#boot-art').evaluate((a) => a.className.includes('is-out') || (a as HTMLElement).hidden)).toBe(false);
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

/** 하늘 사진을 붙잡아 장면이 밝아지기를 늦춘다(차·하늘이 자리 잡아야 밝아진다). 돌려준 함수로 푼다. */
async function holdSky(page: Page): Promise<() => void> {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/assets/sky/**', async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(watchBoot);
});

test('게임 스크립트가 돌기 전, 첫 그림부터 로고와 흐르는 막대가 서고 사진이 그 뒤에 깔린다(빈 화면 없음) @smoke', async ({ page }) => {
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
  // 사진: 랜딩 첫 장과 같은 후보 중 하나를 받아 캔버스 뒤에 깐다(스크립트 없이).
  await artStands(page);
  expect(await page.locator('#boot-art img').evaluate((i) => (i as HTMLImageElement).currentSrc)).toMatch(/\/site\/sunset-lambo-\d+\.webp\?v=[\w-]+$/);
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

test('타이틀은 같은 자리의 로고를 연출 없이 같은 작업 안에서 넘겨받고, 막대와 사진은 장면이 밝아지기 시작할 때까지 남았다가 걷힌다 @smoke', async ({ page }) => {
  await page.goto('/play/?quality=low');
  await expect(page.locator('.mn-title__logo.is-in')).toBeVisible();
  const w = await watched(page);
  expect(w.handoff).toEqual({ bootCls: 'is-bar', barVisible: true, bootLogoVisible: false, titleAnims: 0, handoff: true, artStanding: true });
  // 타이틀이 선 작업에서 바로 넘겨받았다(그 사이 한 프레임이라도 그려지면 그늘이 두 겹으로 짙어진다).
  expect(w.titleBatch).toBeGreaterThan(0);
  expect(w.titleBatch).toBe(await batchOf(page, 'boot', (c) => c.cls === 'is-bar'));
  await expect(page.locator('#boot')).toBeHidden({ timeout: 30_000 });
  expect(await bootStates(page)).toEqual(['is-bar', 'is-bar is-out', 'hidden']);
  await expect(page.locator('#boot-art')).toBeHidden();
  expect(await artStates(page)).toEqual(['is-out', 'hidden']);
  await artLeftWithBoot(page);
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

test('타이틀을 밝아지기 전에 떠나도(Enter) 사진은 밝아질 때까지 메뉴 뒤에 남는다', async ({ page }) => {
  const release = await holdSky(page);
  await page.goto('/play/?quality=low');
  await expect(page.locator('.mn-title__logo.is-in')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('.mn[data-screen="main"]')).toBeVisible();
  await expect(page.locator('#boot')).toBeHidden();
  await page.waitForTimeout(500);
  await artStands(page);
  release();
  await expect(page.locator('#boot-art')).toBeHidden({ timeout: 30_000 });
  expect(await artStates(page)).toEqual(['is-out', 'hidden']);
});

test('타이틀이 아닌 첫 화면(계정 화면): 로딩 화면은 메뉴가 서자마자 걷히고, 사진은 밝아질 때까지 메뉴 뒤에 서 있다가 걷힌다', async ({ page }) => {
  const release = await holdSky(page);
  await page.goto('/play/?screen=account&quality=low');
  await expect(page.locator('.mn[data-screen="account"]')).toBeVisible();
  await expect(page.locator('#boot')).toBeHidden();
  expect(await bootStates(page)).toEqual(['is-out', 'hidden']);
  expect((await watched(page)).title).toBe(false);
  await page.waitForTimeout(500);
  await artStands(page);
  expect(await artStates(page)).toEqual([]);
  release();
  await expect(page.locator('#boot-art')).toBeHidden({ timeout: 30_000 });
  expect(await artStates(page)).toEqual(['is-out', 'hidden']);
});

test('주소로 바로 달리면 첫 프레임을 그린 뒤 사진과 함께 걷힌다(로고를 넘겨받는 타이틀 없이)', async ({ page }) => {
  await page.goto('/play/?laps=1&ai=0&quality=low&cine=0&perfcheck=0&tod=day&weather=clear');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#boot')).toBeHidden();
  await expect(page.locator('#boot-art')).toBeHidden();
  const w = await watched(page);
  expect(w.title).toBe(false);
  expect(await bootStates(page)).toEqual(['is-out', 'hidden']);
  expect(await artStates(page)).toEqual(['is-out', 'hidden']);
  await artLeftWithBoot(page);
});

test('hud=0(소개용 캡처)이면 곧바로 숨는다', async ({ page }) => {
  await page.goto('/play/?hud=0&laps=1&ai=0&quality=low&cine=0&perfcheck=0&tod=day&weather=clear');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  expect(await page.locator('#boot').evaluate((b) => (b as HTMLElement).hidden === true)).toBe(true);
  expect(await page.locator('#boot-art').evaluate((b) => (b as HTMLElement).hidden === true)).toBe(true);
  expect(await bootStates(page)).toEqual(['hidden']);
  expect(await artStates(page)).toEqual(['hidden']);
});

test('품질을 바꿔 다시 연 바로 출발: 메뉴 없이 처음 모습(사진 포함) 그대로 서 있다가 장면이 밝아지기 시작하면 함께 걷힌다', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('apex-overdrive:quick-start', '1'));
  await page.goto('/play/?quality=low');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#boot .boot-mark img')).toBeVisible();
  await expect(page.locator('#boot-art img')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro', { timeout: 60_000 });
  await expect(page.locator('#boot')).toBeHidden();
  await expect(page.locator('#boot-art')).toBeHidden();
  const w = await watched(page);
  expect(w.title).toBe(false);
  expect(await bootStates(page)).toEqual(['is-out', 'hidden']);
  expect(await artStates(page)).toEqual(['is-out', 'hidden']);
  await artLeftWithBoot(page);
});

test('게임 스크립트를 받지 못하면 막대를 멈추고 그 자리에 안내 한 줄(끝없이 돌지 않는다)', async ({ page }) => {
  await page.route(GAME_JS, (route) => route.abort());
  await page.goto('/play/');
  await expect(page.locator('#boot')).toHaveClass('is-failed');
  await expect(page.locator('#boot .boot-bar')).toBeHidden();
  await expect(page.locator('#boot .boot-status')).toBeVisible();
  await expect(page.locator('#boot .boot-status')).toHaveText('게임을 불러오지 못했습니다. 새로 고침해 주세요');
  expect(await page.locator('#boot').evaluate((b) => b.getAnimations({ subtree: true }).length)).toBe(0);
  // 사진은 둔다(안내는 그늘이 가장 진한 막대 자리).
  await artStands(page);
});

// 늦게 = 게임 스크립트가 와 있는 때(랜딩이 미리 받아 두었다). 사파리는 이때 CSS의 실패보다 스크립트를 먼저 돌린다.
for (const late of [false, true])
  test(`게임 CSS를 ${late ? '늦게 ' : ''}받지 못해도 같은 안내를 하고 시작하지 않는다(글자도 메뉴도 없이 차만 보이지 않게) @smoke`, async ({ page }) => {
    const script = page.waitForEvent('requestfinished', (r) => /\/assets\/game-.*\.js/.test(r.url()));
    await page.route(GAME_CSS, async (route) => {
      if (late) {
        await script;
        await new Promise((done) => setTimeout(done, 300));
      }
      await route.abort();
    });
    await page.goto('/play/', { waitUntil: 'commit' });
    await expect(page.locator('#boot')).toHaveAttribute('data-run', '1');
    await expect(page.locator('#boot')).toHaveClass('is-failed');
    await expect(page.locator('#boot .boot-status')).toBeVisible();
    await expect(page.locator('#boot .boot-status')).toHaveText('게임을 불러오지 못했습니다. 새로 고침해 주세요');
    await artStands(page);
    await page.waitForTimeout(1000);
    expect(await page.locator('.mn').count()).toBe(0);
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
  await artStands(page);
  expect(await artStates(page)).toEqual([]);
  // 오류는 그대로 콘솔에 남는다(던진다).
  expect(errors.length).toBeGreaterThan(0);
});

test.describe('그래픽 가속이 꺼진 PC(CPU로 그린다): 까닭 없이 1분을 기다리게 하지 않고 먼저 묻는다', () => {
  test.beforeEach(({ page }) => pretendGraphics(page, SOFTWARE));
  const status = (page: Page) => page.locator('#boot .boot-status');

  test('게임을 바로 열면 막대 자리에 안내와 「그래도 열기」 — 누르면 열리고, 새로 고쳐도 다시 묻지 않는다', async ({ page }) => {
    await page.goto('/play/?quality=low');
    await expect(status(page)).toContainText('그래픽 가속이 꺼져 있습니다');
    await expect(page.locator('#boot .boot-bar')).toBeHidden();
    await artStands(page);
    // 무거운 시작은 아직 하지 않았다
    await expect(page.locator('html')).not.toHaveAttribute('data-ready', '1');
    await page.keyboard.press('Enter'); // 글을 읽지 않고 친 Enter로는 열리지 않는다
    await expect(status(page)).toContainText('그래픽 가속이 꺼져 있습니다');
    await page.getByRole('button', { name: '그래도 열기' }).click();
    await expect(page.locator('.mn-title')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: '그래도 열기' })).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.mn-title')).toBeVisible({ timeout: 30_000 });
  });

  test('랜딩에서 누르면 게임으로 넘어가지 않고 같은 말의 창 — 「그래도 열기」로 연 게임은 또 묻지 않는다', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: '게임 시작' }).first().click();
    const sheet = page.getByRole('dialog', { name: '그래픽 가속이 꺼져 있습니다' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('브라우저 설정에서 ‘가속’을 검색해 켜고 브라우저를 다시 시작해 주세요.');
    expect(new URL(page.url()).pathname).toBe('/');
    await sheet.getByRole('link', { name: '그래도 열기' }).click();
    await expect(page).toHaveURL(/\/play\//);
    await expect(page.locator('.mn-title')).toBeVisible({ timeout: 30_000 });
  });
});

test('움직임 줄이기 설정이면 막대가 흐르지 않고 천천히 밝아졌다 흐려진다', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route(GAME_JS, () => {}); // 스크립트를 붙잡아 로딩 화면만
  await page.goto('/play/', { waitUntil: 'commit' });
  await expect(page.locator('#boot .boot-bar')).toBeVisible();
  const anim = await page.evaluate(() => {
    const a = document.getElementById('boot')!.getAnimations({ subtree: true })[0] as CSSAnimation;
    return { name: a.animationName, props: [...new Set((a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k)))].sort() };
  });
  expect(anim.name).toBe('boot-breathe');
  expect(anim.props).not.toContain('transform');
  expect(anim.props).toContain('opacity');
});

test('사진이 늦게 오면 받는 동안 숨겨 두었다가(조금씩 그려지지 않게) 0.2초에 서서히 나타난다', async ({ page }) => {
  await page.route(GAME_JS, () => {}); // 스크립트를 붙잡아 로딩 화면만
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route(ART, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/play/', { waitUntil: 'commit' });
  await expect(page.locator('#boot-art')).toHaveClass('is-wait');
  await expect(page.locator('#boot .boot-mark img')).toBeVisible();
  // 로딩 화면이 처음 그려지기 전에 온 사진은 서서히 없이 선다 — 한 번 그려진 뒤에 보낸다.
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  release();
  await expect(page.locator('#boot-art')).toHaveClass('is-late');
  await artStands(page);
});

test('사진을 못 받으면 어두운 바탕 그대로(깨진 그림 표시·테두리 없이)', async ({ page }) => {
  await page.route(GAME_JS, () => {}); // 스크립트를 붙잡아 로딩 화면만
  await page.route(ART, (route) => route.abort());
  await page.goto('/play/', { waitUntil: 'commit' });
  await expect(page.locator('#boot .boot-mark img')).toBeVisible();
  await expect.poll(() => page.locator('#boot-art img').evaluate((i) => (i as HTMLImageElement).complete)).toBe(true);
  await expect(page.locator('#boot-art')).toHaveClass('is-wait');
  // 투명(Playwright의 toBeVisible은 투명도를 보지 않는다).
  expect(await page.locator('#boot-art img').evaluate((i) => getComputedStyle(i).opacity)).toBe('0');
});
