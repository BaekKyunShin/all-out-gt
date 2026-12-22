import { expect, test, type BrowserContext } from '@playwright/test';
import type { RivalAnswer } from '../src/online/types';
import { PICK_CHIP_LABEL, PICK_NOTE } from '../src/ui/copy';
import { formatLapTime } from '../src/ui/hud/format';
import { ORIGIN, dropAfterEach, signUp } from './account';
import { expectEmptyBoard, fixture, submission, watchErrors } from './fixture';

/**
 * 남의 반투명한 차와 겨루기(1-c 설계 docs/plans/2026-12-21-rival-ghost-design.md 2절 — 화면 문구는 거기가 기준).
 * 계정 A가 고정본 한 바퀴를 올려 해안 코스 · 마른 노면 랭킹 1위가 되고, 다른 PC(새 컨텍스트)의 계정 B가 랭킹에서 A 줄을 골라 겨룬다.
 * B는 자동 주행(8배속)이라 판을 올리지 않는다(조작 기록이 없다) — 랭킹에는 늘 A 혼자이고, 결과 판은 A와 견준 줄만 본다.
 * 상대 받기 허용 범위(10위 안 · 내 바로 위 · 내 줄)의 경계는 서버 단위 시험(server/records.test.ts)이 보고, 여기서는 범위 밖이면 빈 답인 것만 본다.
 */
const DIRECT = '/play/?mode=challenge&track=coast&autopilot=1&timescale=8&quality=low&perfcheck=0&tod=day&weather=clear';

/** 시험이 서버에 만든 두 계정(그 기록도 같이)을 그 시험 끝에 지운다 — A는 시험의 page, B는 새 컨텍스트의 page로. */
const createdA = dropAfterEach();
const createdB = dropAfterEach();
/** B의 컨텍스트: 위 훅이 B 계정을 지운 다음에 닫는다(같은 곳의 afterEach는 등록한 차례로 돈다 — 시간 초과로 끊겨도). */
let contextB: BrowserContext | undefined;
test.afterEach(async () => {
  const c = contextB;
  contextB = undefined;
  await c?.close();
});

