import { expect, test, type Page } from '@playwright/test';
import { LOGIN_REASON } from '../src/ui/online/accountModel';
import { accountKey } from '../src/save/accountKeys';
import { PASSWORD, dropAccount, freshNickname, signUp } from './account';

/**
 * 기록 도전(설계 docs/plans/2026-12-05-time-trial-design.md 2절 — 화면 문구는 거기가 기준).
 * 자동 주행·8배속으로 한 바퀴(약 56초 → 7초 남짓). 새 컨텍스트라 저장소가 비어 첫 판이 「첫 기록」이다.
 * 기록 도전은 로그인해야 한다(로그인 문 — 계정 기록 설계 4절). 로그인 전 자동 주행만 저장하지 않는 메모리 사본으로 바로 달린다 — 메뉴로 가는 시험과
 * 저장소의 계정 사본까지 보는 시험은 먼저 계정을 만든다(미리보기 서버의 /api, 끝나면 지운다 — e2e/account.ts).
 * 「차 상태는 SoloRun.tick만 바꾼다」(조작 기록으로 다시 달리기)는 배포 빌드에서는 볼 수 없어(자동 주행 판은 조작을 남기지 않는다)
 * src/app/challengeReplay.browser.slow.test.ts가 본다.
 */
const DIRECT = '/play/?mode=challenge&autopilot=1&timescale=8&quality=low&perfcheck=0&tod=day&weather=clear';
/** 메뉴로 시작(주소에 레이스 파라미터 없음). */
const MENU = '/play/?quality=low&perfcheck=0';

/** 이 시험이 서버에 계정을 만들었다(가입 답이 200이면 바로 적는다) — afterEach가 지운다(그 계정의 기록도 같이). */
let signedUp = false;

test.afterEach(async ({ page }) => {
  if (!signedUp) return;
  signedUp = false;
  await dropAccount(page);
});

/** 계정을 만들고 게임이 그 계정으로 로그인한 상태로 열리게 한다(e2e/account.ts). 계정 번호. */
async function member(page: Page): Promise<number> {
  const me = await signUp(page);
  signedUp = true;
  return me.id;
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
}

/** 타이틀 → 메인. */
async function toMain(page: Page): Promise<void> {
  await page.goto(MENU);
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.mn-title')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '기록 도전', exact: true })).toBeVisible();
}

