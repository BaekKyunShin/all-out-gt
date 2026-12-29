import { existsSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { publicPrints } from '../site/assetPrints';
import { watchErrors } from './fixture';

/**
 * 게임과 랜딩이 받는 자료(그림 · 모델 · 땅)를 실제 흐름에서 본다.
 * - 주소(site/assetPrints.ts · src/core/assetUrl.ts): 파일마다 주소가 하나이고 그 파일의 지문이 붙어 있다. 지문이 없으면 다시 올 때마다 되묻고,
 *   두 주소로 부르면 두 번 받고, 지문이 틀리면 고친 그림이 1년 동안 바뀌지 않는다.
 * - 끊김(src/core/askAgain.ts): 받는 도중 인터넷이 잠깐 끊겨도 스스로 되살아난다. 다시 묻지 않는 자료가 하나라도 있으면 길이 새까맣거나 차가 임시 차로 남는다.
 * 새로 받는 자료를 더하면 여기서 걸린다.
 */

const prints = publicPrints('dist');

/** 페이지가 부른 public의 자료: 파일 → 부른 주소들(이름에 해시가 붙은 묶음과 글꼴은 public에 없어 빠진다). */
function watchFiles(page: Page): Map<string, Set<string>> {
  const asked = new Map<string, Set<string>>();
  page.on('request', (r) => {
    const { pathname, search } = new URL(r.url());
    if (/^\/(assets|site)\//.test(pathname) && existsSync(`public${pathname}`)) asked.set(pathname, (asked.get(pathname) ?? new Set()).add(pathname + search));
  });
  return asked;
}

function expectStamped(asked: Map<string, Set<string>>): void {
  for (const [file, urls] of asked) expect([...urls], file).toEqual([`${file}?v=${prints.get(file.slice(1))}`]);
}

/** 알프스의 산의 빛은 하늘빛 그림(far_sky)을 받은 뒤에야 부른다: 둘 다 처음에 끊으면 한 묶음이 두 번 끊긴 셈이라 뺀다. */
const AFTER = /\/alps\/far_\d_(?:day|sunset|night|snow)\./;

/** 파일마다 처음 lose번의 물음을 끊는다(그 뒤로는 멀쩡하다). 돌려주는 것: 파일 → 물은 횟수. */
async function cutFirst(page: Page, match: RegExp, lose = 1): Promise<Map<string, number>> {
  const asked = new Map<string, number>();
  await page.route(match, (route) => {
    const file = new URL(route.request().url()).pathname;
    if (AFTER.test(file)) return route.continue();
    const n = (asked.get(file) ?? 0) + 1;
    asked.set(file, n);
    return n <= lose ? route.abort('connectionreset') : route.continue();
  });
  return asked;
}

/** 게임이 남긴 경고(「…받지 못했다」 · 「실사 모델을 못 불러와…」)와 오류. 끊긴 요청마다 브라우저가 스스로 적는 줄은 뺀다. */
function complaints(page: Page): string[] {
  const out: string[] = [];
  page.on('pageerror', (e) => out.push(e.message));
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !m.text().startsWith('Failed to load resource')) out.push(m.text());
  });
  return out;
}

test('랜딩에서 이어받아 타이틀까지: 자료마다 주소가 하나이고 제 지문이 붙는다 — 랜딩이 받아 둔 차와 사진을 게임이 그대로 쓴다', async ({ page }) => {
  const errors = watchErrors(page);
  const files = watchFiles(page);
  await page.goto('/');
  // 시작 버튼에 손이 머물면(200ms) 첫 화면의 차를 미리 받는다.
  await page.locator('[data-hero-cta]').hover();
  await expect(page.locator('link[rel="prefetch"][href*="/assets/cars/"]')).toHaveCount(1);
  await page.locator('[data-hero-cta]').click();
  await expect(page.locator('.mn-title')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('#boot-art')).toBeHidden({ timeout: 30_000 });
  expect(files.size).toBeGreaterThan(100);
  expectStamped(files);
  expect(errors).toEqual([]);
});

for (const track of ['coast', 'alpine', 'canyon', 'city']) {
  test(`${track}: 모든 자료가 처음 한 번씩 끊겨도 같은 주소로 다시 받아 제 모습으로 달린다`, async ({ page }) => {
    const said = complaints(page);
    const files = watchFiles(page);
    const asked = await cutFirst(page, /\/assets\/[^?]+\?v=/);
    await page.goto(`/play/?track=${track}&cine=0&autopilot=1&tod=sunset&weather=clear`);
    await expect(page.locator('html')).toHaveAttribute('data-phase', 'race', { timeout: 60_000 });
    // 상대 차는 내 차를 받은 뒤 한 대씩 받는다.
    await expect.poll(() => [...asked].filter(([, n]) => n < 2).map(([file]) => file), { timeout: 30_000 }).toEqual([]);
    expect(asked.size).toBeGreaterThan(50);
    expectStamped(files);
    expect(said).toEqual([]);
  });
}

const MINE = /\/assets\/cars\/lamborghini-aventador-svj\.glb\.z\?v=/;

/** 내 차를 받지 못해 임시 차로 선 타이틀에서 레이스를 시작한다. */
async function startWithout(page: Page, said: readonly string[]): Promise<void> {
  await page.goto('/play/?quality=low&perfcheck=0');
  await expect(page.locator('.mn-title')).toBeVisible();
  await expect.poll(() => said.length).toBe(1);
  expect(said[0]).toContain('실사 모델을 못 불러와 기본 차로 달립니다: lamborghini-aventador-svj');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '싱글 레이스' }).click();
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro', { timeout: 30_000 });
}

test('내 차를 두 번 다 받지 못해 임시 차로 섰으면, 출발할 때 다시 받아 실사 차로 달린다', async ({ page }) => {
  const said = complaints(page);
  const asked = await cutFirst(page, MINE, 2);
  await startWithout(page, said);
  expect([...asked.values()]).toEqual([3]);
  expect(said).toHaveLength(1);
});

test('내 차를 끝내 받지 못하면 임시 차로 달리고, 다음부터는 출발을 늦추지 않는다', async ({ page }) => {
  const said = complaints(page);
  const asked = await cutFirst(page, MINE, Infinity);
  await startWithout(page, said);
  expect([...asked.values()]).toEqual([4]);
  await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'grid');
  await page.keyboard.press('Escape');
  const change = page.getByRole('button', { name: '트랙·차 바꾸기' });
  await change.click();
  await change.click();
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro');
  expect([...asked.values()]).toEqual([4]);
});
