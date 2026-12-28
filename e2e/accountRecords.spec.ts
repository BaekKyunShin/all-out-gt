import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { runnerImport } from 'vite';
import type { Board, MyRecordsAnswer, RaceResult } from '../src/online/types';
import { accountKey } from '../src/save/accountKeys';
import { formatLapTime } from '../src/ui/hud/format';
import { LOGIN_REASON } from '../src/ui/online/accountModel';
import { ORIGIN, PASSWORD, dropAfterEach, signUp } from './account';
import { apiPost, expectEmptyBoard, fixture, submission, toMain, watchErrors } from './fixture';
import type * as KeyboardLap from './keyboardLap';

/**
 * 계정 기록(로그인해야 기록이 남고 원본은 서버 — GET /api/records(랩만) · 코스 최고 GET /api/records?track=&surface=(반투명한 차 조작 기록) ·
 * POST /api/race · 기록 도전은 POST /api/records, PC엔 계정별 사본).
 * 미리보기 서버(4173)의 /api는 켤 때마다 빈 메모리 DB: 시험이 만든 계정은 afterEach가 지운다(그 계정의 기록도 같이 — 같은 서버를 쓰는
 * 랭킹 시험의 「빈 순위표」 전제가 흔들리지 않게). 가입은 한 시간에 접속 주소당 30번(미리보기는 모든 요청이 한 주소)이라 시험마다 계정 하나.
 * 로그인 전 레이스(기록이 남지 않는다 · 결과표 아래 한 줄 · L 로그인)는 race.spec.ts, 랜딩의 내 기록 카드는 site.spec.ts가 본다.
 */

/** 시험이 서버에 만든 계정(그 기록도 같이)을 그 시험 끝에 지운다 — 가입한 페이지의 로그인 쿠키로. */
const created = dropAfterEach();

/** 메인 → 내 기록 → 받은 기록지(빈 막대가 걷히고 해안 코스 칸에 레이스 최고 랩·기록 도전 고정본 시각). 기록지의 글자(innerText). */
async function recordSheet(page: Page, raceBest: string): Promise<string> {
  await page.getByRole('button', { name: '내 기록', exact: true }).click();
  await expect(page.locator('.mn-head')).toHaveText('내 기록');
  const list = page.locator('.mn-rec__list');
  await expect(list).not.toHaveAttribute('aria-busy', 'true');
  const coast = page.getByRole('region', { name: '크레센트 베이 서킷 최고 랩' });
  await expect(coast.locator('.mn-record__v')).toHaveText(raceBest);
  await expect(page.getByRole('button', { name: /^크레센트 베이 서킷 기록 도전/ })).toContainText(formatLapTime(fixture.lapMs));
  return page.locator('.mn-rec__sheet').innerText();
}

