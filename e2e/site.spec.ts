import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { NEWS, NEWS_MAX } from '../site/news';
import { ACCOUNT_KEY } from '../src/online/account';
import type { MyRecordsAnswer, RaceResult } from '../src/online/types';
import { SIM_VERSION } from '../src/sim/version';
import { dropAccount, dropAfterEach, freshNickname, ORIGIN, PASSWORD, rememberAccount, SIGNUP_LIMITED, signUp } from './account';
import { apiPost, watchErrors } from './fixture';
import { test } from './graphics';

// 랜딩(배포 `/`, site/ — 포털형). 검색으로 들어온 사람이 버튼 한 번으로 게임에 들어가는지 본다.

/** 로그인 창 시험이 화면에서 만든 계정을 끝날 때 지운다(가입은 접속 주소당 한 시간 30번 — 이 파일은 가입 둘). */
const dropLater = dropAfterEach();

/**
 * 게임을 실제로 여는 단계의 기다림: GPU 없는 CI(리눅스 SwiftShader)에서는 게임 첫 화면까지 24초~1분을 넘기고, 그동안 주 스레드가 몇 초씩
 * 멈춰 키 입력(전체 화면 켜기 등)도 늦게 듣는다. 기본 5초로 재면 코드와 상관없이 가끔 시간 초과로 깨진다(2026-12-20 main CI).
 */
const GAME = { timeout: 60_000 };

/** 내 기록 표의 칸 수: 서킷 넷 × 레이스 · 기록 도전(줄이 게임의 서킷과 같은지는 build.spec.ts가 본다). */
const LAP_CELLS = 8;

/**
 * 미리보기 서버의 /api는 첫 요청 때 처리기와 메모리 DB(PGlite)를 띄운다(server/devApi.ts lazyRuntime) — 느린 CI에서는 몇 초 걸려,
 * 그 첫 요청을 맡은 시험의 기본 기다림(5초)을 넘긴다(2026-12-20 main CI: 401 시험이 「받는 중」에 머물렀다). 파일을 시작할 때 한 번 미리 띄운다.
 */
test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: ORIGIN });
  expect((await api.get('/api/nickname?name=warmup', { timeout: 60_000 })).status()).toBe(200);
  await api.dispose();
});

/** 페이지가 보낸 /api 요청(경로 + 주소 조건). 로그인 기억이 없으면 랜딩은 묻지 않는다(계정 기록 계획 4.1 속도 조건). */
function apiCalls(page: Page): string[] {
  const calls: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) calls.push(u.pathname + u.search);
  });
  return calls;
}

test('랜딩이 오류 없이 열리고, 첫 화면의 「게임 시작」을 누르면 게임(/play/)이 열린다 @smoke', async ({ page }) => {
  test.slow();
  const errors = watchErrors(page);
  const api = apiCalls(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('ALL OUT GT');
  const cta = page.locator('[data-hero-cta]');
  await expect(cta).toBeVisible();
  // 처음 온 사람: 시작 버튼은 「게임 시작」 하나(기록 도전은 게임 안에서 고른다), 내 기록은 로그인 전 꼴.
  await expect(cta).toHaveText('게임 시작');
  await expect(page.locator('.hero__note')).toBeHidden();
  await expect(page.locator('[data-hero-copy]')).toBeHidden();
  // 본문에서 게임을 시작하는 버튼은 첫 화면과 맨 아래 둘이다(머리띠 버튼은 본문 밖).
  await expect(page.locator('main a.cta[data-play]')).toHaveCount(2);
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  await expect(page.locator('.records__guest')).toBeVisible();
  await expect(page.locator('.laps .lap.is-none')).toHaveCount(LAP_CELLS);
  await expect(page.locator('.records .skel').first()).toBeHidden();
  // 머리띠 「게임 시작」은 히어로 버튼을 지나 스크롤하면 나타난다.
  await expect(page.locator('.gnb__start')).toBeHidden();
  await page.locator('#guide').scrollIntoViewIfNeeded();
  await expect(page.locator('.gnb__start')).toBeVisible();
  // 머리띠는 불투명하다: 반투명하면 스크롤한 뒤 히어로 제목이 메뉴 글자 뒤로 비친다(3.6 검토).
  expect(await page.locator('.gnb').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(13, 15, 18)');
  await page.evaluate(() => scrollTo(0, 0));
  // 로그인 기억이 없으면 서버에 묻지 않는다.
  expect(api).toEqual([]);
  await expect(cta).toHaveAttribute('href', '/play/?fullscreen=1');
  await cta.click();
  // 누르면 바로 전체 화면이고, 게임 타이틀까지 그대로다(타이틀에서 한 번 더 누르지 않는다).
  await expect.poll(() => fullscreen(page)).toBe(true);
  await page.waitForURL('**/play/?fullscreen=1');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1', GAME);
  await expect(page.locator('#game-canvas')).toBeVisible();
  await expect(page.locator('.mn-title')).toBeVisible(GAME);
  expect(await fullscreen(page)).toBe(true);
  expect(errors).toEqual([]);
});

const fullscreen = (page: Page): Promise<boolean> => page.evaluate(() => document.fullscreenElement !== null);

/** 게임 본체를 빈 스크립트로 바꾼다(돌았다는 표시만): 게임이 이어받는 데까지만 보는 시험용. GPU 없는 CI에서는 장면을 짓는 20초 가까이 페이지가 답하지 못한다. */
async function emptyGame(page: Page): Promise<void> {
  await page.route('**/assets/game-*.js', (route) => route.fulfill({ contentType: 'text/javascript', body: "document.documentElement.dataset.ran = '1';" }));
}

test('「게임 시작」: 페이지를 옮기지 않고 이 문서가 게임이 된다 — 누른 순간 켠 전체 화면이 풀리지 않는다 @smoke', async ({ page }) => {
  await emptyGame(page);
  await page.goto('/');
  await page.evaluate(() => Object.assign(window, { landed: true }));
  const errors = watchErrors(page);
  await page.locator('[data-hero-cta]').click();
  await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
  expect(await page.evaluate(() => (window as unknown as { landed?: boolean }).landed)).toBe(true);
  expect(await fullscreen(page)).toBe(true);
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/play/?fullscreen=1');
  await expect(page).toHaveTitle('ALL OUT GT');
  await expect(page.locator('#boot .boot-mark img')).toBeVisible();
  await expect(page.locator('#boot-art img')).toBeVisible();
  expect(errors).toEqual([]);
});

test('페이지 어디의 「게임 시작」이든(머리띠 · 맨 아래) 같다: 내려온 자리가 남지 않고 로딩 화면이 화면을 꽉 채운다', async ({ page }) => {
  await emptyGame(page);
  for (const button of ['.gnb__start', 'main a.cta[data-play] >> nth=1']) {
    await page.goto('/');
    await page.locator('main a.cta[data-play]').last().scrollIntoViewIfNeeded();
    await expect(page.locator('.gnb__start')).toBeVisible();
    await page.locator(button).click();
    await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
    const got = await page.evaluate(() => {
      const box = (sel: string): number[] => {
        const r = document.querySelector(sel)!.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height];
      };
      return { scroll: scrollY, on: document.fullscreenElement !== null, view: [0, 0, innerWidth, innerHeight], boot: box('#boot'), photo: box('#boot-art img') };
    });
    expect(got.scroll, button).toBe(0);
    expect(got.on, button).toBe(true);
    expect(got.boot, button).toEqual(got.view);
    expect(got.photo, button).toEqual(got.view);
  }
});

/**
 * 공개 주소에서만 도는 것(방문 수 세기 — site/visits.ts)을 본다: 그 주소의 요청을 모두 가로채 미리보기 서버의 답으로 채운다(바깥으로 나가지 않는다).
 * 방문 수 스크립트는 공식 것처럼 군다 — 스스로 세게 두면 이력 함수를 바꾸고 리스너를 거는 것까지. 돌려주는 것은 세어 보낸 주소들.
 */
async function publicSite(page: Page): Promise<string[]> {
  const counted: string[] = [];
  await page.route(`${PUBLIC}/**`, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    if (pathname === '/_vercel/insights/view') {
      counted.push((route.request().postDataJSON() as { o: string }).o);
      return route.fulfill({ body: 'OK' });
    }
    if (pathname !== '/_vercel/insights/script.js') return route.fulfill({ response: await route.fetch({ url: ORIGIN + pathname + search }) });
    await route.fulfill({
      contentType: 'text/javascript',
      body: `(() => {
        const auto = !document.currentScript.dataset.disableAutoTrack;
        let edit = (e) => e, at = null;
        const view = () => {
          const u = new URL(location.href);
          if (at && u.pathname !== at) { u.pathname = at; u.search = ''; }
          fetch('/_vercel/insights/view', { method: 'POST', keepalive: true, body: JSON.stringify({ o: edit({ type: 'pageview', url: u.href }).url }) });
        };
        window.vai = true;
        window.va = (what, how) => { if (what === 'beforeSend') edit = how; else if (what === 'pageview') { at = how.path; view(); } };
        for (const [what, how] of window.vaq ?? []) window.va(what, how);
        if (!auto) return;
        view();
        const push = history.pushState.bind(history);
        history.pushState = (...a) => { push(...a); view(); };
        addEventListener('popstate', view);
      })();`,
    });
  });
  return counted;
}
const PUBLIC = 'https://alloutgt.com';

test('방문 수: 공개 주소에서 첫 화면과 「게임 시작」을 한 번씩 세고(주소의 ? 뒤는 빼고), 다른 주소에서는 세지 않는다. 받지 못해도 그대로 시작된다', async ({ page }) => {
  const errors = watchErrors(page);
  const counted = await publicSite(page);
  await emptyGame(page); // 나중에 건 것이 먼저 답한다
  await page.goto(`${PUBLIC}/?utm_source=x`);
  await expect.poll(() => counted).toEqual([`${PUBLIC}/`]);
  await page.locator('[data-hero-cta]').click();
  await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
  await expect.poll(() => counted).toEqual([`${PUBLIC}/`, `${PUBLIC}/play/`]);
  expect(errors).toEqual([]);
  // 광고 차단: 스크립트가 막혀도 시작은 그대로다
  counted.length = 0;
  await page.route(`${PUBLIC}/_vercel/**`, (route) => route.abort());
  await page.goto(`${PUBLIC}/`);
  await page.locator('[data-hero-cta]').click();
  await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
  expect(counted).toEqual([]);
  // 미리보기 주소에서는 받지도 않는다
  const asked: string[] = [];
  page.on('request', (r) => asked.push(r.url()));
  await page.goto('/');
  await expect(page.locator('.gallery[data-ready="1"]')).toBeAttached();
  expect(asked.filter((u) => u.includes('/_vercel/'))).toEqual([]);
});

