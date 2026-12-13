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