test('가입한 PC에서 기록 도전(고정본 올리기)·레이스 1랩 → 저장소가 빈 다른 PC에서 「기록 도전」 → 로그인 → 기록 도전 설정·기록 화면 그대로 → 출발하면 그 코스 조작 기록을 한 번 받아 되살린 반투명한 차', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expectEmptyBoard(page);
  const me = await signUp(page);
  created(page);

  // 1) 첫 PC: 기록 도전 한 바퀴는 고정본 조작을 올린다(서버가 다시 달려 받는다 — 게임의 자동 주행 판은 조작 기록이 없어 올라가지 않는다).
  const posted = await page.request.post('/api/records', { data: submission, headers: { Origin: ORIGIN } });
  expect(posted.status()).toBe(200);
  expect(await posted.json()).toMatchObject({ lapMs: fixture.lapMs, rank: 1 });
  // 레이스 1랩(자동 주행 · 8배속 · 상대 없음 = 우승): 로그인했으니 결승하면 판을 서버에 보낸다.
  const sent = apiPost(page, 'race', 220_000);
  await page.goto('/play/?laps=1&ai=0&autopilot=1&timescale=8&quality=low&perfcheck=0&tod=day&weather=clear&track=coast');
  await expect(page.locator('.hud-results')).toBeVisible({ timeout: 200_000 });
  const race = await sent;
  expect(race.status()).toBe(200);
  const raceBody = race.request().postDataJSON() as RaceResult;
  expect(raceBody).toMatchObject({ trackId: 'coast', won: true });
  expect(raceBody.bestLapMs).toBeGreaterThan(30_000);
  const raceBest = formatLapTime(raceBody.bestLapMs!);
  // 로그인한 레이스: 결과표 아래 손님 한 줄도, 「L 로그인」도 없다.
  await expect(page.locator('.hud-results__note')).toHaveCount(0);
  await expect(page.locator('.mn-bar')).toContainText('메뉴로');
  await expect(page.locator('.mn-bar')).not.toContainText('로그인');
  // 이 PC의 기록 화면(서버 「내 기록」 + 이 PC가 보낸 판).
  await page.locator('.hud-results .hud-acts__btn', { hasText: '메뉴로' }).click();
  await expect(page.getByRole('button', { name: '내 기록', exact: true })).toBeVisible();
  const sheetA = await recordSheet(page, raceBest);
  expect(errors).toEqual([]);

  // 2) 다른 PC: 새 브라우저 컨텍스트(저장소·쿠키 없음).
  const other = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1280, height: 720 } });
  try {
    const pc = await other.newPage();
    const errorsB = watchErrors(pc);
    // 이 PC의 「내 기록」 GET 주소 조건들(랩만 받는 것 '' · 코스 최고 '?track=&surface=')과 코스 최고 답의 상태
    const asked: string[] = [];
    const courseStatus: number[] = [];
    const isRecordsGet = (url: string, method: string): boolean => new URL(url).pathname === '/api/records' && method === 'GET';
    pc.on('request', (r) => {
      if (isRecordsGet(r.url(), r.method())) asked.push(new URL(r.url()).search);
    });
    pc.on('response', (r) => {
      if (isRecordsGet(r.url(), r.request().method()) && new URL(r.url()).search !== '') courseStatus.push(r.status());
    });
    await toMain(pc);
    // 로그인 문: 손님이 「기록 도전」을 고르면 계정 카드(이 기기가 처음이라 계정 만들기 탭) → 로그인 탭으로 바꿔 로그인.
    await pc.getByRole('button', { name: '기록 도전', exact: true }).click();
    const card = pc.locator('.ol-card');
    await expect(card).toHaveAttribute('aria-label', '계정 만들기');
    await expect(card.locator('.ol-card__reason')).toHaveText(LOGIN_REASON.challenge);
    await card.getByRole('radio', { name: '로그인' }).click();
    await expect(card).toHaveAttribute('aria-label', '로그인');
    await card.getByLabel('닉네임').fill(me.nickname);
    await card.getByLabel('비밀번호', { exact: true }).fill(PASSWORD);
    const login = apiPost(pc, 'login', 10_000);
    const firstRecords = pc.waitForResponse((r) => isRecordsGet(r.url(), r.request().method()) && new URL(r.url()).search === '', { timeout: 30_000 });
    await pc.keyboard.press('Enter');
    expect((await login).status()).toBe(200);
    // 「내 기록」은 랩만(조작 기록 없음 — 다 찬 계정 약 16KB).
    const mine = (await (await firstRecords).json()) as MyRecordsAnswer;
    expect(mine.challenge).toEqual([expect.objectContaining({ trackId: 'coast', surface: 'dry', carId: fixture.carId, lapMs: fixture.lapMs })]);
    expect(mine.challenge[0]).not.toHaveProperty('inputs');
    // 로그인하면 가려던 기록 도전 설정으로 — 목표는 서버에서 받은 고정본 기록(다른 차로 세운 기록이라 그 차 이름도).
    await expect(card).toBeHidden();
    await expect(pc.locator('.mn-head')).toHaveText('기록 도전');
    await expect(pc.locator('.mn-setup__goal')).toHaveText(new RegExp(`^목표\\s+${formatLapTime(fixture.lapMs).replace('.', '\\.')}`), { useInnerText: true });
    await expect(pc.locator('.mn-setup__goal')).toContainText('911 GT3 RS');

    // 기록 화면: 첫 PC와 글자 하나까지 같다(해안 코스 레이스 최고 랩·조건 · 기록 도전 칸 · 통산).
    await pc.keyboard.press('Escape');
    await expect(pc.getByRole('button', { name: '내 기록', exact: true })).toBeVisible();
    const sheetB = await recordSheet(pc, raceBest);
    expect(sheetB).toBe(sheetA);
    const career = pc.locator('.mn-rec__career');
    await expect(career.locator('.k-cell').filter({ hasText: '레이스' }).locator('.k-cell__v')).toHaveText('1');
    await expect(career.locator('.k-cell').filter({ hasText: '우승' }).locator('.k-cell__v')).toHaveText('1');

    // 기록 도전 줄에서 Enter → 해안 코스 기록 도전 설정 → 출발: 받은 조작 기록을 다시 달려 되살린 반투명한 차와 겨룬다
    // (이 PC에서 반투명한 차가 처음 나오는 판이라 안내 카드가 먼저).
    const row = pc.getByRole('button', { name: /^크레센트 베이 서킷 기록 도전/ });
    for (let i = 0; i < 8 && !(await row.evaluate((el) => el.classList.contains('is-focus'))); i++) await pc.keyboard.press('ArrowDown');
    await expect(row).toHaveClass(/is-focus/);
    await pc.keyboard.press('Enter');
    await expect(pc.locator('.mn-head')).toHaveText('기록 도전');
    await expect(pc.getByRole('radio', { name: '크레센트 베이 서킷' })).toHaveAttribute('aria-checked', 'true');
    await pc.getByRole('button', { name: '출발', exact: true }).click();
    await expect(pc.locator('.mn')).toBeHidden();
    const intro = pc.getByRole('dialog', { name: '기록 도전 안내' });
    await expect(intro).toBeVisible({ timeout: 30_000 });
    await pc.keyboard.press('Enter');
    await expect(intro).toBeHidden();
    // 첫 판 신호등은 1배속으로 4초 + 무작위 대기 0.3~1초(challengeCountdown — 기본 기다림 5초로는 빠듯하다).
    await expect(pc.locator('html')).toHaveAttribute('data-phase', 'race', { timeout: 15_000 });
    await expect(pc.locator('.hud-ghost__tag')).toHaveText('내 최고 기록');
    await expect(pc.locator('.hud-lap__note')).toBeHidden();
    // 가속 키로 달려 10m 표지를 지나면 타워의 차이 칸이 되살린 표지와 견준 숫자(같은 길을 도는 판이 아니라 부호는 셋 다 받는다).
    const delta = pc.locator('.hud-lap .hud-delta');
    await pc.keyboard.down('ArrowUp');
    await expect(delta).toBeVisible();
    await expect(delta).toHaveText(/^[−+±]\d+\.\d\d$/);
    await pc.keyboard.up('ArrowUp');
    // 이 PC의 계정 사본: 서버 줄(조작 기록)을 다시 달려 움직임을 채웠다 — 시각은 서버가 다시 달린 고정본 그대로.
    // 주행 중에는 저장소 쓰기를 미루므로(DeferredWriter) 일시정지 → 메뉴로 나와 쓴 뒤에 읽는다.
    await pc.keyboard.press('Escape');
    await pc.getByRole('button', { name: /^메뉴로/ }).click();
    await expect(pc.getByRole('button', { name: '기록 도전', exact: true })).toBeVisible();
    const best = await pc.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}')?.slots?.['coast:dry']?.best, accountKey(me.id, 'ghosts'));
    expect(best).toMatchObject({ trackId: 'coast', surface: 'dry', carId: fixture.carId, lapMs: fixture.lapMs, inputs: fixture.inputs });
    expect(best.motion.length).toBeGreaterThan(1000);
    // 조작 기록은 그 코스 최고 하나를 한 번만 받았다(받은 것은 사본에 남는다 — 위의 inputs).
    expect(asked.filter((q) => q !== '')).toEqual(['?track=coast&surface=dry']);
    expect(courseStatus).toEqual([200]);
    expect(errorsB).toEqual([]);
  } finally {
    await other.close();
  }
});