for (const site of ['', PUBLIC]) {
test(`게임이 이어받으면 랜딩이 하던 일은 하나도 남지 않는다 — /play/를 바로 연 것과 문서·리스너가 같고, 저절로 도는 것이 없다${site && '(방문 수를 세는 공개 주소)'}`, async ({ page }) => {
  if (site) await publicSite(page);
  await emptyGame(page); // 나중에 건 것이 먼저 답한다
  await page.addInitScript(() => {
    const seen = { frames: 0, timers: new Set<number>() };
    Object.assign(window, { seen });
    const [raf, set, clear] = [requestAnimationFrame.bind(window), setInterval.bind(window) as (...a: unknown[]) => number, clearInterval.bind(window)];
    window.requestAnimationFrame = (fn) => {
      seen.frames++;
      return raf(fn);
    };
    window.setInterval = ((...a: unknown[]) => {
      const id = set(...a);
      seen.timers.add(id);
      return id;
    }) as typeof setInterval;
    window.clearInterval = (id) => {
      seen.timers.delete(id as number);
      clear(id);
    };
  });
  const cdp = await page.context().newCDPSession(page);
  const look = async (): Promise<Record<'listeners' | 'head' | 'body' | 'loops' | 'names', unknown>> => {
    await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
    await page.waitForTimeout(700);
    const listeners: string[] = [];
    for (const on of ['window', 'document', 'document.documentElement', 'document.body', 'document.fonts']) {
      const { result } = await cdp.send('Runtime.evaluate', { expression: on });
      const { listeners: found } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId! });
      listeners.push(...found.map((l) => `${on} ${l.type}${l.useCapture ? ' (capture)' : ''}`));
    }
    return page.evaluate(async (listeners) => {
      const { seen } = window as unknown as { seen: { frames: number; timers: Set<number> } };
      const before = seen.frames;
      await new Promise((r) => setTimeout(r, 500));
      const outer = (els: HTMLCollection): string[] =>
        [...els].map((el) => {
          const copy = el.cloneNode(true) as Element;
          for (const e of [copy, ...copy.querySelectorAll('*')]) {
            if (e.matches('#boot')) e.removeAttribute('style'); // 막대 위상(시각)
            // 로딩 사진은 고르거나 받지 않고 덮개의 것을 물려받는다(index.html data-direct — 바로 열 때만)
            if (e.matches('#boot-art')) e.removeAttribute('class');
            if (e.matches('#boot-art img, script[data-direct]')) e.remove();
          }
          return copy.matches('script[data-direct], link[imagesrcset]') ? '' : copy.outerHTML;
        });
      // 바꿔 끼운 이력 함수는 history 자신의 이름으로 남는다
      const names = [...Object.getOwnPropertyNames(history), ...Object.getOwnPropertyNames(window).filter((k) => /^va(q|i)?$/.test(k))];
      return { listeners: listeners.sort(), head: outer(document.head.children).filter(Boolean).sort(), body: outer(document.body.children).filter(Boolean), loops: { perHalfSecond: seen.frames - before, intervals: seen.timers.size }, names };
    }, listeners);
  };

  await page.goto(`${site}/play/?fullscreen=1`);
  const direct = await look();
  await page.goto(`${site}/`);
  await expect(page.locator('.gallery[data-ready="1"]')).toBeAttached(); // 랜딩의 움직임이 다 걸렸다
  if (site) await expect.poll(() => page.evaluate(() => (window as unknown as { vai?: boolean }).vai)).toBe(true);
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(400);
  await page.mouse.wheel(0, -2000);
  await expect(page.locator('.gnb__start')).toBeHidden();
  await page.locator('[data-hero-cta]').click();
  const handed = await look();

  // 덮개가 걷힌 순간부터 사진이 다 서 있다(서서히 나타나는 중 · 받는 중이 아니다).
  expect(await page.locator('#boot-art').getAttribute('class')).toBeNull();
  expect(await page.locator('#boot-art img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  expect(handed.loops).toEqual({ perHalfSecond: 0, intervals: 0 });
  expect(handed.names).toEqual([]);
  expect(handed.head).toEqual(direct.head);
  expect(handed.body).toEqual(direct.body);
  expect(handed.listeners).toEqual(direct.listeners);
});
}

test('「게임 시작」 뒤의 뒤로 · 앞으로 가기는 주소와 화면이 함께 바뀐다 — 게임을 새로 고친 뒤에도(한 문서의 두 주소라 브라우저는 주소만 바꾼다) @smoke', async ({ page }) => {
  await emptyGame(page);
  const landing = async (): Promise<void> => {
    await expect(page.locator('[data-hero-cta]')).toBeVisible();
    await expect(page.locator('#boot')).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe('/');
  };
  const game = async (): Promise<void> => {
    await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
    await expect(page.locator('#boot')).toHaveCount(1);
    await expect(page.locator('[data-hero-cta]')).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe('/play/');
  };
  const go = (by: number): Promise<void> => page.evaluate((n) => history.go(n), by);
  await page.goto('/');
  await page.locator('[data-hero-cta]').click();
  await game();
  await go(-1);
  await landing();
  await go(1);
  await game();
  await page.reload();
  await game();
  await go(-1);
  await landing();
  // 랜딩 안에서 자리를 옮긴 것(#guide)은 새로 열지 않는다.
  await page.evaluate(() => Object.assign(window, { same: true }));
  await page.locator('.gnb__nav a[href="#guide"]').click();
  await go(-1);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true);
});

test('뒤로 온 랜딩의 스크립트가 돌기 전에 앞으로 가도 게임이 열린다(그 사이의 누름은 아무도 듣지 못한다)', async ({ page }) => {
  await emptyGame(page);
  await page.goto('/');
  await page.locator('[data-hero-cta]').click();
  await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
  let release = (): void => {};
  const held = new Promise<void>((go) => (release = go));
  await page.route('**/assets/site-*.js', async (route) => {
    await held;
    await route.continue();
  });
  // 스크립트를 붙잡아 둔 동안에는 load가 오지 않는다 → 보이는 것으로 기다린다.
  await page.evaluate(() => history.go(-1));
  await expect(page.locator('[data-hero-cta]')).toBeVisible();
  await page.evaluate(() => history.go(1));
  await expect.poll(() => new URL(page.url()).pathname).toBe('/play/');
  release();
  await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
  await expect(page.locator('[data-hero-cta]')).toHaveCount(0);
});

test('게임 HTML을 받지 못하면 예전처럼 페이지를 옮긴다(전체 화면은 타이틀에서 시작할 때 켠다)', async ({ page }) => {
  await emptyGame(page);
  let refused = 0;
  await page.route(
    (url) => url.pathname === '/play/',
    (route) => {
      if (route.request().resourceType() === 'document') return route.continue();
      refused++;
      return route.abort();
    },
  );
  await page.goto('/');
  await page.evaluate(() => Object.assign(window, { landed: true }));
  await page.locator('[data-hero-cta]').click();
  await page.waitForURL('**/play/?fullscreen=1');
  await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
  expect(refused).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { landed?: boolean }).landed)).toBeUndefined();
  await expect(page.locator('html')).not.toHaveAttribute('data-fullscreen', 'on');
});

test('옮기다 멈춰 다시 누르면 또 옮긴다 — 여기에 게임을 세우면 먼저 떠난 이동이 뒤늦게 와서 게임이 처음부터 다시 열린다', async ({ page }) => {
  await emptyGame(page);
  let moves = 0;
  let reads = 0;
  await page.route(
    (url) => url.pathname === '/play/',
    async (route) => {
      if (route.request().resourceType() !== 'document') {
        if (moves === 0) return route.abort();
        reads++;
        return route.continue();
      }
      moves++;
      if (moves > 1) await route.continue(); // 첫 이동에는 답하지 않는다
    },
  );
  await page.goto('/');
  // 이동이 멈춘 동안에는 Playwright가 페이지에 묻지 못한다(이동이 끝나기를 기다린다) → 덮개가 걷히면 페이지가 스스로 다시 누른다.
  await page.evaluate(() => {
    const launch = document.querySelector('[data-launch]')!;
    const start = document.querySelector<HTMLElement>('[data-hero-cta]')!;
    new MutationObserver(() => !launch.classList.contains('is-on') && start.click()).observe(launch, { attributes: true, attributeFilter: ['class'] });
    start.click();
  });
  await expect.poll(() => moves + reads, { timeout: 12_000 }).toBe(2);
  expect({ moves, reads }).toEqual({ moves: 2, reads: 0 });
  await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
});

test('움직임을 줄인 화면에서도 누르면 바로 전체 화면이고, 덮개가 움직임 없이 선다', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await emptyGame(page);
  await page.goto('/');
  const got = await page.evaluate(() => {
    document.querySelector<HTMLElement>('[data-hero-cta]')!.click();
    const launch = document.querySelector('[data-launch]')!;
    const moving = document.getAnimations().filter((a) => a instanceof CSSTransition && Number(a.effect!.getTiming().duration) > 1 && (a.effect as KeyframeEffect).target?.closest('[data-launch]'));
    return { cls: launch.className, art: getComputedStyle(launch.querySelector('.launch__art')!).opacity, moving: moving.length };
  });
  expect(got).toEqual({ cls: 'launch is-on is-still', art: '1', moving: 0 });
  await expect(page.locator('html')).toHaveAttribute('data-ran', '1');
  await expect(page.locator('#boot')).toBeVisible();
  await context.close();
});

test('「게임 시작」: 떠 있던 사진이 그대로 펼쳐져 게임 로딩 화면이 된다 — 세 장 모두(사용자 결정 2026-12-25) @smoke', async ({ page }) => {
  await emptyGame(page);
  for (const [slide, photo] of [
    ['alpine', 'alpine-amg'],
    ['garage', 'feature-cars'],
    ['dusk', 'sunset-lambo'],
  ] as const) {
    await page.goto('/');
    await page.locator(`#slide-tab-${slide}`).click();
    const name = new RegExp(`/site/${photo}-\\d+\\.webp\\?v=[\\w-]+$`);
    // 넘어가는 움직임이 끝나고, 덮개도 같은 사진을 받아 두었다.
    await expect(page.locator('.slide.is-leaving')).toHaveCount(0);
    await expect.poll(() => page.locator('.launch__art img').evaluate((i: HTMLImageElement) => (i.complete && i.naturalWidth ? i.currentSrc : ''))).toMatch(name);
    const cls = await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-hero-cta]')!.click();
      return document.querySelector('[data-launch]')!.className;
    });
    expect(cls, slide).toContain('is-morph');
    await page.waitForURL('**/play/?fullscreen=1', { waitUntil: 'commit' });
    await expect.poll(() => page.locator('#boot-art img').evaluate((i: HTMLImageElement) => i.currentSrc)).toMatch(name);
  }
});

test('페이지가 막 다 떴을 때(처음 열 때의 pageshow) 「게임 시작」을 눌러도 누른 것이 사라지지 않는다', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('[data-hero-cta]')!.click();
    dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
  });
  await page.waitForURL('**/play/?fullscreen=1', { waitUntil: 'commit', timeout: 5000 });
});

