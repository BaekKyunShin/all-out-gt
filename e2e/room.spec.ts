import { resolve } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { runnerImport } from 'vite';
import type { RoomBot } from '../server/roomBots';
import { QUICK_START_KEY } from '../src/app/quickStart';
import type { SeatView } from '../src/online/room/protocol';
import { formatLapTime } from '../src/ui/hud/format';
import { ORIGIN, PASSWORD, SIGNUP_LIMITED, dropAfterEach, freshNickname, signUp } from './account';
import { apiPost, toMain, watchErrors } from './fixture';
import type * as RoomFriend from './roomBot';

/**
 * 친구와 레이스(설계 docs/plans/2026-12-22-friend-rooms-design.md 2절 — 화면 문구는 거기가 기준): 브라우저 · /api · 방 서버(미리보기 4173이 셋을 다
 * 받는다 — server/devRoom.ts)를 한 줄로 이어 본다. 규칙의 갈래와 때는 단위 · 브라우저 시험(src/online/room · src/app/room)이 본다.
 * 초대 링크는 화면의 코드로 짓는다: 「초대 링크 복사」는 이 PC의 클립보드를 바꾸므로 누르지 않는다.
 * 계정은 시험마다 둘(가입은 주소당 한 시간 30번).
 */

/** 방장의 계정과 친구의 계정을 그 시험 끝에 지운다. 그다음 친구의 컨텍스트를 닫고 봇을 내보낸다(같은 곳의 afterEach는 등록한 차례로 돈다). */
const createdA = dropAfterEach();
const createdB = dropAfterEach();
let contextB: BrowserContext | undefined;
let bot: RoomBot | undefined;
test.afterEach(async () => {
  const context = contextB, friend = bot;
  contextB = bot = undefined;
  await context?.close();
  if (friend) await (await roomFriend()).dropFriend(friend);
});

/** 방 친구 모듈(e2e/roomBot.ts)을 Vite로 불러온다(그 파일 머리 주석). */
let loaded: Promise<typeof RoomFriend> | undefined;
const roomFriend = (): Promise<typeof RoomFriend> =>
  (loaded ??= runnerImport<typeof RoomFriend>(resolve(process.cwd(), 'e2e/roomBot.ts'), { root: process.cwd(), logLevel: 'warn' }).then((r) => r.module));

/** 화면 없는 친구가 방에 앉는다(게임과 같은 판을 화면 없이 달린다). */
async function seatBot(page: Page, want: Parameters<typeof RoomFriend.friend>[2]): Promise<RoomBot> {
  const friend = (bot = await (await roomFriend()).friend(ORIGIN, await freshNickname(page), want));
  await expect.poll(() => friend.seat !== undefined, { message: '봇이 방에 앉는다' }).toBe(true);
  return friend;
}

/** 친구의 PC: 저장소와 쿠키가 따로다. */
async function otherPc(browser: Browser): Promise<Page> {
  contextB = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1280, height: 720 } });
  return contextB.newPage();
}

/** 초대 링크(품질만 낮춘다). 첫 화면(랜딩)이 게임으로 넘긴다. */
const invite = (code: string): string => `/?room=${code}&quality=low&perfcheck=0`;
/** 지금 화면(friends = 들어가기와 끝난 까닭 · room = 대기실). */
const screen = (page: Page, name: 'friends' | 'room'): Locator => page.locator(`.mn[data-screen="${name}"]`);
/** 대기실의 주 버튼(「출발」 · 「준비」). */
const go = (page: Page): Locator => page.locator('.rm-go');
/** 대기실의 사람 줄. */
const seats = (page: Page): Locator => page.locator('.rm-seat');

/** 메인 → 「친구와 레이스」 → 「방 만들기」 → 대기실. 화면의 초대 코드를 돌려준다. */
async function openRoom(page: Page): Promise<string> {
  await toMain(page);
  await page.getByRole('button', { name: '친구와 레이스', exact: true }).click();
  await page.getByRole('button', { name: '방 만들기', exact: true }).click();
  await expect(screen(page, 'room')).toBeVisible();
  await expect(seats(page)).toHaveCount(1);
  const code = page.locator('.rm-invite .rm-code__v');
  await expect(code).toHaveText(/^\d{3} \d{3}$/);
  return (await code.innerText()).replace(' ', '');
}

/** 대기실의 줄이 차례대로 이 사람 · 이 상태다. */
async function expectSeats(page: Page, want: readonly (readonly [nick: string, state: string])[]): Promise<void> {
  await expect(page.locator('.rm-seat__nick')).toHaveText(want.map(([nick]) => nick));
  await expect(page.locator('.rm-seat__state')).toHaveText(want.map(([, state]) => state));
}

