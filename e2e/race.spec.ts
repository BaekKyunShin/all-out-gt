import { expect, test } from '@playwright/test';
import { ACCOUNT_KEY } from '../src/online/account';
import { GUEST_RACE_NOTE } from '../src/ui/copy';

test('AI 상대와 1랩 레이스를 끝까지 치르고 결과표가 뜬다(자동 운전·8배속) — 로그인 전이라 기록은 남지 않고 결과표 아래 한 줄 · 「L 로그인」', async ({ page }) => {
  test.setTimeout(240_000);
  // 소프트웨어 렌더링(헤드리스)에서도 빨리 돌도록 작은 화면·낮은 품질.
  await page.setViewportSize({ width: 800, height: 450 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  const api: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) api.push(`${r.method()} ${u.pathname}`);
  });
  await page.goto('/play/?laps=1&ai=7&autopilot=1&timescale=8&quality=low&tod=day&weather=clear');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  // (출발 신호등은 8배속에서 순식간에 지나가므로 정상 속도인 menu.spec에서 확인한다)
  // 결과표(완주) — 1랩 ≈ 90초 / 8배속
  const results = page.locator('.hud-results');
  await expect(results).toBeVisible({ timeout: 200_000 });
  const rows = page.locator('.hud-results__row');
  await expect(rows).toHaveCount(8);
  await expect(page.locator('.hud-results__row.is-player')).toHaveCount(1);

  // 로그인 전 레이스(계정 기록 설계 4절): 결과표 아래 한 줄과 조작 안내 줄의 「L 로그인」. 기록은 어디에도 남지 않는다 —
  // 계정 사본 키(apex-overdrive:acct:*)도, 서버로 보낸 판(POST /api/race)도 없다.
  await expect(page.locator('.hud-results__note')).toHaveText(GUEST_RACE_NOTE);
  const bar = page.locator('.mn-bar');
  await expect(bar).toContainText('메뉴로');
  await expect(bar).toContainText('로그인');
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys.filter((k) => k.startsWith('apex-overdrive:acct:'))).toEqual([]);
  expect(keys).not.toContain(ACCOUNT_KEY);
  // L → 계정 카드(이 기기가 처음이라 계정 만들기 탭 · 맨 위 까닭 줄은 결과표 아래 한 줄). 카드가 떠 있는 동안 결과표는 감추고, Esc면 결과 화면 그대로.
  await page.keyboard.press('KeyL');
  const card = page.locator('.ol-card');
  await expect(card).toHaveAttribute('aria-label', '계정 만들기');
  await expect(card.locator('.ol-card__reason')).toHaveText(GUEST_RACE_NOTE);
  await expect(results).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await expect(results).toBeVisible();
  await expect(bar).toContainText('로그인');
  // 서버로 보낸 판이 없다 — 결과 화면을 오가는 동안 늦게 나가는 요청까지 보려고 시험 끝에서.
  expect(api.filter((c) => c.endsWith('/api/race'))).toEqual([]);
  expect(errors).toEqual([]);
});
