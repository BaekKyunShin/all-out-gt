import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { Submission } from '../src/online/submission';
import type { Board } from '../src/online/types';
import { formatLapTime } from '../src/ui/hud/format';

/**
 * 온라인 기록판(1-b) — 미리보기 서버(4173)의 /api는 메모리 PGlite(server/devApi.ts: 서버를 켤 때마다 빈 DB, 한 번 실행의 모든 시험·두 브라우저가 같이 쓴다).
 * - 가입은 접속 주소당 한 시간 30번(server/limits.ts — 미리보기는 x-forwarded-for가 없어 모두 한 주소, 시험마다 새 브라우저라 쿠키 한도는
 *   쓰지 않는다)이라 계정은 한 실행에 하나만 만들고,
 *   끝나면 afterEach가 지운다(그 계정의 기록도 같이 지워져 같은 서버로 다시 돌려도 해안 코스·마른 노면 순위표가 비어 있다 — 1위 확인이
 *   순서에 기대지 않게). 시험이 시간 초과로 끊겨도 afterEach는 제 시간으로 돈다.
 * - 로그인 쿠키는 https일 때만 Secure(server/auth/token.ts)라 http://localhost에서 WebKit도 받는다. 그래도 WebKit(@smoke)은 로그인 없이
 *   빈 순위표와 같은 출처 POST 하나만 본다(짧게 — 로그인 흐름은 크로미움 시험이 본다).
 * - 낡은 빌드·남은 기록 주의: playwright.config.ts는 4173에 떠 있는 서버를 그대로 쓴다(reuseExistingServer). 돌리기 전에 4173의 미리보기를 끈다.
 */
const MENU = '/play/?quality=low&perfcheck=0';
const ORIGIN = 'http://localhost:4173';

/** 키보드 한 바퀴 조작 고정본(src/sim/race/lapFixture.slow.test.ts가 만든다 — 해안 코스·마른 노면·911 GT3 RS·보조 끔). */
type LapFixture = Pick<Submission, 'sim' | 'trackId' | 'carId' | 'surface' | 'assists' | 'inputs'> & { lapMs: number };
const fixture = JSON.parse(readFileSync('src/sim/race/lapFixture.json', 'utf8')) as LapFixture;
/** 게임이 /api/records로 보내는 몸통 — 고정본의 칸과 조작 기록. Submission의 모양이 바뀌면 타입 검사가 여기를 가리킨다. */
const submission: Submission = {
  trackId: fixture.trackId,
  surface: fixture.surface,
  carId: fixture.carId,
  assists: fixture.assists,
  sim: fixture.sim,
  inputs: fixture.inputs,
  clientLapMs: fixture.lapMs,
};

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

/** 메인 → 기록 도전 설정 → L → 랭킹(지금 고른 트랙 × 날씨의 노면). */
async function openBoard(page: Page, weather?: string): Promise<void> {
  await page.getByRole('button', { name: '기록 도전', exact: true }).click();
  await expect(page.locator('.mn-head')).toHaveText('기록 도전');
  if (weather) await page.getByRole('radio', { name: weather, exact: true }).click();
  await expect(page.locator('.mn-bar')).toContainText('랭킹');
  await page.keyboard.press('KeyL');
  await expect(page.locator('.mn-head')).toHaveText('랭킹');
}

/** 이번 실행에서 쓸 수 있는 닉네임(서버의 닉네임 확인으로 고른다 — 우연히 금칙어·중복이면 다음 후보). */
async function freshNickname(request: APIRequestContext): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const name = `lb${Math.random().toString(36).slice(2, 10)}`;
    const res = await request.get(`/api/nickname?name=${name}`);
    expect(res.status()).toBe(200);
    if (((await res.json()) as { available: boolean }).available) return name;
  }
  throw new Error('쓸 수 있는 닉네임을 찾지 못했다');
}

