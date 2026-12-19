import { expect, test } from '@playwright/test';
import { ACCOUNT_KEY } from '../src/online/account';
import { LOGIN_REASON } from '../src/ui/online/accountModel';
import { dropAccount, signUp } from './account';

test('타이틀 → 메인 → 레이스 설정 → 출발하면 기본(1번) 트랙인 해안 코스 시네마틱(건너뛰기) 뒤 신호등과 HUD가 보인다', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/play/?quality=low');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.mn-title')).toBeVisible();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '레이스 시작' }).click();
  await expect(page.locator('.mn-head')).toHaveText('레이스 설정');
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await expect(page.locator('.mn')).toBeHidden();
  // 출발 전 시네마틱: 레터박스·타이틀 카드, 아무 키나 누르면 건너뛴다.
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro');
  await expect(page.locator('.cine-title')).toContainText(/crescent bay circuit/i);
  await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'grid');
  await expect(page.locator('.hud-lights')).toBeVisible();
  await expect(page.locator('.hud')).not.toHaveClass(/is-hidden/);
  expect(errors).toEqual([]);
});

test('레이스 설정에서 도심 트랙을 고르면 메뉴 배경이 그 트랙으로 바뀌고, 출발하면 그 트랙으로 달린다', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/play/?quality=low');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  // 기본(1번) 트랙은 해안 코스.
  await expect(page.locator('html')).toHaveAttribute('data-track', 'coast');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '레이스 시작' }).click();
  await expect(page.locator('.mn-head')).toHaveText('레이스 설정');
  await expect(page.getByRole('radio', { name: '크레센트 베이 서킷' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: '네오 시티 서킷' }).click();
  // 가림막을 덮고 그 아래서 배경 트랙을 바꾼 뒤 걷는다.
  await expect(page.locator('html')).toHaveAttribute('data-track', 'city');
  await expect(page.locator('.curtain')).toBeHidden();
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await expect(page.locator('.mn')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro');
  await expect(page.locator('.cine-title')).toContainText(/neo city circuit/i);
  await expect(page.locator('.cine-title__ko')).toHaveText('네오 시티 서킷');
  await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'grid');
  await expect(page.locator('.hud')).not.toHaveClass(/is-hidden/);
  expect(errors).toEqual([]);
});

test('트랙을 고르자마자 출발해도 가림막 아래서 그 트랙으로 바꾸고 달린다', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/play/?quality=low');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '레이스 시작' }).click();
  await expect(page.locator('.mn-head')).toHaveText('레이스 설정');
  await page.getByRole('radio', { name: '네오 시티 서킷' }).click();
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-track', 'city');
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro');
  await expect(page.locator('.cine-title__ko')).toHaveText('네오 시티 서킷');
  // 가림막은 출발 뒤 걷힌다.
  await expect(page.locator('.curtain')).toBeHidden();
  expect(errors).toEqual([]);
});

test('로그인한 레이스: 완주 기록이 계정에 남고 새로고침 뒤 기록 화면에 남는다', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 800, height: 450 });
  // 기록은 계정에만 남는다(로그인 전 레이스는 남지 않는다 — 계정 기록 설계 4절). 시험 계정은 끝나면 지운다.
  await signUp(page);
  try {
    const sent = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/race' && r.request().method() === 'POST', { timeout: 220_000 });
    await page.goto('/play/?laps=1&ai=0&autopilot=1&timescale=8&quality=low');
    await expect(page.locator('.hud-results')).toBeVisible({ timeout: 200_000 });
    await expect(page.getByRole('button', { name: /다시 시작/ })).toBeVisible();
    expect((await sent).status()).toBe(200);
    await page.goto('/play/?quality=low');
    await expect(page.locator('.mn-title')).toBeVisible();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: '기록', exact: true }).click();
    await expect(page.locator('.mn-record__v').first()).not.toHaveText('--:--.---');
  } finally {
    await dropAccount(page);
  }
});

test('주소로 여는 계정 화면(screen=account — 랜딩의 로그인 단추)은 메인 위에, 로그인 전 주소 기록 도전(mode=challenge)은 로그인 문부터 — Esc는 메인', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const card = page.getByRole('group', { name: '계정 만들기' });
  const login = page.getByRole('group', { name: '로그인', exact: true });
  const mainItem = page.getByRole('button', { name: '기록 도전', exact: true });
  // screen=account: 타이틀 없이 계정 카드 — 이 기기가 처음이어도 로그인 탭(다른 PC에서 온 사람이 누른다), 까닭 줄 없음.
  await page.goto('/play/?screen=account&quality=low&perfcheck=0');
  await expect(login).toBeVisible();
  await expect(login.locator('.ol-card__reason')).toBeHidden();
  await expect(page.locator('.mn-title')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(mainItem).toBeVisible();
  // mode=challenge(자동 주행 아님) + 로그인 전: 바로 달리지 않고 메뉴의 계정 카드(까닭 줄 — 기록 도전).
  await page.goto('/play/?mode=challenge&quality=low&perfcheck=0');
  await expect(card).toBeVisible();
  await expect(card.locator('.ol-card__reason')).toHaveText(LOGIN_REASON.challenge);
  await expect(page.locator('.hud-lap')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(mainItem).toBeVisible();
  expect(errors).toEqual([]);
});

test('screen=account로 왔는데 이 PC에 로그인 기억만 남고 서버 로그인이 풀렸으면(다른 PC에서 계정을 지움 등) 첫 받기가 로그아웃시킨 뒤 계정 화면(로그인 탭)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // 쿠키 없이 기억만: 게임은 기억을 보고 메인을 열고, 「내 기록」 받기가 401로 로그아웃시킨다.
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [ACCOUNT_KEY, JSON.stringify({ nickname: '지운계정', id: 999_999 })] as const);
  const signedOut = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/records' && r.status() === 401);
  await page.goto('/play/?screen=account&quality=low&perfcheck=0');
  await signedOut;
  const login = page.getByRole('group', { name: '로그인', exact: true });
  await expect(login).toBeVisible();
  await expect(page.locator('.mn-title')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '기록 도전', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('타이틀 로고(ALL OUT GT 그림)를 받아 다 보이게 나타난다 @smoke', async ({ page }) => {
  await page.goto('/play/?quality=low');
  const logo = page.locator('.mn-title__logo');
  await expect(logo).toHaveAttribute('aria-label', 'ALL OUT GT');
  await expect(logo).toHaveClass(/is-in/);
  await expect.poll(() => logo.evaluate((el) => getComputedStyle(el).opacity), { timeout: 5000 }).toBe('1');
  expect(await logo.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});