test('움직임을 줄인 화면: 사진을 고르면 그늘도 바로 바뀐다(뒤늦게 한 번 더 밝아지지 않는다)', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto('/');
  const shades = await page.evaluate(async () => {
    const out: string[][] = [];
    for (const id of ['alpine', 'dusk']) {
      document.getElementById(`slide-tab-${id}`)!.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const o = (sel: string, pseudo?: string): string => getComputedStyle(document.querySelector(sel)!, pseudo).opacity;
      out.push([o('.band__shade'), o('.band__shade-dusk'), o('.hero__title', '::before')]);
    }
    return out;
  });
  expect(shades).toEqual([
    ['1', '0', '0'],
    ['0', '1', '1'],
  ]);
  await context.close();
});

test('첫 화면 글은 세 사진 모두에서 또렷하다(글 칸의 가장 밝은 1% 바탕과 5.5:1 이상)', async ({ browser }) => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1366, height: 657 },
    { width: 1024, height: 768 },
  ]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto('/');
    await page.addStyleTag({ content: '.hero__logo, .hero__actions { opacity: 0 !important } .hero__line, .hero__meta { color: transparent !important } .band *, .band *::before { transition: none !important }' });
    for (const slide of ['dusk', 'alpine', 'garage']) {
      await page.locator(`#slide-tab-${slide}`).click();
      await expect.poll(() => page.locator(`#slide-${slide} img`).evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
      for (const [sel, ink] of [
        ['.hero__line', 1],
        ['.hero__meta', 0.47],
      ] as const) {
        const clip = await page.locator(sel).evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const { x, y, width, height } = range.getBoundingClientRect();
          return { x, y, width, height };
        });
        const png = (await page.screenshot({ clip })).toString('base64');
        const bright = await page.evaluate(async (data) => {
          const img = new Image();
          img.src = `data:image/png;base64,${data}`;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          const g = c.getContext('2d')!;
          g.drawImage(img, 0, 0);
          const px = g.getImageData(0, 0, c.width, c.height).data;
          const lin = (v: number): number => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
          const all: number[] = [];
          for (let i = 0; i < px.length; i += 4) all.push(0.2126 * lin(px[i]!) + 0.7152 * lin(px[i + 1]!) + 0.0722 * lin(px[i + 2]!));
          return all.sort((a, b) => b - a)[Math.floor(all.length * 0.01)]!;
        }, png);
        expect((ink + 0.05) / (bright + 0.05), `${viewport.width} ${slide} ${sel}`).toBeGreaterThan(5.5);
      }
    }
    await context.close();
  }
});

test('「게임 시작」 덮개: 히어로 사진·로고가 그 자리에서 펼쳐져 게임 첫 로딩 화면(#boot)과 같은 그림이 된다 — 넘어가는 사이 그림이 튀지 않는다', async ({ page }) => {
  // 게임 페이지를 204(내용 없음)로 답해 넘어가기를 멈추고 덮개를 본다(게임 HTML이 비어 예전처럼 페이지를 옮기려 하지만 204라 그대로다).
  await page.route((url) => url.pathname.startsWith('/play/'), (route) => route.fulfill({ status: 204 }));
  await page.goto('/');
  await expect.poll(() => page.locator('.slide.is-on .slide__img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  // 누른 순간: 덮개 움직임을 처음(0ms)에 세워 잰다. 사진(화면 가득, 게임 맞춤)이 변환으로 히어로 사진 자리에 포개지고, 사진 층은 띠 자리로 잘리며, 로고는 히어로 로고 위에.
  const start = await page.evaluate(() => {
    const cover = (r: DOMRect, el: HTMLImageElement): number[] => {
      const [px, py] = getComputedStyle(el).objectPosition.split(' ').map((v) => parseFloat(v) / 100) as [number, number];
      const f = r.width / el.offsetWidth;
      const s = Math.max(el.offsetWidth / el.naturalWidth, el.offsetHeight / el.naturalHeight);
      const w = el.naturalWidth * s;
      const h = el.naturalHeight * s;
      return [r.x + (el.offsetWidth - w) * px * f, r.y + (el.offsetHeight - h) * py * f, w * f, h * f];
    };
    document.querySelector<HTMLElement>('[data-hero-cta]')!.click();
    for (const a of document.getAnimations()) {
      if (!(a.effect as KeyframeEffect).target?.closest('[data-launch]') || a instanceof CSSAnimation) continue;
      a.pause();
      a.currentTime = 0;
    }
    const hero = document.querySelector<HTMLImageElement>('.slide.is-on .slide__img')!;
    const art = document.querySelector<HTMLImageElement>('.launch__art img')!;
    const band = document.querySelector('.band')!.getBoundingClientRect();
    const r = (sel: string): number[] => {
      const b = document.querySelector(sel)!.getBoundingClientRect();
      return [b.x, b.y, b.width, b.height];
    };
    return {
      on: document.querySelector('[data-launch]')!.className,
      // 로고를 옮기는 동안 히어로 글은 곧바로 숨는다(사진이 서서히 서는 사이 비쳐 두 겹으로 보이지 않게).
      heroText: getComputedStyle(document.querySelector('.hero')!).visibility,
      hero: cover(hero.getBoundingClientRect(), hero),
      art: cover(art.getBoundingClientRect(), art),
      clip: getComputedStyle(document.querySelector('.launch__art')!).clipPath,
      band: [band.top, innerHeight - band.bottom],
      heroLogo: r('.hero__logo img'),
      logo: r('.launch__mark img'),
    };
  });
  expect(start.on).toMatch(/is-on.*is-morph|is-morph.*is-on/);
  expect(start.heroText).toBe('hidden');
  start.art.forEach((v, i) => expect(Math.abs(v - start.hero[i]!), `사진 ${i}`).toBeLessThan(1));
  start.logo.forEach((v, i) => expect(Math.abs(v - start.heroLogo[i]!), `로고 ${i}`).toBeLessThan(1));
  const inset = start.clip.match(/-?[\d.]+/g)!.map(Number);
  expect(Math.abs(inset[0]! - start.band[0]!)).toBeLessThan(1);
  expect(Math.abs(inset[2]! - start.band[1]!)).toBeLessThan(1);
  // 끝: 사진은 화면 가득(게임 로딩 화면과 같은 cover 자리 — 잘림·변환 없이), 로고는 게임 첫 로딩 화면(#boot)·타이틀 로고와 같은 자리,
  // 막대 조각은 벽시계에 맞춰 흐른다(게임 로딩 화면도 같은 식이라 페이지가 바뀌어도 이어진다).
  const end = await page.evaluate(() => {
    for (const a of document.getAnimations()) if ((a.effect as KeyframeEffect).target?.closest('[data-launch]') && !(a instanceof CSSAnimation)) a.finish();
    const bar = document.getAnimations().find((a) => a instanceof CSSAnimation && a.animationName === 'boot-slide')!;
    const delay = (bar.effect as KeyframeEffect).getTiming().delay as number;
    const phase = ((Number(bar.currentTime) - delay) % 1600 + 1600) % 1600;
    const wall = Date.now() % 1600;
    const photo = document.querySelector<HTMLImageElement>('.launch__art img')!;
    const art = photo.getBoundingClientRect();
    const view = document.querySelector<HTMLElement>('[data-launch]')!;
    const [px, py] = getComputedStyle(photo).objectPosition.split(' ').map((v) => parseFloat(v) / 100) as [number, number];
    const s = Math.max(view.clientWidth / 1920, view.clientHeight / 1080);
    const logo = document.querySelector('.launch__mark img')!.getBoundingClientRect();
    const w = innerWidth;
    const h = innerHeight;
    // 게임 쪽 식(타이틀 로고 · #boot): --px = min(1px, 100vw / 960, 100vh / 640) · --u = clamp(0.75 × --px, min(0.0521vw, 0.0926vh), 2px)
    const least = Math.min(1, w / 960, h / 640);
    const u = Math.min(2, Math.max(0.75 * least, Math.min((0.0521 * w) / 100, (0.0926 * h) / 100)));
    return {
      art: [art.x, art.y, art.width, art.height],
      view: [(view.clientWidth - 1920 * s) * px, (view.clientHeight - 1080 * s) * py, 1920 * s, 1080 * s],
      off: Math.min(Math.abs(phase - wall), 1600 - Math.abs(phase - wall)),
      clip: getComputedStyle(document.querySelector('.launch__art')!).clipPath,
      got: [logo.left, h - logo.bottom, logo.width],
      want: [96 * u, 64 * u + Math.max(26 * least, 36 * u) + 65 * u, Math.min(617 * u, 0.3214 * w, 0.5713 * h)],
      bar: getComputedStyle(document.querySelector('.launch__bar')!).opacity,
    };
  });
  end.art.forEach((v, i) => expect(Math.abs(v - end.view[i]!)).toBeLessThan(1));
  expect(end.clip).toMatch(/^inset\(0(px)?\)$/);
  end.got.forEach((v, i) => expect(Math.abs(v - end.want[i]!)).toBeLessThan(1));
  expect(end.bar).toBe('1');
  expect(end.off).toBeLessThan(50);
  // 204로 넘어가기를 멈춰 랜딩에 그대로다(잰 것이 랜딩의 덮개다). 멈춘 넘어가기를 Playwright는 끝나지 않은 것으로 봐 뒤의 locator는 기다리기만 한다 — 주소만 본다.
  expect(new URL(page.url()).pathname).toBe('/');
});

test('「게임 시작」 덮개: 띠가 화면 밖이면(머리띠 버튼) 펼치지 않고 같은 그림으로 서서히 선다', async ({ page }) => {
  await page.route((url) => url.pathname.startsWith('/play/'), (route) => route.fulfill({ status: 204 }));
  await page.goto('/');
  await page.locator('#guide').scrollIntoViewIfNeeded();
  await expect(page.locator('.gnb__start')).toBeVisible();
  // 넘어가기(204)가 시작되면 locator는 그 끝을 기다리기만 한다 — 누르기부터 끝 모습까지 한 번에 잰다.
  const got = await page.evaluate(() => {
    document.querySelector<HTMLElement>('.gnb__start')!.click();
    const cls = document.querySelector('[data-launch]')!.className;
    for (const a of document.getAnimations()) if ((a.effect as KeyframeEffect).target?.closest('[data-launch]') && !(a instanceof CSSAnimation)) a.finish();
    const art = document.querySelector('.launch__art')!;
    return { cls, opacity: getComputedStyle(art).opacity, clip: getComputedStyle(art).clipPath, transform: getComputedStyle(art.querySelector('img')!).transform };
  });
  expect(got.cls).toContain('is-on');
  expect(got.cls).not.toContain('is-morph');
  expect(got).toMatchObject({ opacity: '1', transform: 'none' });
  expect(got.clip).toMatch(/^inset\(0(px)?\)$/);
  expect(new URL(page.url()).pathname).toBe('/');
});

test('소식 탭: 분류마다 최근 줄만 보이고, 줄과 「지난 소식 모두 보기」는 사이트 안 소식 창을 연다', async ({ page }) => {
  await page.goto('/');
  const shown = page.locator('[data-news] .news__row:visible');
  await expect(shown).toHaveCount(Math.min(NEWS.length, NEWS_MAX));
  for (const tag of ['업데이트', '공지'] as const) {
    await page.getByRole('tab', { name: tag }).click();
    await expect(page.getByRole('tab', { name: tag })).toHaveAttribute('aria-selected', 'true');
    // 「전체」 다섯 줄에서 거르지 않고 그 분류의 최근 줄로 채운다
    expect(await shown.locator('.news__tag').allTextContents()).toEqual(NEWS.filter((n) => n.tag === tag).slice(0, NEWS_MAX).map(() => tag));
  }
  // 소식 줄은 사이트 안 소식 창을 연다. Esc로 닫으면 누른 줄로 초점이 돌아온다.
  const first = shown.first().locator('a');
  await expect(first).toHaveAttribute('href', '#info-log');
  await first.click();
  const log = page.getByRole('dialog', { name: '소식' });
  await expect(log).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(log).toBeHidden();
  await expect(first).toBeFocused();
  await page.getByRole('link', { name: '지난 소식 모두 보기' }).click();
  await expect(log).toBeVisible();
  await expect(log.locator('.log li:not(.log__year)')).toHaveCount(NEWS.length);
});

test('안내 창을 열어도 뒤 페이지는 움직이지 않는다', async ({ page }) => {
  await page.goto('/');
  // 부드러운 스크롤이 켜진 뒤에(이것이 창을 여는 링크까지 「페이지 안 이동」으로 받으면 창 쪽으로 페이지를 옮긴다)
  await expect(page.locator('html.lenis')).toHaveCount(1);
  for (const name of ['지난 소식 모두 보기', '버그 제보', '에셋 출처·라이선스', '개인정보 처리방침']) {
    // 「버그 제보」는 머리띠에도 있다 — 페이지 아래쪽에서 여는 바닥 링크로 본다
    const link = page.getByRole('link', { name }).last();
    await link.scrollIntoViewIfNeeded();
    // 누른 뒤 반 초 동안 프레임마다 재서 가장 크게 벗어난 만큼
    const moved = await link.evaluate(async (a: HTMLElement) => {
      const frame = (): Promise<number> => new Promise((done) => requestAnimationFrame(done));
      for (let same = 0, last = -1; same < 20; same = scrollY === last ? same + 1 : 0, last = scrollY) await frame();
      const at = scrollY, end = performance.now() + 500;
      let most = 0;
      a.click();
      while (performance.now() < end) {
        await frame();
        most = Math.max(most, Math.abs(scrollY - at));
      }
      return most;
    });
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    expect(moved, name).toBe(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  }
});

test('안내 창의 글이 길면 휠로 창 안이 내려가고 제목과 닫기 단추는 남는다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto('/');
  // 부드러운 스크롤이 켜진 뒤에(이것이 휠을 가져가면 창 안이 내려가지 않는다)
  await expect(page.locator('html.lenis')).toHaveCount(1);
  await page.getByRole('link', { name: '지난 소식 모두 보기' }).click();
  const log = page.getByRole('dialog', { name: '소식' });
  await expect(log).toBeVisible();
  const at = await page.evaluate(() => scrollY);
  await page.mouse.move(640, 300);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => log.evaluate((d) => d.scrollTop)).toBeGreaterThan(50);
  expect(await page.evaluate(() => scrollY)).toBe(at);
  await expect(log.getByRole('heading', { name: '소식' })).toBeInViewport({ ratio: 1 });
  await log.getByRole('button', { name: '닫기' }).click();
  await expect(log).toBeHidden();
});

test('바닥 안내: 에셋 출처 창과 버그 제보 폼(접수 주소로 보내고, 실패하면 다시 누르라고 한다)', async ({ page }) => {
  // 보내는 곳은 빌드 설정(.env.production의 VITE_BUG_FORM_ENDPOINT — Formspree 폼 주소). 시험은 진짜 접수처로 보내지 않고 답을 흉내 낸다.
  let answer = 200;
  const sent: string[] = [];
  await page.route('https://formspree.io/**', async (route) => {
    sent.push(route.request().postData() ?? '');
    await route.fulfill({ status: answer, contentType: 'application/json', body: answer === 200 ? '{"ok":true}' : '{"errors":[]}' });
  });
  await page.goto('/');
  await page.getByRole('link', { name: '에셋 출처·라이선스' }).click();
  const credits = page.getByRole('dialog', { name: '에셋 출처·라이선스' });
  await expect(credits).toBeVisible();
  await expect(credits.locator('.credits li').first()).toBeVisible();
  await credits.getByRole('button', { name: '닫기' }).click();
  await page.getByRole('contentinfo').getByRole('link', { name: '버그 제보' }).click();
  const bug = page.locator('#info-bug');
  await expect(page.getByRole('dialog', { name: '버그 제보' })).toBeVisible();
  // 접수가 열렸다: 준비 안내는 없고 보내기가 켜져 있다. 열자마자 글을 쓸 수 있다.
  await expect(bug.getByText('제보 접수를 준비하고 있습니다.')).toBeHidden();
  const send = bug.getByRole('button', { name: '보내기' });
  await expect(send).toBeEnabled();
  const message = bug.getByLabel('어떤 문제를 겪으셨나요?');
  await expect(message).toBeFocused();
  await expect(bug.getByText(/브라우저 정보\(Chrome \d+ · .+\)가 자동으로 첨부됩니다/)).toBeVisible();
  // 짧은 제보도 보낸다. 접수처가 거절하면 쓴 글과 초점은 그대로 두고 다시 시도하라고 한다.
  await message.fill('로그인이 안 됨');
  const top = (await bug.boundingBox())!.y;
  answer = 500;
  await send.press('Enter');
  await expect(bug.getByRole('alert')).toHaveText('보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  expect(Math.abs((await bug.boundingBox())!.y - top)).toBeLessThan(2);
  await expect(message).toHaveValue('로그인이 안 됨');
  await expect(send).toBeFocused();
  // 그 자리에서 다시 누르면 접수되고, 폼 자리가 접수 안내로 바뀐다(창 위쪽은 제자리).
  answer = 200;
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: '제보가 접수되었습니다' })).toBeVisible();
  await expect(bug.getByRole('heading')).toBeFocused();
  await expect(bug.getByText('알려 주셔서 감사합니다.')).toBeVisible();
  await expect(bug.getByRole('button', { name: '보내기' })).toHaveCount(0);
  expect(Math.abs((await bug.boundingBox())!.y - top)).toBeLessThan(2);
  // 접수 안내가 떠 있는 채로 창을 줄이거나 확대해도 화면 안에 있다
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 853, height: 467 });
  await expect(bug.getByRole('button', { name: '닫기' }).last()).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(size);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toContain('로그인이 안 됨');
  // 닫았다 다시 열면 빈 폼
  await bug.getByRole('button', { name: '닫기' }).last().click();
  await expect(bug).toBeHidden();
  await page.getByRole('banner').getByRole('link', { name: '버그 제보' }).click();
  await expect(message).toHaveValue('');
});

