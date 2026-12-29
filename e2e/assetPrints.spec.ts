import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { watchErrors } from './fixture';

/**
 * 받는 자료의 주소(site/assetPrints.ts · src/core/assetUrl.ts)를 실제 흐름에서 본다: 파일마다 주소가 하나이고 그 파일의 지문이 붙어 있다.
 * 하나라도 지문이 없으면 다시 올 때마다 되묻고, 두 주소로 부르면 두 번 받고, 지문이 틀리면 고친 그림이 1년 동안 바뀌지 않는다.
 */

/** 페이지가 부른 public의 자료: 파일 → 부른 주소들(이름에 해시가 붙은 묶음은 public에 없어 빠진다). */
function watchFiles(page: Page): Map<string, Set<string>> {
  const asked = new Map<string, Set<string>>();
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!/^\/(assets|site)\//.test(u.pathname) || !existsSync(`public${u.pathname}`)) return;
    asked.set(u.pathname, (asked.get(u.pathname) ?? new Set()).add(u.pathname + u.search));
  });
  return asked;
}

function expectStamped(asked: Map<string, Set<string>>): void {
  for (const [file, urls] of asked) {
    const print = createHash('sha256').update(readFileSync(`dist${file}`)).digest('base64url').slice(0, 6);
    expect([...urls], file).toEqual([`${file}?v=${print}`]);
  }
}

test('랜딩에서 이어받아 타이틀까지: 자료마다 주소가 하나이고 제 지문이 붙는다 — 랜딩이 받아 둔 차와 사진을 게임이 그대로 쓴다', async ({ page }) => {
  const errors = watchErrors(page);
  const asked = watchFiles(page);
  await page.goto('/');
  // 시작 버튼에 손이 머물면(200ms) 첫 화면의 차를 미리 받는다.
  await page.locator('[data-hero-cta]').hover();
  await expect(page.locator('link[rel="prefetch"][href*="/assets/cars/"]')).toHaveCount(1);
  await page.locator('[data-hero-cta]').click();
  await expect(page.locator('.mn-title')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('#boot-art')).toBeHidden({ timeout: 30_000 });
  expect(asked.size).toBeGreaterThan(100);
  expectStamped(asked);
  expect(errors).toEqual([]);
});

for (const track of ['coast', 'alpine', 'canyon', 'city']) {
  test(`${track}: 달리기까지 받는 자료 모두(워커가 푸는 땅과 산 · 상대 차 · 표지판)`, async ({ page }) => {
    const errors = watchErrors(page);
    const asked = watchFiles(page);
    await page.goto(`/play/?track=${track}&cine=0&autopilot=1&tod=sunset&weather=clear`);
    await expect(page.locator('html')).toHaveAttribute('data-phase', 'race', { timeout: 60_000 });
    expect(asked.size).toBeGreaterThan(50);
    expectStamped(asked);
    expect(errors).toEqual([]);
  });
}
