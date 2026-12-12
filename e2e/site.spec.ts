import { expect, test } from '@playwright/test';

// 랜딩(배포 `/`, site/ — 포털형). 검색으로 들어온 사람이 버튼 한 번으로 게임에 들어가는지 본다.

test('랜딩이 오류 없이 열리고, 첫 화면의 「게임 시작」을 누르면 게임(/play/)이 열린다 @smoke', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('ALL OUT GT');
  const cta = page.locator('[data-hero-cta]');
  await expect(cta).toBeVisible();
  // 처음 온 사람: 「게임 시작」과 「기록 도전」 두 버튼만, 내 기록은 빈 안내.
  // 문구 둘 가운데 보이는 것만 본다(toHaveText는 숨은 글도 읽는다).
  await expect(cta.locator('.v-desk')).toBeVisible();
  await expect(cta.locator('.v-touch')).toBeHidden();
  const beat = page.locator('.hero__beat');
  await expect(beat).toBeVisible();
  await expect(beat).toHaveText('기록 도전');
  await expect(beat).toHaveAttribute('href', '/play/?mode=challenge');
  // 본문에서 게임으로 가는 버튼은 첫 화면 둘뿐이다(머리띠와 휴대폰 아래 버튼은 본문 밖).
  await expect(page.locator('main a[data-play]')).toHaveCount(2);
  await expect(page.locator('.records__empty')).toBeVisible();
  // 첫 화면에서 시작 버튼은 히어로 둘뿐. 머리띠 「게임 시작」은 히어로 버튼을 지나 스크롤하면 나타난다.
  await expect(page.locator('.gnb__start')).toBeHidden();
  await page.locator('#tracks').scrollIntoViewIfNeeded();
  await expect(page.locator('.gnb__start .v-desk')).toBeVisible();
  await page.evaluate(() => scrollTo(0, 0));
  await cta.click();
  await page.waitForURL('**/play/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#game-canvas')).toBeVisible();
  expect(errors).toEqual([]);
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

test('첫 화면: 돌지 않는 사진 한 장, 기록 띠 세 칸. 처음 온 사람은 「아직 기록이 없어요」, 기록이 있으면 가장 빠른 랩', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.band__media img')).toHaveCount(1);
  await expect(page.locator('[role="tablist"][aria-label="화면 고르기"]')).toHaveCount(0);
  await expect(page.locator('.strip .strip__cell')).toHaveCount(3);
  await expect(page.locator('[data-best-time]')).toHaveText('아직 기록이 없어요');
  await page.evaluate(() =>
    localStorage.setItem('apex-overdrive:ghosts', JSON.stringify({ slots: { 'city:wet': { best: { lapMs: 92_480 } } } })),
  );
  await page.reload();
  await expect(page.locator('[data-best-time]')).toHaveText('1:32.480');
  await expect(page.locator('[data-best-track]')).toHaveText('네오 시티');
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
  // 기록 도전·내 기록은 PC에서만. 대신 링크 복사
  await expect(page.locator('.hero__beat')).toBeHidden();
  await expect(page.locator('#records')).toBeHidden();
  await expect(page.locator('.hero [data-page-copy]')).toBeVisible();
  await expect(page.locator('.gnb__start')).toBeHidden();
  await cta.click();
  const sheet = page.locator('dialog[data-sheet]');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-copy]')).toBeFocused();
  await expect(sheet.locator('[data-share]')).toBeHidden();
  expect(new URL(page.url()).pathname).toBe('/');
  await ctx.close();
});

test('다시 온 사람: 내 기록을 보이고, 두 번째 버튼은 기록이 있는 서킷의 기록 도전으로 지난번 차를 타고 간다', async ({ page }) => {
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
  // 기록이 있는 서킷의 기록 도전으로, 지난번 차를 타고. 고스트가 아직 없으면 「기록 도전」 그대로.
  const beat = page.locator('.hero__beat');
  await expect(beat).toBeVisible();
  await expect(beat).toHaveAttribute('href', '/play/?mode=challenge&track=coast&car=mclaren-720s');
  await expect(beat).toHaveText('기록 도전');
  await expect(page.locator('main a[data-play]')).toHaveCount(2);
  await beat.click();
  await page.waitForURL('**/play/?mode=challenge&track=coast&car=mclaren-720s');
});

test('다시 온 사람(고스트 있음): 두 번째 버튼이 같은 자리에서 「기록 깨러 가기」로 바뀐다', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('apex-overdrive:ghosts', JSON.stringify({ slots: { 'city:wet': { best: { lapMs: 70500 } } } }));
  });
  await page.goto('/');
  const beat = page.locator('.hero__beat');
  await expect(beat).toHaveText('기록 깨러 가기');
  await expect(beat).toHaveAttribute('href', '/play/?mode=challenge&track=city&weather=rain');
});

test('로그인(화면만): 처음에는 로그인 전, 로그인 버튼은 안내만 띄우고, 미리보기 이벤트는 data-preview가 처음부터 있을 때만 듣는다', async ({ page }) => {
  await page.goto('/site/');
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  await page.locator('.gnb__login').click();
  await expect(page.locator('[data-toast]')).toHaveText('로그인은 준비 중이에요');
  const send = () =>
    page.evaluate(() =>
      dispatchEvent(new CustomEvent('preview:auth', { detail: { session: { nickname: 'GT_레이서' }, laps: { coast: 68412, city: 64905 }, label: '미리보기 예시' } })),
    );
  await send();
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  // 나중에 data-preview를 달아도 듣지 않는다(리스너는 초기화 때만 붙는다).
  await page.evaluate(() => document.documentElement.setAttribute('data-preview', ''));
  await send();
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
});

test('로그인 미리보기: 계정 메뉴는 Esc·바깥 누르기·Tab으로 빠져나가기에 닫히고, 로그아웃하면 로그인 전으로', async ({ page }) => {
  await page.addInitScript(() => document.documentElement.setAttribute('data-preview', ''));
  await page.goto('/site/');
  await page.evaluate(() =>
    dispatchEvent(new CustomEvent('preview:auth', { detail: { session: { nickname: 'GT_레이서' }, laps: { coast: 68412, city: 64905 } } })),
  );
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'in');
  await expect(page.locator('[data-records-title]')).toHaveText('GT_레이서님의 기록');
  await expect(page.locator('[data-best-time]')).toHaveText('1:04.905');
  await expect(page.locator('[data-best-track]')).toHaveText('네오 시티');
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
  await btn.click();
  await page.locator('[data-logout]').click();
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
});