test('버그 제보 창을 여는 주소(/#info-bug): 바로 글을 쓸 수 있고, 낮은 화면에서도 「보내기」가 잘리지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  await page.goto('/#info-bug');
  const bug = page.getByRole('dialog', { name: '버그 제보' });
  await expect(bug).toBeVisible();
  await page.waitForLoadState('load');
  await expect(bug.getByLabel('어떤 문제를 겪으셨나요?')).toBeFocused();
  await page.route('https://formspree.io/**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
  const room = async (): Promise<number> => {
    const [d, b] = [(await bug.boundingBox())!, (await bug.locator('[data-bug-send]').boundingBox())!];
    return d.y + d.height - (b.y + b.height);
  };
  expect(await room()).toBeGreaterThan(20);
  await page.keyboard.type('로그인이 안 됨');
  await bug.getByRole('button', { name: '보내기' }).click();
  await expect(bug.getByRole('alert')).not.toBeEmpty();
  expect(await room()).toBeGreaterThan(20);
});

test('버그 제보는 머리띠 메뉴의 끝에도 있다: 어디까지 내려도 누를 수 있고, 좁은 창·긴 닉네임에서도 머리띠가 찌그러지지 않는다', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('apex-overdrive:account', JSON.stringify({ nickname: '열두글자닉네임입니다요호', id: 7 })));
  await page.route('**/api/records', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ nickname: '열두글자닉네임입니다요호', id: 7, race: [], challenge: [] }) }));
  await page.goto('/');
  // 다른 게임 사이트의 「고객지원」처럼 메뉴의 끝(로그인 옆이 아니라 — 사용자 결정 2026-12-25)
  await expect(page.getByRole('navigation', { name: '주 메뉴' }).getByRole('link')).toHaveText(['소식', '내 기록', '서킷', '조작법', '버그 제보']);
  const link = page.getByRole('banner').getByRole('link', { name: '버그 제보' });
  await expect(page.locator('html[data-auth="in"]')).toHaveCount(1);
  for (const width of [1440, 1024, 768]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => scrollTo(0, 2000));
    await expect(link).toBeInViewport({ ratio: 1 });
    // 머리띠는 넘치기 전에 안의 것이 먼저 찌그러진다(flex) → 시작 블록의 폭 · 메뉴가 한 줄인지 · 계정 단추와 겹치지 않는지로 본다
    const at = await page.locator('.gnb__in').evaluate((g) => {
      const box = (s: string): DOMRect => g.querySelector(s)!.getBoundingClientRect();
      return { start: box('.gnb__start').width, line: Math.max(...[...g.querySelectorAll('.gnb__nav a')].map((a) => a.getBoundingClientRect().height)), gap: box('.gnb__acct').left - box('.gnb__nav').right };
    });
    expect(at.start, String(width)).toBeCloseTo(200, 0);
    expect(at.line, String(width)).toBeLessThan(50);
    expect(at.gap, String(width)).toBeGreaterThan(0);
  }
  await link.click();
  await expect(page.getByRole('dialog', { name: '버그 제보' })).toBeVisible();
});

