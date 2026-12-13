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
  // 처음 온 사람: 시작 버튼은 「게임 시작」 하나(기록 도전은 게임 안에서 고른다), 내 기록은 빈 안내.
  await expect(cta).toHaveText('게임 시작');
  await expect(page.locator('.hero__note')).toBeHidden();
  // 본문에서 게임으로 가는 버튼은 첫 화면과 맨 아래 둘이다(머리띠 버튼은 본문 밖).
  await expect(page.locator('main a[data-play]')).toHaveCount(2);
  await expect(page.locator('.records__empty')).toBeVisible();
  // 머리띠 「게임 시작」은 히어로 버튼을 지나 스크롤하면 나타난다.
  await expect(page.locator('.gnb__start')).toBeHidden();
  await page.locator('#guide').scrollIntoViewIfNeeded();
  await expect(page.locator('.gnb__start')).toBeVisible();
  await page.evaluate(() => scrollTo(0, 0));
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

test('첫 화면: 사진 셋이 차례로 바뀌고(막대로 고르고 멈춘다), 기록 띠 세 칸. 처음 온 사람은 「아직 기록이 없어요」, 기록이 있으면 가장 빠른 랩', async ({ page }) => {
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
  // 처음 온 사람(기록 없음, 로그인 전)에게는 최고 랩 칸을 감춘다: 내 기록의 빈 자리와 겹치는 말이다.
  await expect(page.locator('.strip__cell--best')).toBeHidden();
  await expect(page.locator('[data-best-time]')).toHaveText('아직 기록이 없어요');
  await page.evaluate(() =>
    localStorage.setItem('apex-overdrive:ghosts', JSON.stringify({ version: 2, slots: { 'city:wet': { best: { lapMs: 92_480 } } } })),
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

test('휴대폰(터치만): 정보 페이지 — 시작 버튼 없이 「PC에서 \'ALL OUT GT\'를 검색하세요」 한 줄', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-platform', 'touch');
  await expect(page.locator('[data-hero-cta]')).toBeHidden();
  await expect(page.locator('.hero__note')).toBeVisible();
  await expect(page.locator('.hero__note')).toContainText('PC');
  // 내 기록·머리띠 시작 버튼은 PC에서만. 링크 복사·공유는 없다(주소창에 다 나온다).
  await expect(page.locator('#records')).toBeHidden();
  await expect(page.locator('.gnb__start')).toBeHidden();
  await expect(page.locator('a[data-play]:visible')).toHaveCount(0);
  await ctx.close();
});

test('다시 온 사람: 내 기록을 보이고, 「게임 시작」은 지난번 차를 타고 간다', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'apex-overdrive:save',
      JSON.stringify({ version: 3, last: { carId: 'mclaren-720s' }, records: { coast: { bestLapMs: 63061 } }, stats: { races: 3, wins: 1 } }),
    );
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-returning', '1');
  await expect(page.locator('[data-welcome]')).toContainText('1:03.061');
  await expect(page.locator('.records__empty')).toBeHidden();
  const cta = page.locator('[data-hero-cta]');
  await expect(cta).toHaveText('게임 시작');
  // 메뉴로 가는 링크라 차를 붙이지 않는다(차를 붙이면 메뉴를 건너뛴다) — 게임 메뉴가 저장된 지난번 차를 세운다.
  await expect(cta).toHaveAttribute('href', '/play/?fullscreen=1');
  await expect(page.locator('main a[data-play]')).toHaveCount(2);
});

test('게임이 이번 업데이트에서 한 번 비운 옛 기록(레이스 저장 버전 2·기록 도전 저장 버전 1)만 있으면 처음 온 사람', async ({ page }) => {
  await page.addInitScript(() => {
    const old = { version: 2, last: { carId: 'mclaren-720s' }, records: { coast: { bestLapMs: 63061 } }, stats: { races: 3, wins: 1 } };
    localStorage.setItem('apex-overdrive:save', JSON.stringify(old));
    localStorage.setItem('apex-overdrive:ghosts', JSON.stringify({ version: 1, slots: { 'city:wet': { best: { lapMs: 92_480 } } } }));
  });
  await page.goto('/');
  await expect(page.locator('[data-hero-cta]')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-returning', /.*/);
  await expect(page.locator('.records__empty')).toBeVisible();
  await expect(page.locator('[data-best-time]')).toHaveText('아직 기록이 없어요');
});

test('로그인(화면만): 처음에는 로그인 전, 로그인 버튼은 숨고(로그인은 게임에서), 미리보기 이벤트는 data-preview가 처음부터 있을 때만 듣는다', async ({ page }) => {
  await page.goto('/site/');
  await expect(page.locator('html')).toHaveAttribute('data-auth', 'out');
  await expect(page.locator('.gnb__login')).toBeHidden();
  // 머리띠 시작 블록은 그대로 오른쪽 끝(빈 로그인 자리가 밀어 둔다 — 히어로를 지나기 전에는 숨어 있어도 자리는 잡혀 있다).
  const gap = await page.evaluate(() => {
    const right = (s: string) => document.querySelector(s)!.getBoundingClientRect().right;
    return right('.gnb__in') - right('[data-gnb-start]');
  });
  expect(Math.abs(gap)).toBeLessThan(1);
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
  // data-preview는 처음부터 html에 있어야 한다(리스너는 초기화 때만 붙는다). addInitScript가 도는 때는 아직 <html>이 없으므로
  // 받은 HTML의 <html>에 직접 단다.
  await page.route('**/site/', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace('<html ', '<html data-preview ') });
  });
  await page.goto('/site/');
  await expect(page.locator('html')).toHaveAttribute('data-preview', '');
  // 미리보기에서는 로그인 버튼이 보이고, 누르면 로그인할 곳(게임)을 알려 준다.
  await page.locator('.gnb__login').click();
  await expect(page.locator('[data-toast]')).toHaveText('로그인은 게임 설정에서 할 수 있어요');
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
