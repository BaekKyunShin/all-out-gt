import { expect, test } from '@playwright/test';

// 랜딩(배포 `/`, site/ — 포털형). 검색으로 들어온 사람이 버튼 한 번으로 게임에 들어가는지 본다.

test('랜딩이 오류 없이 열리고, 시작 상자의 「게임 시작」을 누르면 게임(/play/)이 열린다 @smoke', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('ALL OUT GT');
  const cta = page.locator('[data-hero-cta]');
  await expect(cta).toBeVisible();
  // 처음 온 사람: 「게임 시작」, 내 기록은 빈 안내, 「기록 깨러 가기」는 없다.
  // 문구 둘 가운데 보이는 것만 본다(toHaveText는 숨은 글도 읽는다).
  await expect(cta.locator('.v-desk')).toBeVisible();
  await expect(cta.locator('.v-touch')).toBeHidden();
  await expect(page.locator('.records__empty')).toBeVisible();
  await expect(page.locator('.start__beat')).toBeHidden();
  await expect(page.locator('#records [data-beat]')).toBeHidden();
  // 머리띠 오른쪽 끝에도 게임 시작이 있다.
  await expect(page.locator('.gnb__start .v-desk')).toBeVisible();
  await cta.click();
  await page.waitForURL('**/play/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#game-canvas')).toBeVisible();
  expect(errors).toEqual([]);
});

test('빠른 출발: 트랙과 시간·날씨를 고르면 그 조건으로 출발하는 주소가 된다', async ({ page }) => {
  await page.goto('/');
  const go = page.locator('[data-quick-link]');
  await expect(go).toHaveAttribute('href', '/play/?track=coast&tod=sunset&weather=clear');
  await page.getByText('네오 시티', { exact: true }).click();
  await page.locator('.quick').getByText('비 오는 밤', { exact: true }).click();
  await expect(go).toHaveAttribute('href', '/play/?track=city&tod=night&weather=rain');
});

test('소식 탭: 고른 분류만 보이고, 줄은 실제 커밋으로 이어진다', async ({ page }) => {
  await page.goto('/');
  const rows = page.locator('[data-news] .news__row');
  const all = await rows.count();
  expect(all).toBeGreaterThan(0);
  await page.getByRole('tab', { name: '공지' }).click();
  await expect(page.getByRole('tab', { name: '공지' })).toHaveAttribute('aria-selected', 'true');
  const shown = page.locator('[data-news] .news__row:visible');
  expect(await shown.count()).toBeLessThan(all);
  for (const tag of await shown.locator('.news__tag').allTextContents()) expect(tag).toBe('공지');
  await expect(rows.first().locator('a')).toHaveAttribute('href', /^https:\/\/github\.com\/BaekKyunShin\/all-out-gt\/commit\/[0-9a-f]+$/);
});

test('배너: 슬라이드 탭을 누르면 그 슬라이드로 바뀌고, 멈춤 버튼으로 넘김을 멈춘다', async ({ page }) => {
  await page.goto('/');
  const tabs = page.locator('[data-slide-tab]');
  await expect(tabs).toHaveCount(3);
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await tabs.nth(2).click();
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#slide-coast')).toHaveClass(/is-on/);
  const pause = page.locator('[data-slide-pause]');
  await pause.click();
  await expect(pause).toHaveAttribute('aria-label', '슬라이드 넘기기 다시 시작');
});

test('예전처럼 `/?게임 옵션`으로 들어오면 같은 옵션 그대로 게임으로 옮긴다(광고·추적 파라미터만이면 랜딩에 남는다)', async ({ page }) => {
  await page.goto('/?quality=low&perfcheck=0');
  await page.waitForURL('**/play/?quality=low&perfcheck=0');
  await page.goto('/?utm_source=google&gclid=abc');
  await expect(page).toHaveURL(/\/\?utm_source=google&gclid=abc$/);
  await expect(page.locator('[data-hero-cta]')).toBeVisible();
});

test('휴대폰(터치만): 정보 페이지 — 시작 버튼은 「PC로 링크 보내기」, 공유 창이 없으면 링크 복사 안내를 연다', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined }));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-platform', 'touch');
  const cta = page.locator('[data-hero-cta]');
  await expect(cta.locator('.v-touch')).toBeVisible();
  await expect(cta.locator('.v-desk')).toBeHidden();
  // 빠른 출발·내 기록은 PC에서만
  await expect(page.locator('[data-quick]')).toBeHidden();
  await expect(page.locator('#records')).toBeHidden();
  await expect(page.locator('.gnb__start .v-touch')).toBeVisible();
  await cta.click();
  const sheet = page.locator('dialog[data-sheet]');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-copy]')).toBeFocused();
  await expect(sheet.locator('[data-share]')).toBeHidden();
  expect(new URL(page.url()).pathname).toBe('/');
  await ctx.close();
});

test('다시 온 사람: 내 기록을 보이고, 시작 버튼 아래 「기록 도전하기」가 생기고, 트랙 링크에는 지난번 차가 붙는다', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'apex-overdrive:save',
      JSON.stringify({ last: { carId: 'mclaren-720s' }, records: { coast: { bestLapMs: 63061 } }, stats: { races: 3, wins: 1 } }),
    );
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-returning', '1');
  await expect(page.locator('[data-welcome]')).toContainText('1:03.061');
  await expect(page.locator('[data-hero-cta] .v-desk')).toBeVisible();
  await expect(page.locator('.records__empty')).toBeHidden();
  // 기록이 있는 서킷의 기록 도전으로, 지난번 차를 타고. 고스트가 아직 없으면 「기록 도전하기」.
  const beat = page.locator('.start__beat');
  await expect(beat).toBeVisible();
  await expect(beat).toHaveAttribute('href', '/play/?mode=challenge&track=coast&car=mclaren-720s');
  await expect(beat).toHaveText('기록 도전하기');
  await expect(page.locator('#records [data-beat]')).toHaveAttribute('href', '/play/?mode=challenge&track=coast&car=mclaren-720s');
  await expect(page.locator('[data-quick-link]')).toHaveAttribute('href', '/play/?track=coast&tod=sunset&weather=clear&car=mclaren-720s');
  await page.locator('a[data-base="/play/?track=city"]').click();
  await page.waitForURL('**/play/?track=city&car=mclaren-720s');
});