test('바닥글: 위에 선, 로고 옆에 로고와 같은 폭의 이름, 링크는 이름과 같은 줄의 오른쪽 끝 — 휴대폰 폭에서는 그 아래 줄', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.foot__by')).toHaveText('A game by Baek Kyun Shin');
  await page.evaluate(() => document.fonts.ready);
  for (const [width, beside] of [[1920, true], [1440, true], [1024, true], [768, true], [390, false], [320, false]] as const) {
    await page.setViewportSize({ width, height: 900 });
    const at = await page.locator('.foot__in').evaluate((foot) => {
      const box = (s: string): DOMRect => foot.querySelector(s)!.getBoundingClientRect();
      // 링크 글자가 서는 밑줄: 글자와 높이 없는 칸을 한 줄에 잠깐 같이 놓고 잰다(링크는 세로 가운데 맞춤이라 따로 놓으면 가운데로 간다).
      const link = foot.querySelector('.foot__links a')!;
      const says = link.textContent!;
      const line = document.createElement('span');
      const mark = document.createElement('span');
      mark.style.display = 'inline-block';
      line.append(says, mark);
      link.replaceChildren(line);
      const baseline = mark.getBoundingClientRect().bottom;
      link.replaceChildren(says);
      const style = getComputedStyle(foot);
      const own = foot.getBoundingClientRect();
      const links = foot.querySelectorAll('.foot__links a');
      return {
        line: getComputedStyle(foot.parentElement!).borderTop,
        logo: box('.foot__logo'),
        name: box('.foot__by svg'),
        first: links[0]!.getBoundingClientRect(),
        last: links[links.length - 1]!.getBoundingClientRect(),
        baseline,
        left: own.left + parseFloat(style.paddingLeft),
        right: own.right - parseFloat(style.paddingRight),
        over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    const says = String(width);
    expect(at.line, says).toBe('1px solid rgb(38, 43, 51)');
    expect(at.over, says).toBeLessThanOrEqual(0);
    expect(at.name.width, says).toBeCloseTo(at.logo.width, 0);
    expect(at.name.left - at.logo.right, says).toBeGreaterThan(16);
    // 그림의 위 끝 = 로고의 위 끝: 그림 안에서 두 줄이 로고의 두 줄(ALL · OUT) 밑줄에 선다.
    expect(at.name.top, says).toBeCloseTo(at.logo.top, 0);
    expect(at.name.right, says).toBeLessThanOrEqual(at.right + 0.5);
    if (beside) {
      expect(at.name.width, says).toBeCloseTo(140, 0);
      expect(at.last.right, says).toBeCloseTo(at.right, 0);
      expect(at.first.left - at.name.right, says).toBeGreaterThan(24);
      // 그림의 아래 끝이 이름의 밑줄이다. 한글은 밑줄보다 조금 아래까지 내려와 그만큼 올려 맞췄다.
      expect(Math.abs(at.baseline - at.name.bottom), says).toBeLessThan(2.5);
    } else {
      expect(at.first.top, says).toBeGreaterThan(at.name.bottom);
      expect(at.first.left, says).toBeCloseTo(at.left, 0);
    }
  }
});

test('바닥글의 이름은 그림이지만 밝은 고대비 화면에서도 보이고, 글자를 키워도 링크와 붙지 않는다', async ({ browser }) => {
  const page = await browser.newPage({ forcedColors: 'active', colorScheme: 'light', viewport: { width: 768, height: 900 } });
  await page.goto('/');
  const [paper, small, name] = await page.evaluate(() => {
    const paths = document.querySelectorAll('.foot__by path');
    return [getComputedStyle(document.body).backgroundColor, ...[...paths].map((p) => getComputedStyle(p).fill)];
  });
  expect(paper).toBe('rgb(255, 255, 255)');
  expect([small, name]).toEqual(['rgb(0, 0, 0)', 'rgb(0, 0, 0)']);
  // 브라우저에서 글자만 두 배로 키운 사람
  await page.addStyleTag({ content: '.foot__links { font-size: 28px !important; }' });
  const gap = await page.locator('.foot__in').evaluate((foot) => foot.querySelector('.foot__links a')!.getBoundingClientRect().left - foot.querySelector('.foot__by svg')!.getBoundingClientRect().right);
  expect(gap).toBeGreaterThanOrEqual(24);
  await page.close();
});

test('첫 화면: 사진 셋이 차례로 바뀌고(막대로 고르고 멈춘다), 기록 띠 두 칸 — 로그인 전에는 최고 랩 칸을 감춘다', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.band__media img')).toHaveCount(3);
  const tabs = page.getByRole('tablist', { name: '사진 고르기' }).getByRole('tab');
  await expect(tabs).toHaveCount(3);
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  // 사진 순서·내용은 시안마다 바뀌므로 「누른 막대가 가리키는 사진 한 장만 켜지고, 늦게 받는 사진도 받아 둔다」만 본다.
  const last = tabs.nth(2);
  await last.click();
  await expect(last).toHaveAttribute('aria-selected', 'true');
  const picked = page.locator(`#${await last.getAttribute('aria-controls')}`);
  await expect(picked).toHaveClass(/is-on/);
  await expect(page.locator('[data-slide].is-on')).toHaveCount(1);
  await expect(picked.locator('img')).toHaveAttribute('src', /\.webp\?v=[\w-]+$/);
  const pause = page.locator('[data-slide-pause]');
  await pause.click();
  await expect(pause).toHaveAttribute('aria-label', '자동 넘김 다시 시작');
  await expect(page.locator('.strip .strip__cell')).toHaveCount(2);
  // 로그인 전에는 최고 랩 칸을 감춘다: 내 기록 카드의 「로그인하면 내 기록이 여기에 나와요」와 겹치는 말이다(로그인한 사람의 칸은 아래 시험).
  await expect(page.locator('.strip__cell--best')).toBeHidden();
  await expect(page.locator('[data-best-time]')).toHaveText('아직 기록이 없어요');
});

/** 첫 화면 사진 위에 그늘(.band__shade)이 얹혀 있는가: 사진의 (x, y) 비율 자리에서 위에서부터 겹친 차례로 본다. */
const shadeOnPhoto = (page: Page, x: number, y: number): Promise<boolean> =>
  page.evaluate(
    ([fx, fy]) => {
      const r = document.querySelector('.band__shade')!.getBoundingClientRect();
      const stack = document.elementsFromPoint(r.left + r.width * fx!, r.top + r.height * fy!);
      const at = (s: string): number => stack.findIndex((e) => e.matches(s));
      return at('.band__shade') >= 0 && at('.band__shade') < at('.slide.is-on .slide__img');
    },
    [x, y],
  );

test('첫 화면 사진의 그늘은 움직임을 줄인 화면과 휴대폰에서도 사진 위에 있다(글이 밝은 사진에 묻히지 않게)', async ({ browser }) => {
  for (const opt of [
    { viewport: { width: 1440, height: 900 } },
    { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const },
    { viewport: { width: 390, height: 844 } },
  ]) {
    const ctx = await browser.newContext(opt);
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.locator('.slide.is-on')).toHaveCount(1);
    // 글과 막대가 없는 자리(위쪽 왼편).
    await expect.poll(() => shadeOnPhoto(page, 0.3, 0.25), { message: JSON.stringify(opt) }).toBe(true);
    await ctx.close();
  }
});

test('서킷 사진: 네오 시티만 높고, 나머지는 높이가 같다(사용자 결정 2026-12-25)', async ({ page }) => {
  for (const [width, height] of [[390, 844], [820, 1180], [1440, 900], [1920, 1080], [2560, 1440], [3440, 1440]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    const heights = await page.locator('.circuit__media').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    const [coast, alpine, canyon, city] = heights;
    expect(heights).toHaveLength(4);
    expect(coast, `${width}px`).toBeCloseTo(alpine!, 1);
    expect(canyon, `${width}px`).toBeCloseTo(alpine!, 1);
    expect(city, `${width}px`).toBeGreaterThan(alpine! + 30);
    // 2560px보다 넓으면 높이도 폭을 따라 자란다(안 그러면 띠가 점점 납작해져 바위탑 꼭대기와 차 지붕이 잘린다)
    if (width > 2560) expect(coast! / width, `${width}px`).toBeCloseTo(480 / 2560, 2);
  }
});

test('움직임을 줄인 넓은 화면에서도 본문이 화면 폭 안에 있다(게임 화면 띠만 가로로 스크롤)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto('/');
  const r = await page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const band = document.querySelector('.marquee')!;
    return { vw: document.documentElement.clientWidth, page: box('.page').right, records: box('#records').right, gallery: box('.gallery').right, scrolls: band.scrollWidth > band.clientWidth };
  });
  expect(r.records).toBeLessThanOrEqual(r.vw);
  expect(r.gallery).toBeLessThanOrEqual(r.page);
  expect(r.scrolls).toBe(true);
  await ctx.close();
});

test('예전처럼 `/?게임 옵션`으로 들어오면 같은 옵션 그대로 게임으로 옮긴다(광고·추적 파라미터만이면 랜딩에 남는다)', async ({ page }) => {
  await page.goto('/?quality=low&perfcheck=0');
  await page.waitForURL('**/play/?quality=low&perfcheck=0');
  // 친구 방 초대 링크도 PC에서는 게임이 받는다(휴대폰은 아래 안내)
  await page.goto('/?room=482913&quality=low&perfcheck=0');
  await page.waitForURL('**/play/?room=482913&quality=low&perfcheck=0');
  await page.goto('/?utm_source=google&gclid=abc');
  await expect(page).toHaveURL(/\/\?utm_source=google&gclid=abc$/);
  await expect(page.locator('[data-hero-cta]')).toBeVisible();
});

const IPHONE = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
};

