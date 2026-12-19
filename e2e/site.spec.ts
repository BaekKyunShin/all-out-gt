import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { ACCOUNT_KEY } from '../src/online/account';
import type { RaceResult } from '../src/online/types';
import { dropAccount, ORIGIN, PASSWORD, signUp } from './account';

// 랜딩(배포 `/`, site/ — 포털형). 검색으로 들어온 사람이 버튼 한 번으로 게임에 들어가는지 본다.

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
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  const api = apiCalls(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('ALL OUT GT');
  const cta = page.locator('[data-hero-cta]');
  await expect(cta).toBeVisible();
  // 처음 온 사람: 시작 버튼은 「게임 시작」 하나(기록 도전은 게임 안에서 고른다), 내 기록은 로그인 전 꼴.
  await expect(cta).toHaveText('게임 시작');
  await expect(page.locator('.hero__note')).toBeHidden();
  // 본문에서 게임을 시작하는 버튼은 첫 화면과 맨 아래 둘이다(머리띠 버튼은 본문 밖).
  await expect(page.locator('main a.cta[data-play]')).toHaveCount(2);
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  await expect(page.locator('.records__guest')).toBeVisible();
  await expect(page.locator('.records__wait')).toBeHidden();
  await expect(page.locator('.records__acct')).toBeHidden();
  // 머리띠 「게임 시작」은 히어로 버튼을 지나 스크롤하면 나타난다.
  await expect(page.locator('.gnb__start')).toBeHidden();
  await page.locator('#guide').scrollIntoViewIfNeeded();
  await expect(page.locator('.gnb__start')).toBeVisible();
  await page.evaluate(() => scrollTo(0, 0));
  // 로그인 기억이 없으면 서버에 묻지 않는다.
  expect(api).toEqual([]);
  // 시작 버튼은 게임에 「전체 화면으로」를 알린다(페이지가 바뀌면 전체 화면이 풀려서 게임 타이틀에서 시작할 때 켠다).
  await expect(cta).toHaveAttribute('href', '/play/?fullscreen=1');
  await cta.click();
  await page.waitForURL('**/play/?fullscreen=1');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#game-canvas')).toBeVisible();
  await expect(page.locator('.mn-title')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  expect(errors).toEqual([]);
});

test('소식 탭: 고른 분류만 보이고, 줄은 사이트 안 업데이트 기록 창을 연다', async ({ page }) => {
  await page.goto('/');
  const rows = page.locator('[data-news] .news__row');
  const all = await rows.count();
  expect(all).toBeGreaterThan(0);
  await page.getByRole('tab', { name: '공지' }).click();
  await expect(page.getByRole('tab', { name: '공지' })).toHaveAttribute('aria-selected', 'true');
  const shown = page.locator('[data-news] .news__row:visible');
  expect(await shown.count()).toBeLessThan(all);
  for (const tag of await shown.locator('.news__tag').allTextContents()) expect(tag).toBe('공지');
  // 소식 줄은 사이트 안 「업데이트 기록」 창을 연다. Esc로 닫으면 누른 줄로 초점이 돌아온다.
  const first = shown.first().locator('a');
  await expect(first).toHaveAttribute('href', '#info-log');
  await first.click();
  const log = page.getByRole('dialog', { name: '업데이트 기록' });
  await expect(log).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(log).toBeHidden();
  await expect(first).toBeFocused();
});

test('바닥 안내: 에셋 출처 창과 버그 제보 폼(보내는 곳이 없으면 보내기 버튼이 꺼져 있다)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: '에셋 출처·라이선스' }).click();
  const credits = page.getByRole('dialog', { name: '에셋 출처·라이선스' });
  await expect(credits).toBeVisible();
  await expect(credits.locator('.credits li').first()).toBeVisible();
  await credits.getByRole('button', { name: '닫기' }).click();
  await page.getByRole('link', { name: '버그 제보' }).click();
  const bug = page.getByRole('dialog', { name: '버그 제보' });
  await expect(bug.getByLabel('브라우저 정보')).not.toHaveValue('');
  await expect(bug.getByRole('button', { name: '보내기' })).toBeDisabled();
  await expect(bug.getByText('제보 접수는 곧 열려요.')).toBeVisible();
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
  await expect(picked.locator('img')).toHaveAttribute('src', /\.webp$/);
  const pause = page.locator('[data-slide-pause]');
  await pause.click();
  await expect(pause).toHaveAttribute('aria-label', '자동 넘김 다시 시작');
  await expect(page.locator('.strip .strip__cell')).toHaveCount(2);
  // 로그인 전에는 최고 랩 칸을 감춘다: 내 기록 카드의 「로그인하면 여기에 나와요」와 겹치는 말이다(로그인한 사람의 칸은 아래 시험).
  await expect(page.locator('.strip__cell--best')).toBeHidden();
  await expect(page.locator('[data-best-time]')).toHaveText('아직 기록이 없어요');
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
  await page.goto('/?utm_source=google&gclid=abc');
  await expect(page).toHaveURL(/\/\?utm_source=google&gclid=abc$/);
  await expect(page.locator('[data-hero-cta]')).toBeVisible();
});