test('첫 판: 타워에 「기록 도전」·「첫 기록」 → 결과 판 「첫 기록」, 안내 줄 「다시 시작」·「트랙·차 바꾸기」 @smoke', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(DIRECT);
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  // 메뉴 없이 바로 달린다. 타워 머리 줄은 「기록 도전」(랩 수 없음), 견줄 기록이 없어 오른쪽에 「첫 기록」.
  await expect(page.locator('.mn')).toBeHidden();
  const tower = page.locator('.hud-lap');
  await expect(tower.locator('.hud-lap__head')).toContainText('기록 도전');
  await expect(tower.locator('.hud-lap__note')).toHaveText('첫 기록');
  await expect(tower.locator('.hud-lap__note')).toBeVisible();
  // 결승: 작은 결과 판(첫 기록) + 메뉴 결과 화면의 조작 안내 줄.
  const result = page.locator('.hud-cr');
  await expect(result).toBeVisible({ timeout: 200_000 });
  await expect(result.locator('.hud-cr__title')).toHaveText('첫 기록');
  await expect(result.locator('.hud-cr__note')).toHaveText('다음 판부터 반투명한 차가 이번 주행 그대로 달립니다');
  const bar = page.locator('.mn-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('다시 시작');
  await expect(bar).toContainText('트랙·차 바꾸기');
  // 결과 화면 ⌫ 한 번 → 로그인 문(계정 카드) 없이 다시 시작(손님은 자동 주행의 다시 시작만 문 없이 — 저장하지 않는 메모리 사본):
  // 메뉴·결과 판이 걷히고 신호등부터, 방금 판이 반투명한 차라 그 안내 카드가 신호등을 붙잡는다.
  await page.keyboard.press('Backspace');
  await expect(result).toBeHidden();
  await expect(page.locator('.mn')).toBeHidden();
  await expect(page.locator('.ol-card')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'grid');
  await expect(page.getByRole('dialog', { name: '기록 도전 안내' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('다시 시작 → 안내 카드 → 반투명한 차와 겨루기 → 주행 중 다시 시작 → 결과 판에서 M → 기록 도전 설정, 계정 사본에 coast:dry 칸', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  const id = await member(page);
  // 시험 스위치 keepinputs=1을 붙여 둔다: 배포 빌드는 그것을 무시해야 한다(아래 5번 — 자동 주행 판의 조작 기록이 비어 있다).
  await page.goto(`${DIRECT}&keepinputs=1`);
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  const phase = page.locator('html');
  const result = page.locator('.hud-cr');
  await expect(result.locator('.hud-cr__title')).toHaveText('첫 기록', { timeout: 200_000 });

  // 2. ⌫ → 반투명한 차가 처음 나오는 판이라 안내 카드가 신호등을 붙잡는다 → Enter → 카운트다운 → 출발.
  await page.keyboard.press('Backspace');
  const card = page.getByRole('dialog', { name: '기록 도전 안내' });
  await expect(card).toBeVisible();
  await expect(card.locator('.hud-ci__lead')).toHaveText('반투명한 차 = 내 최고 기록');
  await expect(result).toBeHidden();
  await expect(phase).toHaveAttribute('data-phase', 'grid');
  // 카드가 떠 있는 동안은 출발하지 않는다(8배속이면 짧은 신호가 0.4초 안에 끝난다).
  await page.waitForTimeout(1500);
  await expect(phase).toHaveAttribute('data-phase', 'grid');
  await page.keyboard.press('Enter');
  await expect(card).toBeHidden();
  await expect(phase).toHaveAttribute('data-phase', 'race');
  // 출발 뒤 타워의 차이 칸이 숫자(같은 길을 도는 자동 주행이라 0 근처 — 부호 셋 다 받는다), 「첫 기록」 메모는 없다.
  const delta = page.locator('.hud-lap .hud-delta');
  await expect(delta).toBeVisible();
  await expect(delta).toHaveText(/^[−+±]\d\.\d\d$/);
  await expect(page.locator('.hud-lap__note')).toBeHidden();
  // 이름표 「내 최고 기록」: 자동 주행은 같은 길이라 겹쳐 15m 안이면 숨는다 — 보이는 자리·크기는 단위 시험(GhostTag.test.ts)이 본다.
  await expect(page.locator('.hud-ghost__tag')).toHaveText('내 최고 기록');

  // 3. 주행 중 ⌫ → 신호등부터 다시(짧은 신호 — 3초 안에 출발). 8배속이라 신호 단계가 짧아 단계 바뀜을 페이지 안에서 적어 둔다.
  await expect(phase).toHaveAttribute('data-phase', 'race');
  const pressedAt = await page.evaluate(() => {
    const w = window as unknown as { __phases: { p: string; t: number }[] };
    w.__phases = [];
    new MutationObserver(() => w.__phases.push({ p: document.documentElement.dataset.phase ?? '', t: performance.now() })).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-phase'],
    });
    return performance.now();
  });
  await page.keyboard.press('Backspace');
  const phases = () => page.evaluate(() => (window as unknown as { __phases: { p: string; t: number }[] }).__phases);
  await expect.poll(async () => (await phases()).map((x) => x.p).slice(0, 2), { timeout: 3000 }).toEqual(['grid', 'race']);
  const go = (await phases())[1]!;
  expect(go.t - pressedAt).toBeLessThan(3000);
  // 다시 시작한 판은 안내 카드 없이(이미 봤다) 곧바로 달린다.
  await expect(card).toBeHidden();

  // 4. 결과 판에서 M → 트랙·차 바꾸기(기록 도전 설정), 목표 줄은 「목표」 + 방금 세운 기록(이름표와 시각은 칸이 나뉘어 줄바꿈으로 읽힌다).
  await expect(result).toBeVisible({ timeout: 200_000 });
  await page.keyboard.press('KeyM');
  await expect(page.locator('.mn-head')).toHaveText('기록 도전');
  await expect(page.locator('.mn-setup__goal')).toHaveText(/^목표\s+\d+:\d\d\.\d{3}/, { useInnerText: true });

  // 5. 그 계정의 기록 도전 사본(메인 저장과 나눈 키)에 해안 코스 · 마른 노면 칸.
  const slot = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}')?.slots?.['coast:dry'], accountKey(id, 'ghosts'));
  expect(slot?.best?.trackId).toBe('coast');
  expect(slot?.best?.surface).toBe('dry');
  expect(slot?.best?.lapMs).toBeGreaterThan(30_000);
  // 배포 빌드는 주소의 keepinputs=1을 무시한다: 자동 주행 판은 조작 기록을 남기지 않는다(스위치는 개발·시험 빌드에서만).
  expect(slot?.best?.inputs).toBe('');
  expect(errors).toEqual([]);
});

test('로그인 전 메인 → 「기록 도전」 → 계정 카드(까닭 한 줄) → 계정 만들기 → 기록 도전 설정 → 출발하면 기록 도전 카운트다운(타워 「기록 도전」·「첫 기록」)', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  const nick = await freshNickname(page);
  await toMain(page);
  await page.getByRole('button', { name: '기록 도전', exact: true }).click();
  // 로그인 문: 계정 카드(이 기기에서 처음이라 계정 만들기 탭) 맨 위에 까닭 한 줄.
  const card = page.getByRole('group', { name: '계정 만들기' });
  await expect(card).toBeVisible();
  await expect(card.locator('.ol-card__reason')).toHaveText(LOGIN_REASON.challenge);
  await page.keyboard.type(nick);
  await expect(card.locator('.ol-field--nick .ol-hint')).toHaveText('사용할 수 있는 닉네임입니다');
  await page.keyboard.press('Enter');
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await page.keyboard.type(PASSWORD);
  const signup = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/signup' && r.request().method() === 'POST', { timeout: 10_000 });
  await page.keyboard.press('Enter');
  expect((await signup).status(), '429면 가입 한도(주소당 한 시간 30번) — 4173 미리보기를 다시 켠다').toBe(200);
  signedUp = true;
  // 가입하면 가려던 기록 도전 설정으로(계정 카드는 이력에 없다).
  await expect(card).toBeHidden();
  await expect(page.locator('.mn-head')).toHaveText('기록 도전');
  await expect(page.locator('.mn-setup__goal-v')).toHaveText('이번 주행이 첫 기록이 됩니다');
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await expect(page.locator('.mn')).toBeHidden();
  // 시네마틱 없이 신호등부터(기록 도전), 첫 판이라 안내 카드 없음.
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'grid');
  await expect(page.locator('.hud-lights')).toBeVisible();
  await expect(page.getByRole('dialog', { name: '기록 도전 안내' })).toBeHidden();
  await expect(page.locator('.hud-lap__head')).toContainText('기록 도전');
  await expect(page.locator('.hud-lap__note')).toHaveText('첫 기록');
  expect(errors).toEqual([]);
});

test('기록 화면의 「기록 도전」 줄에서 Enter → 그 트랙의 기록 도전 설정', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await member(page);
  await toMain(page);
  await page.getByRole('button', { name: '기록', exact: true }).click();
  await expect(page.locator('.mn-head')).toHaveText('기록');
  // ↓로 네오 시티 서킷(2번)의 기록 도전 줄까지(줄 이름은 「트랙 기록 도전 — 노면별 기록」).
  const row = page.getByRole('button', { name: /^네오 시티 서킷 기록 도전/ });
  for (let i = 0; i < 8 && !(await row.evaluate((el) => el.classList.contains('is-focus'))); i++) await page.keyboard.press('ArrowDown');
  await expect(row).toHaveClass(/is-focus/);
  // 조작 안내 줄의 Enter 칸도 「기록 도전」으로 바뀐다.
  await expect(page.locator('.mn-bar')).toContainText('기록 도전');
  await page.keyboard.press('Enter');
  await expect(page.locator('.mn-head')).toHaveText('기록 도전');
  await expect(page.getByRole('radio', { name: '네오 시티 서킷' })).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
});