/** 손님이 「준비」를 누른다. 대기실이 막 섰으면 0.5초 동안 듣지 않으므로(연타가 이어지지 않게 — roomPress DEAF_MS) 들을 때까지 누른다. */
async function getReady(page: Page): Promise<void> {
  await expect(go(page)).toHaveText('준비');
  await expect(async () => {
    if ((await go(page).innerText()) === '준비') await go(page).click();
    await expect(go(page)).toHaveText('준비 취소', { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

/** 주행 중 순위표에 두 사람이 다 있다(차례는 달리며 바뀐다). */
async function expectRacing(page: Page, nicks: readonly string[]): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'race', { timeout: 60_000 });
  await expect(page.locator('.mn')).toBeHidden();
  await expect.poll(async () => (await page.locator('.hud-stand__name').allInnerTexts()).sort()).toEqual([...nicks].sort());
}

test('초대 링크 → 로그인 문(누구의 방인지) → 계정 만들기 → 대기실 → 준비 → 방장이 출발 → 두 화면 모두 GO', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const errorsA = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  const a = await signUp(page);
  createdA(page);
  const code = await openRoom(page);

  const pc = await otherPc(browser);
  const errorsB = watchErrors(pc);
  const nick = await freshNickname(pc);
  await pc.goto(invite(code));
  const card = pc.getByRole('group', { name: '계정 만들기' });
  await expect(card.locator('.ol-card__reason')).toHaveText(`${a.nickname} 님의 방은 로그인하면 들어갈 수 있습니다`);
  await pc.keyboard.type(nick);
  await expect(card.locator('.ol-field--nick .ol-hint')).toHaveText('사용할 수 있는 닉네임입니다');
  await pc.keyboard.press('Enter');
  await pc.keyboard.type(PASSWORD);
  await pc.keyboard.press('Enter');
  await pc.keyboard.type(PASSWORD);
  // 나이 확인: 그 자리로 → 표시
  await pc.keyboard.press('Enter');
  await pc.keyboard.press('Enter');
  await expect(card.getByRole('checkbox', { name: '만 14세 이상입니다' })).toBeChecked();
  const signup = apiPost(pc, 'signup', 10_000);
  await pc.keyboard.press('Enter');
  expect((await signup).status(), SIGNUP_LIMITED).toBe(200);
  createdB(pc);

  // 가입하면 초대받은 방의 대기실이다(메뉴를 거치지 않는다).
  await expect(screen(pc, 'room')).toBeVisible();
  for (const p of [page, pc]) await expectSeats(p, [[a.nickname, '방장'], [nick, '준비 전']]);
  await expect(go(page)).toContainText('1명 기다리는 중');
  await getReady(pc);
  await expectSeats(page, [[a.nickname, '방장'], [nick, '준비 완료']]);
  await expect(go(page)).toHaveText('출발');
  await go(page).click();

  await Promise.all([page, pc].map((p) => expectRacing(p, [a.nickname, nick])));
  expect([errorsA, errorsB]).toEqual([[], []]);
});

test('방장이 새로 고쳐도 같은 방 · 같은 자리의 방장이고, 같은 계정의 둘째 창이 들어오면 첫 창이 까닭을 말한다 → 「여기서 계속」 @smoke', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  const a = await signUp(page);
  createdA(page);
  const code = await openRoom(page);
  const friend = await seatBot(page, { code });
  const both = [[a.nickname, '방장'], [friend.account.nick, '준비 전']] as const;
  await expectSeats(page, both);

  // 새로 고침: 주소의 방으로 바로 돌아온다. 나갔다 온 것이면 친구가 방장이고 내 줄은 맨 아래다.
  const before = errors.length;
  await page.reload();
  // WebKit은 버려지는 페이지가 읽다 만 차 그림(blob)을 오류로 적는다: 모델을 읽는 0.2초 사이에 새로 고치면 수십 줄이 쌓인다.
  errors.push(...errors.splice(before).filter((e) => !/access control checks|Couldn't load texture blob:/.test(e)));
  await expect(screen(page, 'room')).toBeVisible();
  await expectSeats(page, both);
  expect(friend.room).toMatchObject({ code, hostId: a.id, seats: [{ id: a.id, slot: 0, lost: false }, { id: friend.account.id }] });

  // 둘째 창: 자리는 그대로 옮겨 가고 첫 창은 까닭을 말한다.
  const second = await page.context().newPage();
  await second.goto(invite(code));
  await expect(screen(second, 'room')).toBeVisible();
  await expectSeats(second, both);
  const why = page.locator('.mn-friends');
  await expect(why).toContainText('다른 창이나 PC에서 같은 계정으로 들어왔습니다');
  await page.getByRole('button', { name: '여기서 계속' }).click();
  await expect(screen(page, 'room')).toBeVisible();
  await expectSeats(page, both);
  await expect(second.locator('.mn-friends')).toContainText('다른 창이나 PC에서 같은 계정으로 들어왔습니다');
  expect(friend.room?.seats).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('내보내기: 방장이 줄을 두 번 누르면 친구의 화면이 까닭을 말하고, 같은 초대 링크로 다시 들어올 수 없다', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  const a = await signUp(page);
  createdA(page);
  const code = await openRoom(page);
  const pc = await otherPc(browser);
  const b = await signUp(pc);
  createdB(pc);
  await pc.goto(invite(code));
  await expectSeats(pc, [[a.nickname, '방장'], [b.nickname, '준비 전']]);

  const row = page.locator(`.rm-seat[data-key="seat:${b.id}"]`);
  await row.click();
  await expect(row).toContainText('한 번 더 누르면 내보냅니다.');
  await page.waitForTimeout(600); // 연타는 한 번으로 친다: 0.5초가 지난 뒤의 누름만 듣는다(roomPress DEAF_MS)
  await expect(seats(pc)).toHaveCount(2); // 한 번으로는 내보내지 않는다
  await row.click();
  await expect(seats(page)).toHaveCount(1);
  await expect(pc.locator('.mn-friends')).toContainText('방장이 나를 방에서 내보냈습니다');

  await pc.goto(invite(code));
  await expect(pc.locator('.mn-friends')).toContainText('이 방에는 다시 들어갈 수 없습니다');
  await expect(seats(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('친구와 한 판을 끝까지: 결승 → 결과표(순위 · 기록) → Enter를 연달아 눌러도 대기실의 「준비」는 눌리지 않는다 → 둘째 판 GO @gpu', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  const me = await signUp(page);
  createdA(page);
  const split: string[] = [];
  page.on('console', (m) => void (m.text().includes('레이스가 어긋났다') && split.push(m.text())));
  const friend = await seatBot(page, { create: true });
  const { code } = friend.room!;

  // 내 차는 자동 주행이다. 그 주소는 메뉴를 건너뛰므로, 품질을 바꾸고 다시 연 방처럼 돌아갈 방을 남겨 둔다(quickStart).
  await page.addInitScript(([key, value]) => sessionStorage.setItem(key, value), [QUICK_START_KEY, `room:${code}`] as const);
  await page.goto('/play/?autopilot=1&quality=low&perfcheck=0');
  await expectSeats(page, [[friend.account.nick, '방장'], [me.nickname, '준비 전']]);

  const mine = (): SeatView | undefined => friend.room?.seats.find((s) => s.id === me.id);
  /** 방이 본 내 준비가 바뀐 자취(판이 시작되면 방이 푼다). */
  const ready = [mine()!.ready];
  friend.client.subscribe(() => {
    const now = mine()?.ready;
    if (now !== undefined && now !== ready.at(-1)) ready.push(now);
  });

  const start = async (): Promise<void> => {
    await getReady(page);
    await expect.poll(() => mine()?.ready).toBe(true);
    friend.start();
    await expectRacing(page, [friend.account.nick, me.nickname]);
  };
  await start();
  expect(friend.room).toMatchObject({ phase: 'race', raceNo: 1 });

  // 결승 → 결과표. 두 PC가 같은 레이스를 계산했다(어긋나면 콘솔에 남긴다).
  await expect(page.locator('.cine-cap.is-on')).toContainText(/WINNER|2ND PLACE|FINISH/, { timeout: 150_000 });
  const table = page.locator('.hud-results.is-room');
  await expect(table.locator('.hud-results__go')).toBeVisible({ timeout: 60_000 }); // 둘 다 들어와 판이 닫혔다
  const rows = await table.locator('.hud-results__row').evaluateAll((all) =>
    (all as HTMLElement[]).sort((p, q) => Number(p.style.order) - Number(q.style.order))
      .map((r) => ['.hud-results__pos', '.hud-results__driver', '.hud-results__best'].map((cell) => r.querySelector(cell)!.textContent)));
  const results = friend.room!.results!;
  expect(rows).toEqual(results.map((r) => [String(r.rank), r.nick, formatLapTime(r.bestLapMs!)]));
  expect(results.map((r) => r.rank)).toEqual([1, 2]);
  expect(results.every((r) => r.ms! > 60_000)).toBe(true);
  expect(split).toEqual([]);

  // 첫 Enter가 대기실로 데려가고, 대기실이 선 뒤까지 이어 누른 것은 거기 있는 「준비」에 닿지 않는다.
  do await page.keyboard.press('Enter');
  while (!(await screen(page, 'room').isVisible()));
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  // 이어서 보낸 채팅이 친구에게 닿았으면, 「준비」가 눌렸을 때의 소식은 그보다 먼저 닿았다.
  const heard: string[] = [];
  friend.client.on((news) => {
    if (news.t === 'chat') heard.push(news.text);
  });
  await page.keyboard.press('KeyT');
  await page.keyboard.type('한 판 더');
  await page.keyboard.press('Enter');
  await expect.poll(() => heard).toEqual(['한 판 더']);
  expect(ready, '결과표에서 누르던 Enter가 「준비」를 눌렀다').toEqual([false, true, false]);

  await start();
  expect(ready).toEqual([false, true, false, true, false]);
  expect(friend.room).toMatchObject({ phase: 'race', raceNo: 2 });
  expect(errors).toEqual([]);
});