test('휴대폰(터치만): 정보 페이지 — 시작 버튼 없이 「PC에서 \'ALL OUT GT\'를 검색하세요」 한 줄', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  // 게임을 할 수 없는 기기는 로그인 기억이 있어도 「내 기록」을 묻지 않는다(내 기록·로그인을 보이지 않는다).
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [ACCOUNT_KEY, JSON.stringify({ nickname: '폰', id: 1 })] as const);
  const api = apiCalls(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-platform', 'touch');
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  await expect(page.locator('[data-hero-cta]')).toBeHidden();
  await expect(page.locator('.hero__note')).toBeVisible();
  await expect(page.locator('.hero__note')).toContainText('PC');
  // 내 기록·머리띠 시작 버튼은 PC에서만. 링크 복사·공유는 없다(주소창에 다 나온다).
  await expect(page.locator('#records')).toBeHidden();
  await expect(page.locator('.gnb__start')).toBeHidden();
  await expect(page.locator('a[data-play]:visible')).toHaveCount(0);
  // 머리띠 로그인도 없다(로그인할 곳 — 게임의 계정 화면 — 을 열 수 없는 기기, 3.2 검토).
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
  await expect(page.locator('link[rel="prefetch"][href="/assets/cars/mclaren-720s.glb"]')).toHaveCount(1);
  expect(api).toEqual([]);
});

test('로그인 버튼: 로그인 전에는 머리띠와 내 기록 카드에 보이고, 게임의 계정 화면(/play/?screen=account)으로 간다', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  const login = page.locator('.gnb__login');
  await expect(login).toBeVisible();
  await expect(login).toHaveAttribute('href', '/play/?screen=account');
  await expect(page.locator('.records__login')).toHaveAttribute('href', '/play/?screen=account');
  // 머리띠 시작 블록은 그대로 오른쪽 끝(히어로를 지나기 전에는 숨어 있어도 자리는 잡혀 있다).
  const gap = await page.evaluate(() => {
    const right = (s: string) => document.querySelector(s)!.getBoundingClientRect().right;
    return right('.gnb__in') - right('[data-gnb-start]');
  });
  expect(Math.abs(gap)).toBeLessThan(1);
  await login.click();
  await page.waitForURL('**/play/?screen=account');
});

test('로그인 기억이 있어도 서버 로그인이 풀렸으면(401) 로그인 전 꼴 — 기억은 그대로 둔다(게임이 지운다)', async ({ page }) => {
  const memory = JSON.stringify({ nickname: '풀린계정', id: 999_999 });
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [ACCOUNT_KEY, memory] as const);
  const api = apiCalls(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  await expect(page.locator('.records__guest')).toBeVisible();
  await expect(page.locator('.gnb__login')).toBeVisible();
  expect(api).toEqual(['/api/records?inputs=0']);
  expect(await page.evaluate((k) => localStorage.getItem(k), ACCOUNT_KEY)).toBe(memory);
});

test('로그인한 사람: 서버 「내 기록」으로 닉네임과 트랙별 최고 랩, 계정 메뉴(Esc·바깥 누르기·Tab에 닫힘), 로그아웃하면 로그인 전으로', async ({ page }) => {
  const me = await signUp(page);
  const race: RaceResult = { id: randomUUID(), trackId: 'coast', carId: 'mclaren-720s', timeOfDay: 'day', weather: 'clear', bestLapMs: 63_061, won: true, distanceKm: 10 };
  expect((await page.request.post('/api/race', { data: race, headers: { Origin: ORIGIN } })).status()).toBe(200);
  // 답을 붙잡아 받는 중 꼴을 본다: 같은 자리의 빈 막대, 「로그인」은 내보이지 않고, 최고 랩 칸도 아직 없다.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/records?inputs=0', async (route) => {
    await held;
    await route.continue();
  });
  const api = apiCalls(page);
  await page.goto('/');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-auth', 'loading');
  await expect(page.locator('.records__wait')).toBeVisible();
  await expect(page.locator('.records__guest')).toBeHidden();
  await expect(page.locator('.gnb__login')).toBeHidden();
  await expect(page.locator('.strip__cell--best')).toBeHidden();
  release();
  await expect(html).toHaveAttribute('data-auth', 'in');
  expect(api).toEqual(['/api/records?inputs=0']);
  await expect(page.locator('[data-records-title]')).toHaveText('내 기록');
  await expect(page.locator('[data-acct-name]')).toHaveText(`${me.nickname} 님`);
  const laps = page.locator('[data-acct-laps] > div');
  await expect(laps).toHaveCount(1);
  await expect(laps.first()).toHaveText('크레센트 베이 최고 랩1:03.061');
  await expect(page.locator('[data-best-time]')).toHaveText('1:03.061');
  await expect(page.locator('[data-best-track]')).toHaveText('크레센트 베이');
  await expect(page.locator('.gnb__login')).toBeHidden();

  const btn = page.locator('[data-acct-btn]');
  const menu = page.locator('[data-acct-menu]');
  await btn.click();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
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
  await expect(page.locator('[data-toast]')).toHaveText('로그아웃했어요');
  await expect(page.locator('.gnb__login')).toBeFocused();
  await expect(page.locator('.strip__cell--best')).toBeHidden();
  expect(await page.evaluate((k) => localStorage.getItem(k), ACCOUNT_KEY)).toBeNull();
  expect(api).toEqual(['/api/records?inputs=0', '/api/records?inputs=0', '/api/logout']);
  // 시험 계정 지우기(로그아웃한 쿠키를 다시 받아)
  expect((await page.request.post('/api/login', { data: { nickname: me.nickname, password: PASSWORD }, headers: { Origin: ORIGIN } })).status()).toBe(200);
  await dropAccount(page);
});
