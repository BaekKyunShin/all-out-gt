import { expect, test } from '@playwright/test';

test('AI 상대와 1랩 레이스를 끝까지 치르고 결과표가 뜬다(자동 운전·8배속)', async ({ page }) => {
  test.setTimeout(240_000);
  // 소프트웨어 렌더링(헤드리스)에서도 빨리 돌도록 작은 화면·낮은 품질.
  await page.setViewportSize({ width: 800, height: 450 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/play/?laps=1&ai=7&autopilot=1&timescale=8&quality=low&tod=day&weather=clear');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  // (출발 신호등은 8배속에서 순식간에 지나가므로 정상 속도인 menu.spec에서 확인한다)
  // 결과표(완주) — 1랩 ≈ 90초 / 8배속
  await expect(page.locator('.hud-results')).toBeVisible({ timeout: 200_000 });
  const rows = page.locator('.hud-results__row');
  await expect(rows).toHaveCount(8);
  await expect(page.locator('.hud-results__row.is-player')).toHaveCount(1);
  expect(errors).toEqual([]);
});