test('A가 올린 1위 기록 → B가 기록 도전 설정 L → 랭킹 처음 포커스 A 줄(칩 · 안내 줄) Enter → 목표 줄 A → 출발: 이름표 A · 결과 판 A 줄, 범위 밖 닉네임은 빈 답', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await expectEmptyBoard(page);

  // 1) 계정 A: 고정본 한 바퀴(해안 · 마른 노면 · 911)를 올린다 → 빈 순위표의 1위.
  const a = await signUp(page);
  createdA(page);
  const posted = await page.request.post('/api/records', { data: submission, headers: { Origin: ORIGIN } });
  expect(posted.status()).toBe(200);
  expect(await posted.json()).toMatchObject({ lapMs: fixture.lapMs, rank: 1, total: 1 });
  const aTime = formatLapTime(fixture.lapMs);

  // 2) 계정 B: 다른 PC(새 컨텍스트 — 저장소·쿠키 따로)에서 가입하고 로그인한 채로 연다.
  contextB = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1280, height: 720 } });
  const pc = await contextB.newPage();
  const errors = watchErrors(pc);
  const b = await signUp(pc);
  createdB(pc);

  // 자동 주행 첫 판(B의 첫 기록 — 올리지 않는다) → 결과 화면 M → 기록 도전 설정.
  await pc.goto(DIRECT);
  await expect(pc.locator('html')).toHaveAttribute('data-ready', '1');
  const result = pc.locator('.hud-cr');
  await expect(result.locator('.hud-cr__title')).toHaveText('첫 기록', { timeout: 200_000 });
  await pc.keyboard.press('KeyM');
  await expect(pc.locator('.mn-head')).toHaveText('기록 도전');

  // 3) L → 랭킹(해안 · 마른 노면): A 혼자(B는 기록이 없다). 처음 포커스는 1위 A 줄(그 탭에 내 기록이 없으면 1위),
  //    그 줄 끝에 「[Enter] 도전」 칩, 표 아래 고정 안내 한 줄.
  await expect(pc.locator('.mn-bar')).toContainText('랭킹');
  await pc.keyboard.press('KeyL');
  await expect(pc.locator('.mn-head')).toHaveText('랭킹');
  const board = pc.locator('.ol-lb');
  await expect(board).toHaveAttribute('data-state', 'board');
  await expect(board.locator('.ol-lb__head')).toContainText('마른 노면 · 1명');
  await expect(board.locator('.ol-lb__row')).toHaveCount(1);
  await expect(board.locator('.ol-lb__row.is-me')).toHaveCount(0);
  const focused = board.locator('.ol-lb__row.is-focus');
  await expect(focused.locator('.ol-lb__nick')).toHaveText(a.nickname);
  await expect(focused).toHaveAttribute('data-place', '1');
  const chip = focused.locator('.ol-lb__chip');
  await expect(chip).toBeVisible();
  await expect(chip.locator('.k-key')).toHaveText('Enter');
  await expect(chip.locator('.ol-lb__chiplabel')).toHaveText(PICK_CHIP_LABEL);
  await expect(board.locator('.ol-lb__note')).toHaveText(PICK_NOTE);

  // Enter → 그 줄의 상대 받기(조작 기록까지 — 서버가 다시 달린 고정본 그대로) + 그 코스의 기록 도전 설정.
  const rivalAsked = pc.waitForResponse((r) => {
    const u = new URL(r.url());
    return u.pathname === '/api/board' && u.searchParams.get('rival') === a.nickname;
  }, { timeout: 10_000 });
  await pc.keyboard.press('Enter');
  const rivalRes = await rivalAsked;
  expect(rivalRes.status()).toBe(200);
  expect((await rivalRes.json()) as RivalAnswer).toEqual({
    rival: { nickname: a.nickname, rank: 1, carId: fixture.carId, assists: fixture.assists, lapMs: fixture.lapMs, inputs: fixture.inputs },
  });

  // 4) 기록 도전 설정 목표 줄: A의 시각(흰색 — 상대 기록) + 「A · 911 GT3 RS」.
  await expect(pc.locator('.mn-head')).toHaveText('기록 도전');
  const goal = pc.locator('.mn-setup__goal');
  await expect(goal.locator('.mn-setup__goal-who')).toHaveText(a.nickname);
  await expect(goal.locator('.mn-setup__goal-v')).toHaveText(aTime);
  await expect(goal.locator('.mn-setup__goal-v')).toHaveClass(/is-theirs/);
  await expect(goal).toContainText('911 GT3 RS');

  // 5) 출발(자동 주행 그대로): 상대 판이라 처음 안내 카드는 없다. 반투명한 차 이름표와 타워 아래 줄 이름이 A.
  await pc.getByRole('button', { name: '출발', exact: true }).click();
  await expect(pc.locator('.mn')).toBeHidden();
  await expect(pc.locator('html')).toHaveAttribute('data-phase', 'race', { timeout: 15_000 });
  await expect(pc.getByRole('dialog', { name: '기록 도전 안내' })).toBeHidden();
  await expect(pc.locator('.hud-ghost__tag')).toHaveText(a.nickname);
  await expect(pc.locator('.hud-lap__split.is-best .hud-k')).toHaveText(a.nickname);

  // 6) 결과 판: 상대와 견준 판(종류 rival…)이고 A 줄(닉네임 · A의 시각).
  await expect(result).toBeVisible({ timeout: 200_000 });
  await expect(result).toHaveAttribute('data-kind', /^rival/);
  const aRow = result.locator('.hud-cr__row.is-name');
  await expect(aRow.locator('.hud-cr__k')).toHaveText(a.nickname);
  await expect(aRow.locator('.hud-cr__v')).toHaveText(aTime);

  // 7) 랭킹에 보이지 않는 닉네임은 빈 답: A가 없는 등급 탭(911은 A 등급 — S 탭은 비었다) · 기록이 없는 B 자신.
  for (const q of [`rival=${a.nickname}&class=S`, `rival=${b.nickname}`]) {
    const res = await pc.request.get(`/api/board?track=${fixture.trackId}&surface=${fixture.surface}&${q}`);
    expect(res.status(), q).toBe(200);
    expect(await res.json(), q).toEqual({});
  }
  expect(errors).toEqual([]);
});
