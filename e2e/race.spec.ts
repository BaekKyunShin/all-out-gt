import { expect, test, type Page } from '@playwright/test';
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
  await page.goto('/play/?laps=1&ai=7&seed=7&autopilot=1&timescale=8&quality=low&tod=day&weather=clear');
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

/** 게임이 만드는 소리 문맥을 모아 두고 혼자 달리는 판을 연다. */
async function raceWithSound(page: Page, more = ''): Promise<void> {
  await page.addInitScript(() => {
    const made: AudioContext[] = ((window as unknown as { __sound: AudioContext[] }).__sound = []);
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor(options?: AudioContextOptions) {
        super(options);
        made.push(this);
      }
    };
    // 스피커로 나가는 신호를 옆에서 잰다.
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...to: unknown[]) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, ...to: unknown[]) {
      if (to[0] instanceof AudioDestinationNode) {
        const tap = this.context.createAnalyser();
        connect.call(this, tap);
        (window as unknown as { __tap: AnalyserNode }).__tap = tap;
      }
      return connect.call(this, ...to);
    } as typeof AudioNode.prototype.connect;
  });
  await page.goto(`/play/?laps=1&ai=0&quality=low&cine=0&tod=day&weather=clear${more}`);
  await expect(page.locator('html')).toHaveAttribute('data-phase', /grid|race/);
}

/** 0.3초 동안 흐른 소리(초). 멈춰 있으면 0. */
const soundRuns = (page: Page): Promise<number> =>
  page.evaluate(async () => {
    const sound = (window as unknown as { __sound: AudioContext[] }).__sound[0];
    const from = sound?.currentTime ?? 0;
    await new Promise((done) => setTimeout(done, 300));
    return (sound?.currentTime ?? 0) - from;
  });

// 누를 때마다 소리를 켜는 일(브라우저는 누름 안에서만 소리를 풀어 준다)이 멈춰 둔 소리까지 되살렸다(2026-12-27, 크롬은 Esc 그 한 번에).
test('일시정지하면 소리가 멈추고, 멈춰 둔 동안에는 키를 누르거나 클릭해도 다시 나지 않는다. 계속하면 이어진다 @smoke', async ({ page }) => {
  await raceWithSound(page);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => soundRuns(page)).toBeGreaterThan(0.1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.mn')).toHaveAttribute('data-screen', 'pause');
  await expect.poll(() => soundRuns(page)).toBe(0);
  await page.keyboard.press('ArrowDown');
  await page.locator('.mn-pause').click({ position: { x: 3, y: 3 } });
  await page.waitForTimeout(300);
  expect(await soundRuns(page)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.mn')).toBeHidden();
  await expect.poll(() => soundRuns(page)).toBeGreaterThan(0.1);
});

test('처음 누른 키가 일시정지여도 소리는 계속할 때 난다 @smoke', async ({ page }) => {
  await raceWithSound(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.mn')).toHaveAttribute('data-screen', 'pause');
  await page.waitForTimeout(500);
  expect(await soundRuns(page)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.mn')).toBeHidden();
  await expect.poll(() => soundRuns(page)).toBeGreaterThan(0.1);
});

test('일시정지에서 마우스로 다시 시작해도 신호등부터 소리가 난다 @smoke', async ({ page }) => {
  await raceWithSound(page);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => soundRuns(page)).toBeGreaterThan(0.1);
  await page.keyboard.press('Escape');
  await expect.poll(() => soundRuns(page)).toBe(0);
  // 마우스는 누름(pointerdown)이 먼저 오고 그때는 아직 멈춰 있다. 그 뒤로 아무것도 누르지 않는다.
  const again = page.locator('.mn .k-f', { hasText: '다시 시작' });
  await again.click();
  await expect(again).toContainText('한 번 더');
  await again.click();
  await expect(page.locator('.mn')).toBeHidden();
  await expect.poll(() => soundRuns(page)).toBeGreaterThan(0.1);
});

test('멈추자마자 이어도 소리가 이어진다(사파리 · 파이어폭스는 멈춤을 조금 뒤에 적는다) @smoke', async ({ page }) => {
  await raceWithSound(page);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => soundRuns(page)).toBeGreaterThan(0.1);
  // 한 작업 안에서 두 번: 브라우저가 멈춤을 처리하기 전에 잇는다.
  await page.evaluate(() => {
    for (let k = 0; k < 2; k++) for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { code: 'Escape', key: 'Escape', bubbles: true }));
  });
  await expect(page.locator('.mn')).toBeHidden();
  await page.waitForTimeout(300);
  expect(await soundRuns(page)).toBeGreaterThan(0.1);
});

/** 0.5초 동안 스피커로 나간 가장 큰 소리(2048샘플 RMS). 멈춰 있으면 0. */
const loudest = (page: Page): Promise<number> =>
  page.evaluate(async () => {
    const tap = (window as unknown as { __tap?: AnalyserNode }).__tap;
    const wave = new Float32Array(2048);
    let top = 0;
    for (let k = 0; k < 10; k++) {
      await new Promise((done) => setTimeout(done, 50));
      if (tap?.context.state !== 'running') continue;
      tap.getFloatTimeDomainData(wave);
      top = Math.max(top, Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length));
    }
    return top;
  });

test('달리다 메뉴로 나가면 조용하다: 엔진 소리가 남지 않고, 다음 판에서 다시 난다 @smoke', async ({ page }) => {
  await raceWithSound(page);
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'race', { timeout: 30_000 });
  await page.keyboard.down('ArrowUp');
  await expect.poll(() => loudest(page)).toBeGreaterThan(0.005);
  await page.keyboard.up('ArrowUp');
  await page.keyboard.press('Escape');
  const menu = page.locator('.mn');
  await expect(menu).toHaveAttribute('data-screen', 'pause');
  await page.keyboard.press('ArrowUp'); // 맨 아래 「메뉴로」
  await expect(menu.locator('.k-f.is-focus')).toContainText('메뉴로');
  await page.keyboard.press('Enter');
  await expect(menu.locator('.k-f.is-focus')).toContainText('한 번 더');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveAttribute('data-screen', 'main');
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(300);
  expect(await loudest(page)).toBeLessThan(1e-4);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveAttribute('data-screen', 'setup');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-phase', /intro|grid/, { timeout: 30_000 });
  await expect.poll(() => loudest(page), { timeout: 20_000 }).toBeGreaterThan(0.001);
});

test('완주한 뒤: 결과표를 띄운 채 탭을 가리면 소리가 끊기고, 메뉴로 가면 조용하다 @smoke', async ({ page }) => {
  await raceWithSound(page, '&autopilot=1&timescale=8');
  await page.keyboard.press('KeyH'); // 첫 누름이 소리를 켠다
  await expect(page.locator('.hud-results')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => loudest(page)).toBeGreaterThan(0.001);
  // 가린 탭은 그리지 않아 소리도 갱신되지 않는다: 두면 마지막 엔진 소리가 다른 탭을 보는 동안 이어진다.
  const see = (state: 'hidden' | 'visible'): Promise<void> =>
    page.evaluate((to) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => to });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await see('hidden');
  await page.waitForTimeout(300);
  expect(await loudest(page)).toBeLessThan(1e-4);
  await see('visible');
  await expect.poll(() => loudest(page)).toBeGreaterThan(0.001);
  await page.keyboard.press('Escape');
  await expect(page.locator('.mn')).toHaveAttribute('data-screen', 'main');
  await page.waitForTimeout(600);
  expect(await loudest(page)).toBeLessThan(1e-4);
});
