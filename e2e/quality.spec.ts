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

for (const slow of [true, false])
  test(`서둘러 출발한 사람: 다 재기 전에 출발을 누르면 그 자리에서 재 ${slow ? '확실히 느린 PC면 묻는다' : '보고, 빠른 PC는 묻지 않고 출발한다'}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    // 한 장을 다 그릴 때까지 기다리는 자리(한 점 읽기)에서 느린 PC는 0.1초씩 더 걸리고, 빠른 PC는 기다리지 않는다(같이 도는 다른 일에 흔들리지 않게).
    // PC가 붐벼 화면 주기를 30Hz로 잘못 재면 0.067초부터 느린 것으로 보므로(qualityAdvice.ts surelySlow) 그보다 넉넉히 길게.
    await page.addInitScript((waitMs) => {
      const { prototype } = WebGL2RenderingContext, read = prototype.readPixels as (...a: unknown[]) => void;
      prototype.readPixels = function (this: WebGL2RenderingContext, ...a: unknown[]) {
        if (a[2] !== 1 || a[3] !== 1) return read.apply(this, a);
        for (const until = performance.now() + waitMs; performance.now() < until; );
      } as typeof prototype.readPixels;
    }, slow ? 100 : 0);
    await page.goto('/play/');
    await expect(page.locator('.mn-title')).toBeVisible();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: '싱글 레이스' }).click();
    // 장면이 보이기 시작하면 바로 누른다: 메뉴에서 재기는 아직 끝나지 않았다.
    await expect(page.locator('#boot-art')).toBeHidden({ timeout: 60_000 });
    expect(await page.evaluate(() => (window as unknown as { __apex?: { perf?: unknown } }).__apex?.perf)).toBeUndefined();
    await page.getByRole('button', { name: '출발', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '그래픽 품질' });
    if (slow) await expect(dialog).toContainText('이 PC에서는 ‘높음’으로 달리면');
    else {
      await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro', { timeout: 30_000 });
      await expect(dialog).toHaveCount(0);
    }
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

test('설정에서 품질을 바꾸고 나오면 게임이 저절로 다시 열려 적용되고, 메인의 「설정」으로 돌아온다(전체 화면도 이어진다) — 바꾸지 않았으면 그대로 나온다', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  // 품질을 바꾼 뒤에도 고른 차와 서킷이 이어지는지 보게 기본값과 다른 것을 골라 둔다.
  await page.addInitScript(() => {
    if (localStorage.getItem('apex-overdrive:save')) return;
    const last = { carId: 'mazda-rx7', trackId: 'alpine', timeOfDay: 'day', weather: 'clear', laps: 2, opponents: 3 };
    localStorage.setItem('apex-overdrive:save', JSON.stringify({ version: 4, settings: { quality: 'high', assists: 0, volume: 0, qualityCheck: 'pending' }, last, paints: {}, seen: {} }));
  });
  await page.goto('/play/?perfcheck=0');
  const main = page.locator('.mn[data-screen="main"]'), focused = page.locator('.mn .is-focus');
  const opened = () => page.evaluate(() => performance.timeOrigin);
  const isFullscreen = () => page.evaluate(() => document.fullscreenElement !== null);
  await expect(page.locator('.mn-title')).toBeVisible();
  await page.keyboard.press('f');
  await expect.poll(isFullscreen).toBe(true);
  await page.keyboard.press('Enter');
  const first = await opened();

  // 바꿨다가 되돌려 놓고 나온다: 다시 열지 않는다
  await page.getByRole('button', { name: '설정' }).click();
  await page.getByRole('radio', { name: '낮음' }).click();
  await page.getByRole('radio', { name: '높음' }).click();
  await page.keyboard.press('Escape');
  await expect(main).toBeVisible();
  await page.waitForTimeout(500);
  expect(await opened()).toBe(first);

  await page.getByRole('button', { name: '설정' }).click();
  await page.getByRole('radio', { name: '낮음' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => opened().catch(() => first), { timeout: 30_000 }).not.toBe(first);
  await expect(main).toBeVisible({ timeout: 60_000 });
  await expect(focused).toContainText('설정');
  expect(await saved(page)).toMatchObject({ quality: 'low', qualityCheck: 'answered' });
  await expect(page.locator('html')).toHaveAttribute('data-track', 'alpine');
  await expect(page.locator('.mn-next')).toContainText('RX-7');
  // 전체 화면은 페이지를 다시 열면 풀린다 → 다시 열린 뒤 첫 누름에 되살아난다.
  expect(await isFullscreen()).toBe(false);
  await page.keyboard.press('ArrowUp');
  await expect.poll(isFullscreen).toBe(true);
  // 실제로 낮음으로 열렸다(낮음은 MSAA를 쓰지 않는다).
  await page.getByRole('button', { name: '싱글 레이스' }).click();
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro', { timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __apex?: { drs?: { msaa: number } } }).__apex?.drs?.msaa)).toBe(0);
  expect(errors).toEqual([]);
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