test.describe('계정 만들기부터 랭킹 1위까지', () => {
  /** 이 시험이 서버에 만든 계정(가입 답이 200이면 바로 적는다) — afterEach가 지운다. */
  let account: { password: string } | undefined;

  test.afterEach(async ({ page }) => {
    if (!account) return;
    const { password } = account;
    account = undefined;
    // 계정을 지우면 올린 기록도 지워진다(같은 서버로 다시 돌려도 1위 확인이 맞게). 로그인 쿠키는 이 시험의 브라우저 컨텍스트에 있다.
    const res = await page.request.delete('/api/me', { data: { password }, headers: { Origin: ORIGIN } });
    expect(res.status(), '시험 계정 지우기').toBe(200);
  });

  test('설정 → 계정 → 계정 만들기 → 고정본 한 바퀴 올리기 → 기록 도전 설정에서 L → 랭킹 1위가 내 줄(전체·A 탭에만)', async ({ page }) => {
    const errors = watchErrors(page);
    // 전제: 이 코스의 순위표가 비어 있다(새로 켠 미리보기). 아니면 가입 한도를 쓰기 전에 바로 멈춘다.
    const before = await page.request.get(`/api/board?track=${fixture.trackId}&surface=${fixture.surface}`);
    expect(before.status()).toBe(200);
    expect(((await before.json()) as Board).total, '4173 서버에 지난 실행의 기록이 남았다 — 서버를 다시 켠다').toBe(0);
    const nick = await freshNickname(page.request);
    const password = 'e2e-pass-1234';

    await toMain(page);
    await page.getByRole('button', { name: '설정', exact: true }).click();
    await expect(page.locator('.mn-head')).toHaveText('설정');

    // 「계정」 줄: 로그인 전이면 「로그인」 하나 → 계정 카드. 이 기기에서 로그인한 적이 없어 「계정 만들기」 탭으로 열린다.
    const row = page.locator('.ol-acrow');
    await row.getByRole('button', { name: '로그인', exact: true }).click();
    const card = page.getByRole('group', { name: '계정 만들기' });
    await expect(card).toBeVisible();
    await expect(card.getByRole('radio', { name: '계정 만들기' })).toHaveAttribute('aria-checked', 'true');

    // 키보드로: 닉네임(멈추면 서버에 묻는다) → Enter 다음 칸 → 비밀번호 → Enter → 확인 → Enter 보내기.
    const nickField = card.getByLabel('닉네임');
    await expect(nickField).toBeFocused();
    await page.keyboard.type(nick);
    await expect(card.locator('.ol-field--nick .ol-hint')).toHaveText('사용할 수 있는 닉네임입니다');
    await page.keyboard.press('Enter');
    await expect(card.getByLabel('비밀번호', { exact: true })).toBeFocused();
    await page.keyboard.type(password);
    await page.keyboard.press('Enter');
    await expect(card.getByLabel('비밀번호 확인')).toBeFocused();
    await page.keyboard.type(password);
    await expect(page.locator('.mn-bar')).toContainText('계정 만들기');
    const signup = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/signup' && r.request().method() === 'POST', { timeout: 10_000 });
    await page.keyboard.press('Enter');
    // 서버에 계정이 생겼는가는 가입 답으로 본다(카드가 안 닫혀도 계정이 남으면 지워야 한다).
    expect((await signup).status(), '429면 가입 한도(주소당 한 시간 30번) — 4173 미리보기를 다시 켠다').toBe(200);
    account = { password };

    // 성공하면 카드가 닫히고 설정 화면의 「계정」 줄에 닉네임.
    await expect(card).toBeHidden();
    await expect(page.locator('.mn-head')).toHaveText('설정');
    await expect(row.locator('.ol-acrow__nick')).toHaveText(nick);
    // 로그인 쿠키: 스크립트가 못 읽고(HttpOnly) /api에만, 같은 사이트 요청에만(Strict), http라 Secure 없음.
    const cookie = (await page.context().cookies()).find((c) => c.name === 'aog_session');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', secure: false, path: '/api' });

    // 로그인 쿠키가 있어도 다른 출처에서 온 POST는 막힌다(요청 위조 — 처리기가 Origin을 본다).
    const forged = await page.request.post('/api/records', { data: submission, headers: { Origin: 'https://evil.example' } });
    expect(forged.status()).toBe(403);
    expect(await forged.json()).toEqual({ error: 'origin' });
    // 같은 출처: 서버가 조작 기록으로 다시 달려 랩을 낸다 → 빈 순위표의 1위(위 위조 요청은 남지 않았다).
    const posted = await page.request.post('/api/records', { data: submission, headers: { Origin: ORIGIN } });
    expect(posted.status()).toBe(200);
    expect(await posted.json()).toEqual({ lapMs: fixture.lapMs, improved: true, rank: 1, total: 1 });

    // 메인 → 기록 도전 설정(기본: 해안 코스 · 맑음 = 마른 노면) → L → 랭킹.
    await page.keyboard.press('Escape');
    await openBoard(page);
    const board = page.locator('.ol-lb');
    await expect(board).toHaveAttribute('data-state', 'board');
    await expect(board.locator('.ol-lb__head')).toContainText('마른 노면 · 1명');
    await expect(board.getByRole('tab', { name: '전체' })).toHaveAttribute('aria-selected', 'true');
    const rows = board.locator('.ol-lb__row');
    const me = board.locator('.ol-lb__row.is-me');
    await expect(rows).toHaveCount(1);
    await expect(me).toHaveAttribute('data-place', '1');
    await expect(me.locator('.ol-lb__n')).toHaveText('1');
    await expect(me.locator('.ol-lb__nick')).toHaveText(nick);
    await expect(me.locator('.ol-lb__carname')).toHaveText('911 GT3 RS');
    await expect(me.locator('.ol-cls')).toHaveText('A');
    await expect(me.locator('.ol-lb__time')).toHaveText(formatLapTime(fixture.lapMs));
    // 로그인했으니 로그인 안내 줄·「L 로그인」이 없다.
    await expect(board.locator('.ol-lb__guest')).toHaveCount(0);
    await expect(page.locator('.mn-bar')).not.toContainText('로그인');

    // 등급 탭 → : S(911은 A 클래스 — 빈 순위표) → A(내 줄, 등급 글자는 뺀다) → B(빈 순위표).
    const tab = async (name: string): Promise<void> => {
      await page.keyboard.press('ArrowRight');
      await expect(board.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(board).toHaveAttribute('data-state', 'board');
    };
    await tab('S');
    await expect(board.locator('.ol-lb__msgline')).toHaveText('아직 기록이 없습니다');
    await tab('A');
    await expect(rows).toHaveCount(1);
    await expect(me.locator('.ol-lb__nick')).toHaveText(nick);
    await expect(me).toHaveAttribute('data-place', '1');
    await expect(me.locator('.ol-cls')).toHaveCount(0);
    await tab('B');
    await expect(board.locator('.ol-lb__msgline')).toHaveText('아직 기록이 없습니다');

    // Esc → 온 화면(기록 도전 설정).
    await page.keyboard.press('Escape');
    await expect(page.locator('.mn-head')).toHaveText('기록 도전');
    expect(errors).toEqual([]);
  });
});

test('다른 출처(Origin)에서 오거나 Origin이 없는 POST(가입·로그인·기록 올리기)는 403 origin, 읽기(GET)는 그대로', async ({ request }) => {
  // 처리기가 경로 일보다 먼저 거른다(server/http/handlers.ts) — 가입 한도도 쓰지 않는다.
  const account = { nickname: 'evilnick', password: 'evil-pass-1234' };
  for (const [path, data] of [
    ['/api/signup', account],
    ['/api/login', account],
    ['/api/records', submission],
  ] as const) {
    const evil = await request.post(path, { data, headers: { Origin: 'https://evil.example' } });
    expect(evil.status(), path).toBe(403);
    expect(await evil.json()).toEqual({ error: 'origin' });
    const none = await request.post(path, { data });
    expect(none.status(), `${path} (Origin 없음)`).toBe(403);
    expect(await none.json()).toEqual({ error: 'origin' });
  }
  // 읽기(GET)는 Origin을 보지 않는다.
  const board = await request.get(`/api/board?track=${fixture.trackId}&surface=snow`);
  expect(board.status()).toBe(200);
});

test('랭킹: 아무도 기록을 올리지 않은 코스(해안 코스 · 눈 덮인 노면)는 빈 순위표 + 로그인 안내 @smoke', async ({ page }) => {
  const errors = watchErrors(page);
  await toMain(page);
  await openBoard(page, '눈');
  const board = page.locator('.ol-lb');
  await expect(board).toHaveAttribute('data-state', 'board');
  await expect(board.locator('.ol-lb__head')).toContainText('눈 덮인 노면');
  await expect(board.locator('.ol-lb__msgline')).toHaveText('아직 기록이 없습니다');
  await expect(board.locator('.ol-lb__guest')).toHaveText('로그인하면 내 순위가 여기에 나옵니다');
  await expect(page.locator('.mn-bar')).toContainText('로그인');
  // 이 브라우저가 붙이는 Origin으로 같은 출처 POST가 출처 검사를 지난다(로그아웃 — 로그인 전에도 200, 한도를 쓰지 않는다).
  expect(await page.evaluate(() => fetch('/api/logout', { method: 'POST' }).then((r) => r.status))).toBe(200);
  expect(errors).toEqual([]);
});