/** 그림자 판 모듈(e2e/keyboardLap.ts)을 Vite로 불러온다 — src/data의 JSON import를 Playwright 로더가 못 읽어서(그 파일 머리 주석). */
async function loadKeyboardLap(): Promise<typeof KeyboardLap> {
  const root = process.cwd();
  // runnerImport가 설정 파일을 읽지 않고 cacheDir를 정한다 — 개발 서버 캐시에 쓰지 않음.
  const { module } = await runnerImport<typeof KeyboardLap>(resolve(root, 'e2e/keyboardLap.ts'), { root, logLevel: 'warn' });
  return module;
}

/** 타워의 이번 시각(「m:ss.mmm」 — 틱 × 8.33ms를 버림)에서 게임이 돈 틱 수. 버림이라 0.5ms를 더해 반올림한다(틱 사이가 8.33ms라 겹치지 않는다). */
function ticksOf(text: string): number {
  const m = /^(\d+):(\d\d)\.(\d{3})$/.exec(text);
  if (!m) throw new Error(`타워 시각을 읽지 못했다: ${JSON.stringify(text)}`);
  const ms = Number(m[1]) * 60_000 + Number(m[2]) * 1000 + Number(m[3]);
  return Math.round((ms + 0.5) * 0.12);
}

/**
 * 실제 키 입력 한 바퀴: 키는 page.keyboard로 누르고(게임의 키보드 → 조작 기록 → 올리기 길 그대로), 무엇을 누를지는 Node의 그림자 판
 * (e2e/keyboardLap.ts — 키보드 시험 운전자)이 정한다. 게임의 시계는 가짜로 멈춰 두고 16ms씩 프레임 하나를 민다(page.clock.runFor) —
 * 프레임마다 타워 시각으로 게임이 돈 틱 수를 읽어 그림자 판을 따라 돌린다(게임은 키를 프레임 처음에 읽으므로 그 프레임의 틱은 그 키로 돈다).
 * 결정론이라 그림자 판의 차가 곧 게임의 차여서, 실제 시간으로 키를 누를 때처럼 어긋나 벽에 박히지 않는다. 주행은 맥 GPU에서 10초 남짓.
 */
