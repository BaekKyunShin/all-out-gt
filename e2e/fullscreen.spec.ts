import { expect, test, type Page } from '@playwright/test';

const isFullscreen = (page: Page): Promise<boolean> => page.evaluate(() => document.fullscreenElement !== null);

test('메뉴에서 F로 전체 화면을 켜고 끈다(타이틀은 그대로)', async ({ page }) => {
  await page.goto('/play/?perfcheck=0');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.mn-title')).toBeVisible();
  await expect(page.locator('.mn-bar')).toContainText('F전체 화면');
  await page.keyboard.press('f');
  await expect.poll(() => isFullscreen(page)).toBe(true);
  await page.keyboard.press('f');
  await expect.poll(() => isFullscreen(page)).toBe(false);
  await expect(page.locator('.mn-title')).toBeVisible();
});

test('레이스 중 브라우저가 전체 화면을 끄면(사파리·파이어폭스의 Esc) 일시정지하고, 뒤따라 온 그 Esc로 풀리지 않는다', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/play/?laps=1&ai=0&quality=low&cine=0&tod=day&weather=clear');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.mn')).toBeHidden();
  // F는 레이스 중에도 켜고 끈다(일시정지가 아니다).
  await page.keyboard.press('f');
  await expect.poll(() => isFullscreen(page)).toBe(true);
  await expect(page.locator('.mn')).toBeHidden();
  // 게임의 F가 아닌 길로 끈다 = 브라우저가 끈 것. 끈 직후 같은 Esc가 페이지에 뒤따라 오는 브라우저를 흉내 낸다.
  await page.evaluate(async () => {
    await document.exitFullscreen();
    await new Promise((r) => requestAnimationFrame(r));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
  });
  await expect(page.locator('.mn')).toBeVisible();
  await expect(page.locator('.mn')).toHaveAttribute('data-screen', 'pause');
  await page.waitForTimeout(600);
  await expect(page.locator('.mn')).toHaveAttribute('data-screen', 'pause');
  // 그다음 Esc는 평소대로 계속하기.
  await page.keyboard.press('Escape');
  await expect(page.locator('.mn')).toBeHidden();
  expect(errors).toEqual([]);
});

test('랜딩의 게임 시작 버튼으로 오면(fullscreen=1) 타이틀에서 시작할 때 전체 화면이 켜진다 — 한 번만', async ({ page }) => {
  await page.goto('/play/?fullscreen=1&perfcheck=0');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.mn-title')).toBeVisible();
  expect(await isFullscreen(page)).toBe(false);
  await page.keyboard.press('Enter');
  await expect.poll(() => isFullscreen(page)).toBe(true);
  await expect(page.locator('.mn')).toHaveAttribute('data-screen', 'main');
  // 끄고 타이틀로 돌아와 다시 시작해도 다시 켜지 않는다.
  await page.keyboard.press('f');
  await expect.poll(() => isFullscreen(page)).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.locator('.mn')).toHaveAttribute('data-screen', 'title');
  await page.keyboard.press('Enter');
  await expect(page.locator('.mn')).toHaveAttribute('data-screen', 'main');
  await page.waitForTimeout(300);
  expect(await isFullscreen(page)).toBe(false);
});

test('그냥 /play/로 오면 시작해도 전체 화면을 켜지 않는다', async ({ page }) => {
  await page.goto('/play/?perfcheck=0');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await page.locator('.mn-title').click();
  await expect(page.locator('.mn')).toHaveAttribute('data-screen', 'main');
  await page.waitForTimeout(300);
  expect(await isFullscreen(page)).toBe(false);
});