test('친구 방 초대 링크를 휴대폰에서 열면 게임으로 넘기지 않고 안내 한 장: 방장 이름 · 초대 코드 · 링크 복사 @smoke', async ({ browser }) => {
  const ctx = await browser.newContext(IPHONE);
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  const api = apiCalls(page);
  const asked: string[] = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  // 방은 누가 들어와 있어야 살아 있다 → 답은 지어 준다(진짜 서버의 답은 아래 닫힌 방 시험)
  await page.route('**/api/room?*', (r) => r.fulfill({ json: { room: { host: 'Kyun' } } }));
  await page.addInitScript(() => {
    const w = window as unknown as { landing: boolean; copied: string[]; scrolls: number };
    w.landing = false;
    w.copied = [];
    w.scrolls = 0;
    const listen = document.addEventListener;
    document.addEventListener = function (this: Document, ...a: Parameters<typeof listen>) {
      if (a[0] === 'scroll') w.scrolls++;
      listen.apply(this, a);
    } as typeof listen;
    // 프레임마다 랜딩이 보였는지 적는다
    const look = (): void => {
      if (document.querySelector<HTMLElement>('.gnb, .cover')?.offsetHeight) w.landing = true;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => void w.copied.push(t) } });
  });
  await page.goto('/?room=482913');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kyun 님이 레이스에 초대했습니다');
  await expect(page.locator('.invite__code')).toHaveText('482 913');
  await expect(page.locator('.invite__body:visible')).toHaveCSS('opacity', '1');
  // 한 화면에 다 들어오고(스크롤 없음) 옆으로 넘치지 않는다
  expect(await page.evaluate(() => [document.documentElement.scrollHeight <= innerHeight, document.documentElement.scrollWidth <= innerWidth])).toEqual([true, true]);
  const copy = page.getByRole('button', { name: '초대 링크 복사' });
  await copy.tap();
  await expect(page.getByRole('button', { name: '복사했습니다' })).toBeVisible();
  await expect(copy).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([`${ORIGIN}/?room=482913`]);
  // 게임도 랜딩도 띄우지 않았다
  expect(page.url()).toBe(`${ORIGIN}/?room=482913`);
  expect(asked.filter((p) => p.startsWith('/play'))).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { landing: boolean }).landing)).toBe(false);
  // 랜딩의 움직임(스크롤을 듣는다 — site/motion.ts)도 켜지 않았다
  expect(await page.evaluate(() => (window as unknown as { scrolls: number }).scrolls)).toBe(0);
  expect(api).toEqual(['/api/room?code=482913']);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('휴대폰에서 연 초대 링크의 방이 닫혔거나 코드가 틀렸으면 새 링크를 받으라고 한다. 복사가 막혔으면 링크를 그대로 보인다', async ({ browser }) => {
  const ctx = await browser.newContext(IPHONE);
  const page = await ctx.newPage();
  const api = apiCalls(page);
  for (const room of ['482913', '4829']) {
    await page.goto(`/?room=${room}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('방을 찾을 수 없습니다');
    await expect(page.locator('.invite__code')).toBeHidden();
    await expect(page.getByRole('button')).toHaveCount(0);
  }
  expect(api).toEqual(['/api/room?code=482913']);
  // 방 서버가 답하지 못해도 코드는 보인다
  await page.route('**/api/room?*', (r) => r.fulfill({ status: 503, json: { error: 'room' } }));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    document.execCommand = () => false;
  });
  await page.goto('/?room=482913');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('친구가 레이스에 초대했습니다');
  await page.getByRole('button', { name: '초대 링크 복사' }).tap();
  await expect(page.getByRole('status')).toContainText(/복사하지 못했습니다\.\s*링크를 길게 눌러 복사해 주세요\./);
  await expect(page.locator('.invite__link')).toHaveText(`${ORIGIN}/?room=482913`);
  await expect(page.getByRole('button')).toHaveCount(0);
  await ctx.close();
});

// @smoke를 붙이지 않는다: WebKit은 이 컴퓨터의 진짜 클립보드를 덮어쓴다(크로미움 헤드리스는 제 것을 따로 둔다).
test('클립보드가 막힌 앱 안 브라우저에서도 초대 링크가 정말로 복사된다(옛 방식)', async ({ browser }) => {
  const ctx = await browser.newContext(IPHONE);
  await ctx.grantPermissions(['clipboard-read'], { origin: ORIGIN });
  const page = await ctx.newPage();
  await page.route('**/api/room?*', (r) => r.fulfill({ json: { room: { host: 'Kyun' } } }));
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('', 'NotAllowedError'));
  });
  await page.goto('/?room=482913');
  await page.getByRole('button', { name: '초대 링크 복사' }).tap();
  await expect(page.getByRole('button', { name: '복사했습니다' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${ORIGIN}/?room=482913`);
  await ctx.close();
});

test('느린 회선의 초대 안내: 문서를 다 받기 전에는 랜딩이 비치지 않고, 숫자 글꼴이 오지 않아도 코드가 화면 안에 든다 @smoke', async ({ browser }) => {
  const ctx = await browser.newContext(IPHONE);
  const page = await ctx.newPage();
  await page.route('**/api/room?*', (r) => r.fulfill({ json: { room: { host: 'Kyun' } } }));
  await page.route(/barlow-semi-condensed.*\.woff/, (r) => r.abort());
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/?room=482913');
    await expect(page.locator('.invite__who')).toHaveText('Kyun 님이');
    const right = await page.evaluate(() => {
      const text = document.createRange();
      text.selectNodeContents(document.querySelector('.invite__code')!);
      return text.getBoundingClientRect().right;
    });
    expect(right, `${width}px`).toBeLessThanOrEqual(width - 20);
  }
  // 랜딩 몸통까지만 온 문서
  await page.route(/\/\?room=/, async (r) => {
    const response = await r.fetch();
    const html = await response.text();
    await r.fulfill({ response, body: html.slice(0, html.indexOf('<template data-invite-page>')) });
  });
  await page.goto('/?room=482913');
  await expect(page.locator('#main')).toBeAttached();
  await expect(page.locator('body > :visible')).toHaveCount(0);
  await ctx.close();
});

