import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';

const TIMES = ['day', 'sunset', 'night'] as const;
const WEATHERS = ['clear', 'rain', 'fog', 'snow'] as const;

/** 성능 예산(높음 품질, 출발선, 실사 차 8대 기준). 트랙을 주지 않으면 기본(1번) 트랙인 해안 코스. */
const BUDGET = { calls: 650, triangles: 3_000_000 };

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  // 출발 전 시네마틱(cine=0으로 끔) 없이 출발선 추적 카메라 화면을 잰다.
  await page.goto(`/play/?cine=0&seed=7&${query}`);
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  // 몇 프레임 그려 통계가 찰 때까지
  await page.waitForFunction(() => ((window as unknown as { __apex?: { frames: number } }).__apex?.frames ?? 0) > 20, undefined, { timeout: 30_000 });
  return errors;
}

test('도심 서킷이 오류 없이 열리고 성능 예산 안에서 그린다 @smoke', async ({ page }) => {
  const errors = await open(page, 'track=city&tod=sunset&weather=clear');
  const stats = await page.evaluate(() => (window as unknown as { __apex: { calls: number; triangles: number } }).__apex);
  expect(stats.calls).toBeGreaterThan(10);
  expect(stats.calls).toBeLessThan(BUDGET.calls);
  expect(stats.triangles).toBeLessThan(BUDGET.triangles);
  expect(errors).toEqual([]);
});

test('해안 코스(기본)가 오류 없이 열리고 성능 예산 안에서 그린다 @smoke', async ({ page }) => {
  const errors = await open(page, 'tod=sunset&weather=clear');
  await expect(page.locator('html')).toHaveAttribute('data-track', 'coast');
  const stats = await page.evaluate(() => (window as unknown as { __apex: { calls: number; triangles: number } }).__apex);
  expect(stats.calls).toBeGreaterThan(10);
  expect(stats.calls).toBeLessThan(BUDGET.calls);
  expect(stats.triangles).toBeLessThan(BUDGET.triangles);
  expect(errors).toEqual([]);
});

// 사파리는 캔버스 알파가 1 미만인 픽셀을 투명하게 합성한다: 젖은 노면의 반사 표시(음수 알파)가 새면 노면이 페이지 배경색으로 뚫린다.
// 페이지 배경을 눈에 띄는 자홍색으로 바꿔 캔버스 뒤가 비치는 픽셀이 하나도 없는지 본다.
test('비 오는 밤: 캔버스가 불투명해 페이지 배경이 비치지 않는다 @smoke', async ({ page }) => {
  const errors = await open(page, 'tod=night&weather=rain');
  await page.evaluate(() => {
    for (const el of [document.documentElement, document.body]) el.style.background = '#ff00ff';
  });
  await page.waitForTimeout(400);
  const { data, info } = await sharp(await page.screenshot()).raw().toBuffer({ resolveWithObject: true });
  let bleed = 0;
  for (let i = 0; i < data.length; i += info.channels) if (data[i]! > 200 && data[i + 1]! < 60 && data[i + 2]! > 200) bleed++;
  expect(bleed).toBe(0);
  expect(errors).toEqual([]);
});

for (const tod of TIMES) {
  for (const weather of WEATHERS) {
    test(`시간대 ${tod} × 날씨 ${weather}: 오류 없음 + 스크린샷`, async ({ page }, info) => {
      const errors = await open(page, `tod=${tod}&weather=${weather}`);
      await page.waitForTimeout(400);
      await page.screenshot({ path: info.outputPath(`${tod}-${weather}.png`) });
      expect(errors).toEqual([]);
    });
  }
}