test('실제 키 입력(page.keyboard)으로 한 바퀴 → 서버가 조작 기록을 다시 달려 받는다: 결과 판 랭킹 「1위 NEW」 @gpu', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 960, height: 540 });
  const sim = await loadKeyboardLap();
  await expectEmptyBoard(page);
  const me = await signUp(page);
  created(page);
  // 고정본과 같은 칸(해안 · 마른 노면 · 911 · 보조는 설정 기본값 0) — 그림자 판도 같은 칸으로 짓는다.
  const lap = sim.shadowLap({ trackId: 'coast', carId: 'porsche-911-gt3-rs', surface: 'dry', assists: 0 });
  // 페이지의 시계(requestAnimationFrame·performance.now 포함)를 가짜로: 불러오는 동안은 그대로 흐르다가 출발 신호 전에 멈춘다.
  await page.clock.install();
  const upload = apiPost(page, 'records', 280_000);
  await page.goto('/play/?mode=challenge&track=coast&car=porsche-911-gt3-rs&tod=day&weather=clear&quality=low&perfcheck=0&drs=0');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-ready', '1');
  await expect(html).toHaveAttribute('data-phase', 'grid');
  // 멈추기 전에 출발했어도 그때까지는 아무 키도 누르지 않았다(그림자 판도 빈 조작으로 따라 돈다).
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));

  const read = () => page.evaluate(() => ({ time: document.querySelector('.hud-lap__time')?.textContent ?? '', phase: document.documentElement.dataset.phase ?? '' }));
  const down = new Set<string>();
  const hold = async (keys: readonly string[]): Promise<void> => {
    for (const k of [...down])
      if (!keys.includes(k)) {
        await page.keyboard.up(k);
        down.delete(k);
      }
    for (const k of keys)
      if (!down.has(k)) {
        await page.keyboard.down(k);
        down.add(k);
      }
  };
  const t0 = Date.now();
  let frames = 0;
  for (; frames < 12_000 && lap.lapMs === undefined; frames++) {
    const s = await read();
    lap.follow(ticksOf(s.time));
    if (s.phase !== 'grid' && s.phase !== 'race') {
      // 결승한 프레임: 타워는 결승 기록(틱 안에서 보간 — 버린 틱 수가 하나 모자랄 수 있다)을 띄운다.
      lap.follow(lap.ticks + 1);
      break;
    }
    await hold(lap.next());
    await page.clock.runFor(16);
  }
  await hold([]);
  test.info().annotations.push({ type: 'keyboard lap', description: `${frames}프레임 · ${((Date.now() - t0) / 1000).toFixed(1)}초 · 랩 ${formatLapTime(lap.lapMs)}` });
  expect(lap.lapMs, '그림자 판이 결승선을 지났다').toBeDefined();
  await page.clock.resume();

  // 결과 판(이 계정의 첫 기록): 게임이 낸 기록 = 그림자 판의 기록(같은 키를 같은 틱에 눌렀다).
  const result = page.locator('.hud-cr');
  await expect(result).toBeVisible({ timeout: 20_000 });
  await expect(result.locator('.hud-cr__title')).toHaveText('첫 기록');
  await expect(page.locator('.hud-lap__time')).toHaveText(formatLapTime(lap.lapMs));
  // 게임이 올린 판: 키보드 조작 기록 · 브라우저 랩 = 그림자 판 → 서버가 다시 달린 랩도 같고, 빈 순위표의 1위.
  const posted = await upload;
  expect(posted.request().postDataJSON()).toMatchObject({ trackId: 'coast', surface: 'dry', carId: 'porsche-911-gt3-rs', assists: 0, clientLapMs: lap.lapMs });
  expect(posted.status()).toBe(200);
  expect(await posted.json()).toMatchObject({ lapMs: lap.lapMs, improved: true, rank: 1, total: 1 });
  await expect(result).toHaveAttribute('data-rank', 'rank', { timeout: 20_000 });
  await expect(result.locator('.ol-rank__n')).toHaveText('1');
  await expect(result.locator('.ol-rank__u')).toHaveText('위');
  await expect(result.locator('.ol-rank__new')).toHaveText('NEW');
  const board = (await (await page.request.get('/api/board?track=coast&surface=dry')).json()) as Board;
  expect(board.top.find((r) => r.nickname === me.nickname)?.lapMs).toBe(lap.lapMs);
  expect(errors).toEqual([]);
});
