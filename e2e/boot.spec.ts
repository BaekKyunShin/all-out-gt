import { expect, test } from '@playwright/test';

test('게임 페이지가 오류 없이 열린다 @smoke', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/play/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#game-canvas')).toBeVisible();
  expect(errors).toEqual([]);
});

test('hud=0이면 캔버스 위 UI(HUD·조작 안내·메뉴)를 모두 숨기고 장면만 그린다(소개용 게임 화면 캡처)', async ({ page }) => {
  await page.goto('/play/?hud=0&laps=1&ai=0&quality=low&cine=0&perfcheck=0&tod=day&weather=clear');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#game-canvas')).toBeVisible();
  await expect(page.locator('#ui-root')).toBeHidden();
  // 자리·크기는 그대로 둔다(display가 아니라 visibility) — Game이 읽는 화면 크기가 달라지지 않게.
  expect(await page.locator('#ui-root').evaluate((el) => getComputedStyle(el).display)).not.toBe('none');
});
