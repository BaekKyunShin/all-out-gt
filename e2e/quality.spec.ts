import { expect, test, type Page } from '@playwright/test';

/** 타이틀 → 메인 → 레이스 설정. */
async function toSetup(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.mn-title')).toBeVisible();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '싱글 레이스' }).click();
  await expect(page.locator('.mn-head')).toHaveText('레이스 설정');
}

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('apex-overdrive:save')!).settings);

test('느린 PC(흉내): 첫 출발에 품질 안내 → 낮음으로 바꾸고 출발하면 다시 열려 낮음으로 바로 달린다', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/play/?perfcheck=slow');
  await toSetup(page);
  await page.getByRole('button', { name: '출발', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '그래픽 품질' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('이 PC에서는 ‘높음’으로 달리면');
  await dialog.getByRole('button', { name: '낮음으로 바꾸고 출발' }).click();
  // 다시 열리면 메뉴 없이 바로 출발 전 시네마틱.
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro', { timeout: 90_000 });
  await expect(page.locator('.mn')).toBeHidden();
  expect(await saved(page)).toMatchObject({ quality: 'low', qualityCheck: 'answered' });
  // 낮음 품질은 MSAA를 쓰지 않는다(실제로 낮음으로 열렸다).
  await expect.poll(() => page.evaluate(() => (window as unknown as { __apex?: { drs?: { msaa: number } } }).__apex?.drs?.msaa)).toBe(0);
  expect(errors).toEqual([]);
});

test('그대로 출발하면 지금 품질로 달리고, 다시 열어도 묻지 않는다', async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/play/?perfcheck=slow');
  await toSetup(page);
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await page.getByRole('dialog', { name: '그래픽 품질' }).getByRole('button', { name: '그대로 출발' }).click();
  await expect(page.locator('.mn')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro');
  expect(await saved(page)).toMatchObject({ quality: 'high', qualityCheck: 'answered' });
  // 시네마틱 도중 떠나지 않고 창을 닫은 뒤 새로 연다(같은 저장소).
  await page.close();
  const again = await context.newPage();
  await again.setViewportSize({ width: 1280, height: 720 });
  await again.goto('/play/?perfcheck=slow');
  await toSetup(again);
  await again.getByRole('button', { name: '출발', exact: true }).click();
  await expect(again.locator('.mn')).toBeHidden();
  await expect(again.getByRole('dialog')).toHaveCount(0);
});

test('기본 흐름(주소 파라미터 없음): 메뉴에서 재고, 이 PC가 느리지 않으면 묻지 않고 출발한다', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/play/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.mn-title')).toBeVisible();
  type Perf = { meanMs: number; medianMs: number; periodMs: number; seconds: number };
  const perf = () => page.evaluate(() => (window as unknown as { __apex?: { perf?: Perf } }).__apex?.perf);
  // 첫 화면 열기·하늘 사진 미리 받기·상대 차 원본 받기가 끝난 뒤 4초를 모은다(표본기는 4 - 1e-9초에서 끝낸다).
  await expect.poll(async () => (await perf())?.seconds ?? 0, { timeout: 120_000 }).toBeGreaterThanOrEqual(3.99);
  const measured = (await perf())!;
  // 이 시험은 이 맥(빠른 PC, 60Hz)에서만 돈다: 화면 주기를 바로 재고, 느리다고 보지 않아야 한다(요구: 빠른 PC는 아무것도 바뀌지 않는다).
  // 화면 주기는 짧게 잡히면 안 된다(빠른 PC를 느리다고 볼 수 있다). 로딩으로 바쁘면 길게 잡히기도 한다(묻지 않는 쪽, 드묾).
  expect(measured.periodMs).toBeGreaterThan(1000 / 60 - 1.5);
  expect(measured.meanMs).toBeLessThan(1.25 * Math.max(measured.periodMs, 1000 / 60));
  await toSetup(page);
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});
