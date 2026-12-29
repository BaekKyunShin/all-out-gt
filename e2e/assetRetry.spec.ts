import { expect, test, type Page } from '@playwright/test';

/**
 * 받는 도중 인터넷이 잠깐 끊긴 사람: 파일마다 처음 물음을 끊어 놓고(그 뒤로는 멀쩡하다) 게임이 스스로 되살아나는지 본다(src/core/askAgain.ts).
 * 다시 묻지 않는 자료가 하나라도 있으면 길이 새까맣거나 차가 임시 차로 남는다 — 새로 받는 자료를 더할 때도 여기서 걸린다.
 */

/** 장면이 받는 자료(글꼴과 코드 묶음은 브라우저가 받는다 — 이름에 해시가 붙어 지문이 없다). */
const ASSET = /\/assets\/[^?]+\?v=/;
/** 알프스의 산의 빛은 하늘빛 그림(far_sky)을 받은 뒤에야 부른다: 둘 다 처음에 끊으면 한 묶음이 두 번 끊긴 셈이라 뺀다. */
const AFTER = /\/alps\/far_\d_(?:day|sunset|night|snow)\./;

/** 파일마다 처음 lose번의 물음을 끊는다. 돌려주는 것: 파일 → 물은 횟수. */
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

for (const track of ['coast', 'alpine', 'canyon', 'city']) {
  test(`${track}: 모든 자료가 처음 한 번씩 끊겨도 다시 받아 제 모습으로 달린다`, async ({ page }) => {
    const said = complaints(page);
    const asked = await cutFirst(page, ASSET);
    await page.goto(`/play/?track=${track}&cine=0&autopilot=1&tod=sunset&weather=clear`);
    await expect(page.locator('html')).toHaveAttribute('data-phase', 'race', { timeout: 60_000 });
    // 상대 차는 내 차를 받은 뒤 한 대씩 받는다.
    await expect.poll(() => [...asked].filter(([, n]) => n < 2).map(([file]) => file), { timeout: 30_000 }).toEqual([]);
    expect(asked.size).toBeGreaterThan(50);
    expect(said).toEqual([]);
  });
}

test('내 차를 두 번 다 받지 못해 임시 차로 섰으면, 출발할 때 다시 받아 실사 차로 달린다', async ({ page }) => {
  const said = complaints(page);
  const asked = await cutFirst(page, /\/assets\/cars\/lamborghini-aventador-svj\.glb\.z\?v=/, 2);
  await page.goto('/play/?quality=low&perfcheck=0');
  await expect(page.locator('.mn-title')).toBeVisible();
  await expect.poll(() => said.length).toBe(1);
  expect(said[0]).toContain('실사 모델을 못 불러와 기본 차로 달립니다: lamborghini-aventador-svj');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '싱글 레이스' }).click();
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro', { timeout: 30_000 });
  expect([...asked.values()]).toEqual([3]);
  expect(said).toHaveLength(1);
});