test('게임 주소(PC 주소창의 /play/…)를 휴대폰에서 열면 게임을 그리지 않고 랜딩으로 간다: 초대면 초대 안내, 아니면 PC에서 열 주소. 두 장이 서로 넘기지 않는다 @smoke', async ({ browser }) => {
  const ctx = await browser.newContext(IPHONE);
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  const api = apiCalls(page);
  await page.route('**/api/room?*', (r) => r.fulfill({ json: { room: { host: 'Kyun' } } }));
  await page.addInitScript(() => {
    // 프레임마다 게임 로딩 화면이 보였는지 적는다(페이지가 바뀌어도 남게 저장소에)
    const look = (): void => {
      const boot = document.querySelector('#boot');
      if (boot && getComputedStyle(boot).visibility === 'visible') sessionStorage.setItem('boot', '1');
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto('/play/?fullscreen=1&room=482913');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kyun 님이 레이스에 초대했습니다');
  expect(page.url()).toBe(`${ORIGIN}/?fullscreen=1&room=482913`);
  expect(await page.evaluate(() => sessionStorage.getItem('boot'))).toBeNull();
  expect(api).toEqual(['/api/room?code=482913']);
  expect(errors).toEqual([]);
  // 달릴 수 없는 기기라 게임이 아니라 첫 화면이다. 예전 꼴(/?track=…)로 와도 게임으로 넘기지 않는다
  const asked: string[] = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  for (const [from, to] of [
    ['/play/?fullscreen=1', '/?fullscreen=1'],
    ['/play/', '/'],
    ['/play/?track=canyon', '/?track=canyon'],
    ['/?track=canyon', '/?track=canyon'],
  ] as const) {
    asked.length = 0;
    await page.goto(from);
    await expect(page.locator('.hero__note'), from).toBeVisible();
    await page.waitForLoadState('load');
    expect(page.url(), from).toBe(`${ORIGIN}${to}`);
    // 게임 HTML은 많아야 한 번(넘기는 그 문서). 거기 걸린 스크립트는 읽다가 끊기고, 27MB인 차·서킷 자료는 받지 않는다(게임이 돌지 않는다)
    expect(asked.filter((p) => p === '/play/').length, from).toBe(from.startsWith('/play/') ? 1 : 0);
    expect(asked.filter((p) => p.startsWith('/assets/') && !/^\/assets\/([^/]+\.(js|css|woff2?)|brand\/.+)$/.test(p)), from).toEqual([]);
  }
  expect(await page.evaluate(() => sessionStorage.getItem('boot'))).toBeNull();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('초대 안내는 작은 폰 · 가로로 든 폰에서도 스크롤 없이 한 화면이고, 320px 폭에서도 제목이 한 줄이다', async ({ browser }) => {
  const ctx = await browser.newContext(IPHONE);
  const page = await ctx.newPage();
  await page.route('**/api/room?*', (r) => r.fulfill({ json: { room: { host: 'Kyun' } } }));
  for (const [width, height] of [[320, 568], [844, 390], [667, 331]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/?room=482913');
    await expect(page.locator('.invite__who')).toHaveText('Kyun 님이');
    const r = await page.evaluate(() => ({
      over: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight],
      lines: document.querySelector<HTMLElement>('.invite__lead')!.offsetHeight / parseFloat(getComputedStyle(document.querySelector('.invite__lead')!).lineHeight),
    }));
    expect(r.over, `${width}×${height}`).toEqual([0, 0]);
    expect(Math.round(r.lines), `${width}×${height}`).toBe(1);
  }
  await ctx.close();
});

test('초대 링크의 미리보기는 랜딩과 같다(메신저는 스크립트를 돌리지 않고 이 HTML만 읽는다)', async ({ request }) => {
  const [invite, landing] = await Promise.all(['/?room=482913', '/'].map(async (path) => (await request.get(path)).text()));
  expect(invite).toBe(landing);
  expect(invite).toContain('<meta property="og:title"');
});

test('휴대폰(터치만): 정보 페이지 — 시작 버튼 없이 PC에서 열 주소 한 줄과 「링크 복사」', async ({ browser }) => {
  const ctx = await browser.newContext(IPHONE);
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    const w = window as unknown as { copied: string[] };
    w.copied = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => void w.copied.push(t) } });
  });
  // 게임을 할 수 없는 기기는 로그인 기억이 있어도 「내 기록」을 묻지 않는다(내 기록·로그인을 보이지 않는다).
  await rememberAccount(page, { nickname: '폰', id: 1 });
  const api = apiCalls(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-platform', 'touch');
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  await expect(page.locator('[data-hero-cta]')).toBeHidden();
  await expect(page.locator('.hero__note')).toBeVisible();
  await expect(page.locator('.hero__note')).toHaveText('PC 전용이에요. PC에서 alloutgt.com을 열어 보세요.');
  // 휴대폰에서 받은 링크를 PC로 옮기는 길(검색에는 아직 나오지 않아 검색하라던 안내가 막다른 길이었다 — 2026-12-29). 눌러도 아래가 밀리지 않는다.
  const top = async (): Promise<number> => (await page.locator('.strip').boundingBox())!.y;
  const before = await top();
  await page.getByRole('button', { name: '링크 복사' }).tap();
  await expect(page.getByRole('button', { name: '복사했습니다' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([ORIGIN]);
  expect(await top()).toBe(before);
  await expect(page.getByRole('button', { name: '링크 복사' })).toBeVisible();
  // 내 기록·머리띠 시작 버튼은 PC에서만.
  await expect(page.locator('#records')).toBeHidden();
  await expect(page.locator('.gnb__start')).toBeHidden();
  await expect(page.locator('a[data-play]:visible')).toHaveCount(0);
  // 머리띠 로그인도 없다(게임을 할 수 없는 기기 — 3.2 검토).
  await expect(page.locator('.gnb__login')).toBeHidden();
  expect(api).toEqual([]);
  await ctx.close();
});

test('브라우저 저장의 옛 기록은 읽지 않는다(기록은 계정에). 지난번 차는 PC 설정이라 저장 버전과 상관없이 시작 버튼이 미리 받는다', async ({ page }) => {
  await page.addInitScript(() => {
    const old = { version: 3, last: { carId: 'mclaren-720s' }, records: { coast: { bestLapMs: 63061 } }, stats: { races: 3, wins: 1 } };
    localStorage.setItem('apex-overdrive:save', JSON.stringify(old));
    localStorage.setItem('apex-overdrive:ghosts', JSON.stringify({ version: 2, slots: { 'city:wet': { best: { lapMs: 92_480 } } } }));
  });
  const api = apiCalls(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  await expect(page.locator('.records__guest')).toBeVisible();
  await expect(page.locator('#records')).not.toContainText('1:03.061');
  await expect(page.locator('.strip__cell--best')).toBeHidden();
  const cta = page.locator('[data-hero-cta]');
  // 메뉴로 가는 링크라 차를 붙이지 않는다(차를 붙이면 메뉴를 건너뛴다) — 게임 메뉴가 저장된 지난번 차를 세운다.
  await expect(cta).toHaveAttribute('href', '/play/?fullscreen=1');
  // 시작 버튼에 손이 머물면(200ms) 첫 화면에 설 지난번 차 모델을 미리 받는다.
  await cta.hover();
  await expect(page.locator('link[rel="prefetch"][href^="/assets/cars/mclaren-720s.glb.z?v="]')).toHaveCount(1);
  expect(api).toEqual([]);
});

/** 요소의 가로 자리(왼쪽·오른쪽 끝, px). */
const xs = (page: Page, sel: string) =>
  page.locator(sel).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10 };
  });

// @smoke: 이 자리는 :has·cqw(컨테이너 단위)에 기대어 사파리가 가장 불안하다 — WebKit도 돈다.
test('머리띠 「로그인」은 본문 오른쪽 선(기록 띠의 오른쪽 끝)에 선다 — 머리띠 「게임 시작」이 나타나면 겹치지 않게 비켜나고, 메뉴 글자는 움직이지 않는다 @smoke', async ({ browser }) => {
  for (const width of [800, 1024, 1280, 1500, 1920]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    await page.goto('/');
    const line = (await xs(page, '.strip')).right;
    await expect.poll(async () => Math.abs((await xs(page, '.gnb__login')).right - line), { message: `${width}px 맨 위` }).toBeLessThan(1);
    const nav = await xs(page, '.gnb__nav');
    await page.locator('#guide').scrollIntoViewIfNeeded();
    await expect(page.locator('.gnb__start')).toBeVisible();
    const start = await xs(page, '.gnb__start');
    await expect.poll(async () => (await xs(page, '.gnb__login')).right <= start.left, { message: `${width}px 스크롤 뒤` }).toBe(true);
    // 넓은 창(본문 오른쪽 선이 시작 블록보다 왼쪽)에서는 비켜날 까닭이 없어 그 자리 그대로다.
    if (width === 1920) expect(Math.abs((await xs(page, '.gnb__login')).right - line)).toBeLessThan(1);
    expect(await xs(page, '.gnb__nav')).toEqual(nav);
    await ctx.close();
  }
});

test('#guide로 열면(스크롤 자리를 되살려 열 때도) 머리띠 「로그인」은 첫 판정 자리에 바로 선다 — 맨 위 자리에서 미끄러져 오지 않는다', async ({ page }) => {
  // 머리띠 계정 칸에 걸린 움직임(CSS 전환)을 매 프레임 센다.
  await page.addInitScript(() => {
    const w = window as unknown as { acctMoves: number };
    w.acctMoves = 0;
    const tick = (): void => {
      w.acctMoves = Math.max(w.acctMoves, document.querySelector('.gnb__acct')?.getAnimations().length ?? 0);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const moves = () => page.evaluate(() => (window as unknown as { acctMoves: number }).acctMoves);
  await page.goto('/#guide');
  await expect(page.locator('.gnb__start')).toBeVisible();
  await expect(page.locator('.gnb[data-ready]')).toHaveCount(1);
  await page.waitForTimeout(400);
  expect(await moves()).toBe(0);
  // 첫 판정 뒤에는 움직인다(맨 위로 돌아가 시작 블록이 숨으면 오른쪽 선으로 미끄러진다).
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(moves).toBeGreaterThan(0);
});

// @smoke: 창(<dialog>)의 Esc · 초점 돌려주기는 사파리가 크롬과 다르게 굴던 곳 — WebKit도 돈다.
test('로그인 버튼: 로그인 전에는 머리띠와 내 기록 카드에 보이고, 누르면 게임으로 가지 않고 이 페이지의 로그인 창이 열린다(Esc · 바깥 · 닫기 — 연 단추로 초점) @smoke', async ({ page }) => {
  const api = apiCalls(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  const login = page.locator('.gnb__login');
  await expect(login).toBeVisible();
  // 스크립트가 없으면 링크 그대로 게임의 계정 화면으로 간다.
  await expect(login).toHaveAttribute('href', '/play/?screen=account');
  await expect(page.locator('.records__login')).toHaveAttribute('href', '/play/?screen=account');
  // 머리띠 시작 블록은 그대로 오른쪽 끝(히어로를 지나기 전에는 숨어 있어도 자리는 잡혀 있다).
  const gap = await page.evaluate(() => {
    const right = (s: string) => document.querySelector(s)!.getBoundingClientRect().right;
    return right('.gnb__in') - right('[data-gnb-start]');
  });
  expect(Math.abs(gap)).toBeLessThan(1);

  const dialog = page.getByRole('dialog', { name: 'ALL OUT GT 계정' });
  await login.click();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  // 늘 로그인 탭(다른 PC에서 만든 계정으로 들어오는 사람이 누른다). 이 기기가 처음이면 닉네임 칸에 포커스.
  await expect(dialog.getByRole('tab', { name: '로그인' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByLabel('닉네임')).toBeFocused();
  await expect(dialog.getByLabel('비밀번호 확인')).toBeHidden();
  await expect(dialog.getByRole('button', { name: '로그인', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(login).toBeFocused();

  // 내 기록 카드의 「로그인」도 같은 창. 바깥(배경)을 누르면 닫힌다.
  const card = page.locator('.records__login');
  await card.click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(8, 450);
  await expect(dialog).toBeHidden();
  await expect(card).toBeFocused();
  await card.click();
  await dialog.getByRole('button', { name: '닫기' }).click();
  await expect(dialog).toBeHidden();
  // 열고 닫기만으로는 서버에 묻지 않는다(닉네임 확인은 계정 만들기에서 칠 때만).
  expect(api).toEqual([]);
});

test('로그인 창: 계정 만들기 → 머리띠에 닉네임 → 로그아웃 → 다시 로그인(마지막 닉네임 미리 채움 · 틀린 비밀번호 한 번) → 「게임 시작」을 누르면 게임도 로그인한 채로 열린다', async ({ page }) => {
  test.slow();
  const errors = watchErrors(page);
  const nickname = await freshNickname(page);
  await page.goto('/');
  const html = page.locator('html');
  const dialog = page.getByRole('dialog', { name: 'ALL OUT GT 계정' });
  const nick = dialog.getByLabel('닉네임');
  const pw = dialog.getByLabel('비밀번호', { exact: true });

  await test.step('계정 만들기: 닉네임 확인 → 비밀번호 두 번 → 나이 확인 → Enter', async () => {
    await page.locator('.gnb__login').click();
    await dialog.getByRole('tab', { name: '계정 만들기' }).click();
    await nick.fill(nickname);
    await expect(dialog.locator('[data-login-hint="nick"]')).toHaveText('사용할 수 있는 닉네임입니다');
    await pw.fill(PASSWORD);
    await dialog.getByLabel('비밀번호 확인').fill(PASSWORD);
    // 처리방침은 이 창 위에 열리고, 닫으면 적던 것이 그대로다
    await dialog.getByRole('link', { name: '개인정보 처리방침' }).click();
    const policy = page.getByRole('dialog', { name: '개인정보 처리방침' });
    await expect(policy).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(policy).toBeHidden();
    await expect(dialog.getByLabel('비밀번호 확인')).toHaveValue(PASSWORD);
    await expect(dialog.locator('[data-login-submit]')).toBeDisabled();
    await dialog.getByLabel('만 14세 이상입니다').check();
    const signup = apiPost(page, 'signup', 15_000);
    await page.keyboard.press('Enter');
    expect((await signup).status(), SIGNUP_LIMITED).toBe(200);
    dropLater(page);
    await expect(dialog).toBeHidden();
    await expect(html).toHaveAttribute('data-auth', 'in');
    await expect(page.locator('[data-acct-name]')).toHaveText(`${nickname} 님`);
    // 초점은 계정 메뉴 단추로(머리띠가 「로그인」 → 닉네임으로 바뀌었다)
    await expect(page.locator('[data-acct-btn]')).toBeFocused();
  });

  await test.step('로그아웃 → 내 기록 카드의 「로그인」: 마지막 닉네임 미리 채움, 틀린 비밀번호 → 한 줄 + 비밀번호 비움', async () => {
    await page.locator('[data-acct-btn]').click();
    await page.locator('[data-logout]').click();
    await expect(html).toHaveAttribute('data-auth', 'out');
    await page.locator('.records__login').click();
    await expect(dialog.getByRole('tab', { name: '로그인' })).toHaveAttribute('aria-selected', 'true');
    await expect(nick).toHaveValue(nickname);
    await expect(pw).toBeFocused();
    await expect(pw).toHaveAttribute('autocomplete', 'current-password');
    await pw.fill('wrong-pass-0000');
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('alert')).toHaveText('닉네임 또는 비밀번호가 맞지 않습니다');
    await expect(pw).toHaveValue('');
    await expect(pw).toBeFocused();
  });

  await test.step('다시 로그인 → 머리띠 닉네임 · 게임과 같은 로그인 기억', async () => {
    await pw.fill(PASSWORD);
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(html).toHaveAttribute('data-auth', 'in');
    await expect(page.locator('[data-acct-name]')).toHaveText(`${nickname} 님`);
    const memory = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null') as unknown, ACCOUNT_KEY);
    expect(memory).toEqual({ nickname, id: expect.any(Number) });
  });

  await test.step('「게임 시작」 → 게임이 로그인한 채로 열린다(메인에 닉네임, 로그인 쿠키로 「내 기록」을 받는다)', async () => {
    await page.locator('[data-hero-cta]').click();
    await page.waitForURL('**/play/?fullscreen=1');
    await expect(html).toHaveAttribute('data-ready', '1', GAME);
    await expect(page.locator('.mn-title')).toBeVisible(GAME);
    await page.keyboard.press('Enter');
    await expect(page.locator('.mn-who__nick')).toHaveText(nickname, GAME);
    // 게임의 첫 「내 기록」 받기는 첫 화면이 밝아질 때라(GPU 없는 CI에서는 1분을 넘긴다) 기다리지 않고, 게임 페이지의 쿠키로 직접 묻는다
    // — 쿠키가 없으면 401이고 게임은 그 답에 로그아웃시킨다.
    expect((await page.request.get('/api/records')).status()).toBe(200);
  });
  // 콘솔의 401은 일부러 틀린 비밀번호 한 번뿐(브라우저가 실패한 요청을 적는다)
  expect(errors.filter((e) => !e.includes('401'))).toEqual([]);
  expect(errors.filter((e) => e.includes('401'))).toHaveLength(1);
});

test('로그인 기억이 있어도 서버 로그인이 풀렸으면(401) 로그인 전 꼴 — 기억은 그대로 둔다(게임이 지운다)', async ({ page }) => {
  const memory = { nickname: '풀린계정', id: 999_999 };
  await rememberAccount(page, memory);
  const api = apiCalls(page);
  await page.goto('/');
  // 서버가 늦어도 랜딩은 길어야 10초(site/auth.ts TIMEOUT_MS) 뒤 로그인 전 꼴이 된다 — 그보다 길게 기다린다
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out', { timeout: 15_000 });
  await expect(page.locator('.records__guest')).toBeVisible();
  await expect(page.locator('.gnb__login')).toBeVisible();
  // 받는 중에 잡아 둔 최고 랩 칸은 손님 답이면 다시 감춘다(로그인 전 꼴은 최신 소식 한 칸).
  await expect(page.locator('.strip__cell--best')).toBeHidden();
  expect(api).toEqual(['/api/records']);
  expect(await page.evaluate((k) => localStorage.getItem(k), ACCOUNT_KEY)).toBe(JSON.stringify(memory));
});

test('좁은 창(900px — 기록 띠가 한 줄씩): 내 기록을 받는 중 → 답이 와도 최고 랩 칸 높이가 같다(아래가 밀리지 않는다)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 800 } });
  const page = await ctx.newPage();
  const me = { nickname: '좁은창', id: 999_998 };
  await rememberAccount(page, me);
  const answer: MyRecordsAnswer = { ...me, race: [], challenge: [{ sim: SIM_VERSION, trackId: 'city', surface: 'dry', carId: 'mazda-rx7', assists: 0, lapMs: 62_500, date: '2026-12-19T00:00:00.000Z' }] };
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/records', async (route) => {
    await held;
    await route.fulfill({ json: answer });
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'loading');
  const best = page.locator('.strip__cell--best');
  await expect(best.locator('.skel')).toBeVisible();
  const before = (await best.boundingBox())!.height;
  release();
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'in');
  await expect(page.locator('[data-best-track]')).toHaveText('네오 시티 · 기록 도전');
  expect((await best.boundingBox())!.height).toBeCloseTo(before, 0);
  await ctx.close();
});

test('좁은 PC 폭(1024px — 내 기록 단이 가장 좁다): 표의 랩 둘이 맞붙지 않고, 열 이름·설명은 한 줄씩', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const page = await ctx.newPage();
  const me = { nickname: '좁은표', id: 999_997 };
  await rememberAccount(page, me);
  const date = '2026-12-19T00:00:00.000Z';
  const answer: MyRecordsAnswer = {
    ...me,
    race: [{ trackId: 'coast', best: { lapMs: 61_804, carId: 'mclaren-720s', timeOfDay: 'day', weather: 'clear', date }, races: 1, wins: 1, distanceKm: 10 }],
    challenge: [{ sim: SIM_VERSION, trackId: 'coast', surface: 'dry', carId: 'mazda-rx7', assists: 0, lapMs: 64_120, date }],
  };
  await page.route('**/api/records', (route) => route.fulfill({ json: answer }));
  await page.goto('/');
  await expect(page.locator('[data-lap="coast:challenge"] .lap')).toHaveText('1:04.120');
  const m = await page.evaluate(() => {
    const text = (sel: string) => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(sel)!);
      return range.getBoundingClientRect();
    };
    const lines = (el: Element) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
    return {
      gap: text('[data-lap="coast:challenge"] .lap').left - text('[data-lap="coast:race"] .lap').right,
      notes: [...document.querySelectorAll('.laps__note')].map(lines),
      heads: [...document.querySelectorAll('.laps thead th')].map((th) => th.getBoundingClientRect().height),
    };
  });
  expect(m.gap).toBeGreaterThanOrEqual(12);
  expect(m.notes).toEqual([1, 1]);
  expect(m.heads[0]).toBe(m.heads[1]);
  await ctx.close();
});

test('로그인한 사람: 서버 「내 기록」으로 닉네임과 서킷별 레이스·기록 도전 최고, 계정 메뉴(Esc·바깥 누르기·Tab에 닫힘), 로그아웃하면 로그인 전으로', async ({ page }) => {
  const me = await signUp(page);
  const race: RaceResult = { id: randomUUID(), trackId: 'coast', carId: 'mclaren-720s', timeOfDay: 'day', weather: 'clear', bestLapMs: 63_061, won: true, distanceKm: 10 };
  expect((await page.request.post('/api/race', { data: race, headers: { Origin: ORIGIN } })).status()).toBe(200);
  // 답을 붙잡아 받는 중 꼴을 본다: 같은 자리의 빈 막대, 「로그인」은 내보이지 않고, 기록 띠의 최고 랩 칸은 자리를 먼저 잡고 값 자리에 빈 막대
  // (답이 오면 칸이 생겨 띠가 1칸 → 2칸으로 바뀌지 않게).
  // 서버 답에 기록 도전 줄 하나를 덧붙인다: 검증된 기록 도전을 서버에 올리면 랭킹에도 올라, 같은 서버를 쓰는 랭킹 시험의 1위 확인을 흔든다.
  const cityChallenge: MyRecordsAnswer['challenge'][number] = { sim: SIM_VERSION, trackId: 'city', surface: 'wet', carId: 'mazda-rx7', assists: 0, lapMs: 62_500, date: '2026-12-19T00:00:00.000Z' };
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/records', async (route) => {
    await held;
    const res = await route.fetch();
    const body = (await res.json()) as MyRecordsAnswer;
    await route.fulfill({ response: res, json: { ...body, challenge: [...body.challenge, cityChallenge] } });
  });
  const api = apiCalls(page);
  await page.goto('/');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-auth', 'loading');
  const cells = page.locator('.laps [data-lap]');
  await expect(cells).toHaveCount(LAP_CELLS);
  for (const c of await cells.all()) {
    await expect(c.locator('.skel')).toBeVisible();
    await expect(c.locator('.lap')).toBeHidden();
  }
  const tableBox = await page.locator('.laps').boundingBox();
  await expect(page.locator('.records__guest')).toBeHidden();
  await expect(page.locator('.gnb__login')).toBeHidden();
  const best = page.locator('.strip__cell--best');
  await expect(best).toBeVisible();
  await expect(best.locator('.strip__label')).toHaveText('내 최고 랩');
  await expect(best.locator('.skel')).toBeVisible();
  await expect(page.locator('[data-best-time]')).toBeHidden();
  await expect(page.locator('[data-best-track]')).toBeHidden();
  const stripCols = () => page.locator('.strip').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(await stripCols()).toBe(2);
  release();
  await expect(html).toHaveAttribute('data-auth', 'in');
  expect(api).toEqual(['/api/records']);
  await expect(page.locator('[data-records-title]')).toHaveText('내 기록');
  await expect(page.locator('[data-acct-name]')).toHaveText(`${me.nickname} 님`);
  // 로그인 후 표도 같은 짜임(서킷 × 레이스 · 기록 도전): 기록 없는 칸은 로그인 전과 같은 빈 랩(읽어 주는 프로그램에는 「기록 없음」).
  // 받는 중과 표 크기가 같다(답이 와도 아래가 밀리지 않는다).
  const lapOf = (key: string) => page.locator(`[data-lap="${key}"] .lap`);
  await expect(lapOf('coast:race')).toHaveText('1:03.061');
  await expect(lapOf('city:challenge')).toHaveText('1:02.500');
  await expect(lapOf('coast:race')).not.toHaveClass(/is-none/);
  for (const key of ['coast:challenge', 'city:race']) await expect(lapOf(key)).toHaveText('–:––.–––기록 없음');
  const after = (await page.locator('.laps').boundingBox())!;
  expect(Math.abs(after.height - tableBox!.height)).toBeLessThan(0.5);
  await expect(page.locator('.records .skel').first()).toBeHidden();
  await expect(page.locator('.records__guest')).toBeHidden();
  await expect(best.locator('.skel')).toBeHidden();
  // 기록 띠는 두 종류 · 모든 서킷에서 가장 빠른 랩 하나와 그 자리(표의 줄 · 열 이름).
  await expect(page.locator('[data-best-time]')).toHaveText('1:02.500');
  await expect(page.locator('[data-best-track]')).toHaveText('네오 시티 · 기록 도전');
  expect(await stripCols()).toBe(2);
  await expect(page.locator('.gnb__login')).toBeHidden();

  const btn = page.locator('[data-acct-btn]');
  const menu = page.locator('[data-acct-menu]');
  // 맨 위(머리띠 「게임 시작」이 숨은 동안): 닉네임은 본문 오른쪽 선에, 펼친 계정 메뉴는 화면 안에.
  const line = (await xs(page, '.strip')).right;
  await expect.poll(async () => Math.abs((await xs(page, '.acct__btn')).right - line)).toBeLessThan(1);
  await btn.click();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  expect((await xs(page, '[data-acct-menu]')).right).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth));
  await expect(page.locator('[data-acct-close]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(btn).toBeFocused();
  await btn.click();
  await page.mouse.click(5, 400);
  await expect(menu).toBeHidden();
  await btn.click();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(menu).toBeHidden();
  await btn.click();
  await page.locator('[data-acct-close]').click();
  await expect(page.locator('#records-title')).toBeFocused();

  // 뒤로 가기로 돌아와(bfcache) 다시 물은 답이 같은 계정이면 열어 둔 계정 메뉴는 닫히지 않는다(초점도 메뉴 안에).
  await btn.click();
  await expect(page.locator('[data-acct-close]')).toBeFocused();
  const again = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/records');
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await again;
  await page.waitForTimeout(200);
  await expect(menu).toBeVisible();
  await expect(page.locator('[data-acct-close]')).toBeFocused();

  // 로그아웃: 게임과 같은 서버 로그아웃 → 로그인 기억을 지우고 로그인 전으로(초점은 「로그인」에).
  await page.locator('[data-logout]').click();
  await expect(html).toHaveAttribute('data-auth', 'out');
  await expect(page.locator('[data-toast]')).toHaveText('로그아웃했습니다');
  await expect(page.locator('.gnb__login')).toBeFocused();
  await expect(page.locator('.strip__cell--best')).toBeHidden();
  await expect(page.locator('.laps .lap.is-none')).toHaveCount(LAP_CELLS);
  expect(await page.evaluate((k) => localStorage.getItem(k), ACCOUNT_KEY)).toBeNull();
  expect(api).toEqual(['/api/records', '/api/records', '/api/logout']);
  // 시험 계정 지우기(로그아웃한 쿠키를 다시 받아)
  expect((await page.request.post('/api/login', { data: { nickname: me.nickname, password: PASSWORD }, headers: { Origin: ORIGIN } })).status()).toBe(200);
  await dropAccount(page);
});
