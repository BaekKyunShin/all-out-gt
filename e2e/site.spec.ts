import { expect, test } from '@playwright/test';

// 랜딩(배포 `/`, site/). 검색으로 들어온 사람이 버튼 한 번으로 게임에 들어가는지 본다.

test('랜딩이 오류 없이 열리고, 「지금 무료로 달리기」를 누르면 게임(/play/)이 열린다 @smoke', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('브라우저에서 바로 달리는');
  const cta = page.locator('[data-hero-cta]');
  await expect(cta).toBeVisible();
  // 처음 온 사람: 버튼 아래 안내 한 줄이 보이고, 「기록 깨러 가기」는 없다.
  // 문구 셋 가운데 보이는 것만 본다(toHaveText는 숨은 글도 읽는다).
  await expect(page.locator('.hero__note .v-new')).toBeVisible();
  await expect(cta.locator('.v-new')).toBeVisible();
  await expect(cta.locator('.v-back')).toBeHidden();
  await expect(page.locator('[data-beat]')).toBeHidden();
  await cta.click();
  await page.waitForURL('**/play/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#game-canvas')).toBeVisible();
  expect(errors).toEqual([]);
});

test('차고의 차 카드는 그 차로 바로 출발하는 주소다', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('a[data-car="mclaren-720s"]');
  await expect(card).toHaveAttribute('href', '/play/?car=mclaren-720s');
});

test('예전처럼 `/?게임 옵션`으로 들어오면 같은 옵션 그대로 게임으로 옮긴다(광고·추적 파라미터만이면 랜딩에 남는다)', async ({ page }) => {
  await page.goto('/?quality=low&perfcheck=0');
  await page.waitForURL('**/play/?quality=low&perfcheck=0');
  await page.goto('/?utm_source=google&gclid=abc');
  await expect(page).toHaveURL(/\/\?utm_source=google&gclid=abc$/);
  await expect(page.locator('[data-hero-cta]')).toBeVisible();
});

test('휴대폰(터치만): 시작 버튼은 게임 대신 「PC로 링크 보내기」 — 공유 창이 없으면 링크 복사 안내를 연다', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined }));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-platform', 'touch');
  const cta = page.locator('[data-hero-cta]');
  await expect(cta.locator('.v-touch')).toBeVisible();
  await expect(cta.locator('.v-new')).toBeHidden();
  await expect(page.locator('.topbar__cta')).toBeHidden();
  await cta.click();
  const sheet = page.locator('dialog[data-sheet]');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-copy]')).toBeFocused();
  await expect(sheet.locator('[data-share]')).toBeHidden();
  expect(new URL(page.url()).pathname).toBe('/');
  await ctx.close();
});

test('다시 온 사람: 지난 기록을 보이고, 시작 버튼은 「다시 달리기」, 서킷 링크에는 지난번 차가 붙는다', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'apex-overdrive:save',
      JSON.stringify({ last: { carId: 'mclaren-720s' }, records: { coast: { bestLapMs: 63061 } }, stats: { races: 3, wins: 1 } }),
    );
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-returning', '1');
  await expect(page.locator('[data-welcome]')).toContainText('1:03.061');
  await expect(page.locator('[data-hero-cta] .v-back')).toBeVisible();
  await expect(page.locator('[data-hero-cta] .v-new')).toBeHidden();
  await expect(page.locator('.hero__note .v-back')).toBeVisible();
  // 기록이 있는 서킷의 기록 도전으로, 지난번 차를 타고
  await expect(page.locator('[data-beat]')).toHaveAttribute('href', '/play/?mode=challenge&track=coast&car=mclaren-720s');
  await expect(page.locator('[data-beat]')).toHaveText('기록 도전하기');
  await page.locator('a[data-base="/play/?track=city"]').click();
  await page.waitForURL('**/play/?track=city&car=mclaren-720s');
});
