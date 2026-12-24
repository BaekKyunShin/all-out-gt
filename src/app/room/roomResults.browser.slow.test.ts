import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { RoomClient } from '../../online/room/client';
import { LINE } from '../../online/room/sheet';
import { RESULTS_MS } from '../../online/room/state';
import { KEY } from '../../sim/room/keys';
import { SIM_STEP } from '../../sim/step';
import type { App } from '../App';
import { SHOW } from '../showtime';
import { cross } from './crossKit';
import { closeGame, FRAME, FRIEND, inside, ME, meet, openGame, pass, type RoomServer } from './roomAppTestKit';

/**
 * 판의 끝: 결승 · 시간이 다 됨 · 포기 · 끊긴 채 결승 → 결과표 → 대기실. 로그인한 진짜 App을 진짜 방 규칙에 잇는다(roomAppTestKit).
 * 친구들은 달리지 않고 제때 결승만 알린다.
 */

const CROWD = [FRIEND, ...['새벽', '거북이', 'Dawn_7', '한밤의드라이버', 'Lap', '일곱째'].map((nickname, i) => ({ id: 20 + i, nickname }))];
let app: App, server: RoomServer, friends: RoomClient[] = [];

beforeAll(async () => {
  await page.viewport(640, 360);
  app = await openGame([]);
}, 120_000);
beforeEach(() => {
  vi.spyOn(inside(app).pipeline, 'render').mockImplementation(() => {});
});
afterEach(() => {
  for (const f of friends) f.leave();
  app.room.leave();
  app.menu.show('main');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
afterAll(() => {
  closeGame(app);
  vi.restoreAllMocks();
  localStorage.clear();
}, 120_000);

const room = () => app.room.view()!.room!;
const screen = (): string | undefined => (app.menu.visible ? document.querySelector<HTMLElement>('.mn')!.dataset.screen : undefined);
const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replaceAll('\u00a0', ' ');
const board = (): HTMLElement | null => document.querySelector<HTMLElement>('.hud-results.is-room:not([hidden])');
const foot = (): string => [...(board()?.querySelectorAll('.hud-results__foot > :not([hidden])') ?? [])].map(text).join('');
/** 결과표의 줄: 순위 · (AI) · 이름 · 기록 칸. */
const lines = (): string[] =>
  [...board()!.querySelectorAll<HTMLElement>('.hud-results__row')].sort((a, b) => Number(a.style.order) - Number(b.style.order))
    .map((r) => [text(r.querySelector('.hud-results__pos')), text(r.querySelector('.hud-results__driver')), text(r.querySelector('.hud-results__time'))].join('|'));
/** 결승 자막. 가짜로 바꾸지 않은 requestAnimationFrame 뒤에 켜지니 진짜 프레임을 한 번 기다린다(시험이 겹쳐 돌면 가짜 시계가 더 빨랐다). */
const caption = async (): Promise<string> => {
  await new Promise(requestAnimationFrame);
  return text(document.querySelector('.cine-cap.is-on'));
};
const wins = (nick: string): string => text([...document.querySelectorAll('.rm-seat')].find((s) => text(s).includes(nick))?.querySelector('.rm-seat__wins'));

/** 친구마다 이 판에서 방에 보낸 데까지(틱). */
const told = new Map<RoomClient, { goAt: number; tick: number }>();
/** 친구가 가속 페달만 밟고 있다고 알린다. */
function hold(f: RoomClient): void {
  const goAt = f.state().room?.race?.goAt;
  if (goAt === undefined) return;
  const cov = Math.floor((f.time.now() - goAt) / (SIM_STEP * 1000)), was = told.get(f), from = was?.goAt === goAt ? was.tick : 0;
  if (cov <= from) return;
  if (f.sendKeys({ from, cov, assists: 0, mark: null, lines: from === 0 ? [{ tick: 0, kind: LINE.keys, value: KEY.gas }] : [] })) told.set(f, { goAt, tick: cov });
}

/** 화면을 그리며 ms를 보낸다. 친구들은 달리고 있다. */
async function play(ms: number, until: () => boolean = () => false): Promise<void> {
  for (let t = 0; t < ms && !until(); t += FRAME) {
    await pass(FRAME);
    friends.forEach(hold);
    inside(app).frame(performance.now());
  }
}
/** 친구들과 대기실에 섰다(대기실의 상태는 화면이 처음 설 때부터 이어진다). */
async function gather(who: readonly (typeof ME)[], ai = false): Promise<void> {
  ({ server, friends } = await meet(app, { who, ai }));
  app.menu.show('room');
}
/** 친구들과 출발해 2초를 달렸다. */
async function race(who = [FRIEND], ai = false): Promise<void> {
  await gather(who, ai);
  await start();
}
async function start(): Promise<void> {
  await play(1500); // 앞 시험이 떠나며 어두워진 것이 다 걷힌다
  app.room.send({ t: 'start', without: [] });
  await play(1000);
  await play(room().race!.goAt - app.room.client!.time.now() + 2000);
  expect(app.game.underway).toBe(true);
}
/** 친구가 지금 들어왔다. */
const arrive = (friend: RoomClient): void => {
  const ms = friend.time.now() - room().race!.goAt;
  friend.send({ t: 'finish', ms, bestLapMs: ms });
};
const press = (code: string): void => {
  for (const type of ['keydown', 'keyup']) document.body.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
};
/** 결과표에서 대기실로: Enter를 누르고 wait(ms) 뒤이거나, 저절로 돌아와 대기실이 선 지 wait 뒤다. */
async function comeBack(how: string, wait: number): Promise<void> {
  expect([app.menu.visible, board() !== null]).toEqual([false, true]);
  if (how.startsWith('Enter')) press('Enter');
  else await play(RESULTS_MS + 2000, () => app.menu.visible);
  await play(wait);
  expect(screen()).toBe('room');
}

describe('끝까지 달린다', { timeout: 120_000 }, () => {
  it.each([2, 4, 8])('%i명: 들어오는 대로 채워지고, 다 들어오면 8초 뒤 모두 함께 대기실이다. 우승한 사람의 숫자가 오른다', async (n) => {
    await race(CROWD.slice(0, n - 1));
    arrive(friends[0]!);
    await play(500);
    expect(text(document.querySelector('.hud-clock:not([hidden])'))).toMatch(/^종료까지0:(30|29)$/);
    cross(app.game.room!);
    await play(1000);
    expect([board(), await caption()]).toEqual([null, expect.stringContaining('2ND PLACE')]);
    await play(SHOW.results * 1000);
    expect(await caption()).toBe('');
    expect(lines().slice(0, 2)).toEqual([expect.stringMatching(/^1\|민수_02\|0:02/), expect.stringMatching(/^2\|Kyun\|\+0\./)]);
    expect(lines().length).toBe(n);
    for (const [i, friend] of friends.slice(1).entries()) {
      expect(foot()).toMatch(/^종료까지 0:2\d$/);
      arrive(friend);
      await play(300);
      expect(lines()[i + 2]).toMatch(new RegExp(`^${i + 3}\\|${CROWD[i + 1]!.nickname}\\|\\+\\d`));
    }
    await play(200);
    expect([room().phase, foot()]).toEqual(['results', expect.stringMatching(/^\d초 뒤 대기실로 돌아갑니다\.Enter지금 돌아가기$/)]);
    await play(RESULTS_MS, () => room().phase === 'lobby');
    expect([room().phase, app.menu.visible, foot()]).toEqual(['lobby', false, expect.stringMatching(/^[01]초/)]);
    await play(400);
    expect([room().phase, screen(), app.game.inMenu, board()]).toEqual(['lobby', 'room', true, null]);
    expect([wins('민수_02'), wins('Kyun')]).toEqual(['우승1번', '']);
  });

  it('AI를 넣은 판: AI는 기록 순으로 사이에 끼고 순위 칸은 비어 있다. 사람만 기다린다', async () => {
    await race([FRIEND], true);
    cross(app.game.room!);
    await play(300);
    arrive(friends[0]!);
    await play(SHOW.results * 1000 + 500);
    const ai = lines().find((l) => l.includes('AI'))!;
    expect(lines().length).toBe(3);
    expect(ai).toMatch(/^\|AI.+\|(\+|\d)/); // 닫힐 때 달리던 AI도 끝까지 달렸을 때의 기록이다
    expect(lines().map((l) => l.split('|')[0]).filter(Boolean)).toEqual(['1', '2']);
    expect(room().phase).toBe('results');
  });

  it('나만 들어오지 못하면 TIME UP이다. 차가 서고, 완주 못 한 사람으로 결과표에 선 뒤 함께 대기실로 간다', async () => {
    await race([FRIEND, CROWD[1]!]);
    arrive(friends[0]!);
    arrive(friends[1]!);
    await play(29_000);
    expect([app.game.racing, document.querySelector('.hud-clock.is-late') !== null]).toEqual([true, true]);
    await play(1500);
    expect([app.game.racing, await caption()]).toEqual([false, 'TIME UP완주하지 못했습니다.']);
    await play(SHOW.results * 1000);
    expect(lines().at(-1)).toBe('|Kyun|완주 못 함');
    expect([room().phase, app.menu.visible]).toEqual(['results', false]);
    await play(RESULTS_MS);
    expect([room().phase, screen()]).toEqual(['lobby', 'room']);
  });

  it('친구가 모두 포기하면 끝까지 달린 내가 1위다', async () => {
    await race([FRIEND, CROWD[1]!]);
    for (const f of friends) f.send({ t: 'stop', distance: 50 });
    await play(500);
    expect([room().phase, app.game.racing], '나는 아직 달린다').toEqual(['race', true]);
    cross(app.game.room!);
    await play(500);
    expect(await caption()).toContain('WINNER');
    await play(SHOW.results * 1000);
    expect(lines().map((l) => l.replace(/\d:\d\d\.\d+/, 'T'))).toEqual(['1|Kyun|T', '|민수_02|완주 못 함', '|새벽|완주 못 함']);
  });
});

describe('먼저 나간다', { timeout: 120_000 }, () => {
  it('다른 사람이 달리는 동안의 Enter는 듣지 않는다. 닫힌 뒤 Enter면 바로 대기실이고, 거기서 새 판을 출발할 수 있다', async () => {
    await race();
    cross(app.game.room!);
    await play(SHOW.results * 1000 + 500);
    press('Enter');
    await play(500);
    expect([app.menu.visible, foot()]).toEqual([false, expect.not.stringContaining('Enter')]);
    arrive(friends[0]!);
    await play(500);
    expect(foot()).toContain('Enter지금 돌아가기');
    press('Enter');
    await play(FRAME * 2);
    expect([app.menu.visible, board() !== null], '어두워지는 동안 결과표가 남는다').toEqual([false, true]);
    await play(500);
    expect([room().phase, screen(), board()]).toEqual(['results', 'room', null]);
    await play(RESULTS_MS);
    expect([room().phase, screen()]).toEqual(['lobby', 'room']);
    friends[0]!.send({ t: 'ready', on: true });
    await play(500);
    await start();
    expect([screen(), board(), document.querySelector('.hud.is-cinema')]).toEqual([undefined, null, null]);
  });

  it('먼저 나온 방장은 손님이 모두 준비했으면 결과를 보이는 동안에도 바로 출발한다', async () => {
    await race([FRIEND, CROWD[1]!]);
    const { goAt } = room().race!;
    cross(app.game.room!);
    for (const f of friends) arrive(f);
    await play(SHOW.results * 1000 + 500);
    press('Enter');
    await play(800);
    friends[0]!.send({ t: 'ready', on: true });
    await play(600);
    press('Enter'); // 한 사람은 아직 결과표를 보고 있다
    await play(300);
    expect([room().phase, room().race!.goAt === goAt, screen()]).toEqual(['results', true, 'room']);
    friends[1]!.send({ t: 'ready', on: true });
    await play(600);
    press('Enter');
    await play(1500);
    expect([room().phase, app.menu.visible, app.game.room?.goAt === goAt]).toEqual(['race', false, false]);
    await play(room().race!.goAt - app.room.client!.time.now() + 1000);
    expect([app.game.underway, board(), document.querySelector('.hud.is-cinema')]).toEqual([true, null, null]);
  });

  it.each([['Enter로 나오며 한 번 더', 300], ['저절로 돌아온 직후에', 100]])('결과표에서 누르던 Enter는 대기실의 버튼을 누르지 않는다(%s): 방장의 「출발」', async (how, wait) => {
    await race();
    const { goAt } = room().race!;
    cross(app.game.room!);
    arrive(friends[0]!);
    await play(SHOW.results * 1000 + 500);
    friends[0]!.send({ t: 'ready', on: true }); // 손님은 먼저 나가 다음 판을 준비했다
    await play(1000); // 「출발」이 방금 열려 듣지 않는 것이 아니다
    await comeBack(how, wait);
    press('Enter');
    await play(700);
    expect([screen(), room().race === null || room().race!.goAt === goAt], '아직 출발하지 않았다').toEqual(['room', true]);
    press('Enter');
    await play(1500);
    expect([room().phase, app.menu.visible], '0.5초 뒤에는 듣는다').toEqual(['race', false]);
  });

  it.each([['Enter로 나오며 한 번 더', 300], ['저절로 돌아온 직후에', 100]])('결과표에서 누르던 Enter는 대기실의 버튼을 누르지 않는다(%s): 손님의 「준비」', async (how, wait) => {
    await gather([FRIEND, CROWD[1]!]);
    const ready = (): boolean => room().seats.find((s) => s.id === ME.id)!.ready;
    server.net(ME.id, false); // 끊긴 사이에 방장이 친구에게 넘어간다
    for (let t = 0; t < 60_000 && friends[0]!.state().room!.hostId === ME.id; t += 500) await play(500);
    server.net(ME.id, true);
    for (let t = 0; t < 60_000 && app.room.view()!.link.at !== 'on'; t += 500) await play(500);
    app.room.send({ t: 'ready', on: true });
    await play(1500);
    friends.find((f) => f.state().you === room().hostId)!.send({ t: 'start', without: [] });
    await play(1000);
    await play(room().race!.goAt - app.room.client!.time.now() + 2000);
    cross(app.game.room!);
    for (const f of friends) arrive(f);
    await play(SHOW.results * 1000 + 800);
    await comeBack(how, wait);
    press('Enter');
    await play(700);
    expect([screen(), ready()]).toEqual(['room', false]);
    press('Enter');
    await play(500);
    expect(ready(), '0.5초 뒤에는 듣는다').toBe(true);
  });

  it('대기실로 돌아가느라 어두워지는 사이에 새 판이 출발하면 메뉴 없이 그 판으로 간다', async () => {
    await race();
    const { goAt } = room().race!;
    cross(app.game.room!);
    arrive(friends[0]!);
    await play(1000);
    friends[0]!.send({ t: 'ready', on: true }); // 다음 판의 「미리 준비」
    await play(RESULTS_MS + 2000, () => room().phase === 'lobby');
    expect([app.menu.visible, board() !== null]).toEqual([false, true]);
    app.room.send({ t: 'start', without: [] });
    await play(2 * FRAME, () => room().phase === 'race');
    expect([room().phase, app.game.room?.goAt], '아직 어두워지는 중이다').toEqual(['race', goAt]);
    await play(1500);
    expect([app.menu.visible, app.game.room?.goAt, board()]).toEqual([false, room().race!.goAt, null]);
    expect(room().race!.goAt).not.toBe(goAt);
    await play(8000);
    expect(app.game.underway).toBe(true);
  });
});

describe('인터넷이 끊긴 채 들어왔다', { timeout: 120_000 }, () => {
  const mine = () => room().race?.runners.find((r) => r.id === ME.id);

  it('순위를 말하지 않고 연결을 기다린다. 이어지면 그 기록으로 순위가 정해진다', async () => {
    await race();
    server.net(ME.id, false);
    await play(500);
    cross(app.game.room!);
    await play(1500);
    expect(await caption()).toMatch(/^FINISH0:0\d\.\d+다시 연결하는 중입니다\.$/);
    await play(2000);
    expect(foot()).toContain('Enter지금 돌아가기');
    server.net(ME.id, true);
    await play(9000, () => mine()?.ms != null);
    await play(500);
    expect(mine()!.ms).toBeCloseTo(app.game.room!.ms!, 3);
    arrive(friends[0]!);
    await play(1000);
    expect(lines()).toEqual([expect.stringMatching(/^1\|Kyun\|/), expect.stringMatching(/^2\|민수_02\|/)]);
  });

  it('기다리지 않고 Enter로 나가도 기록은 이어진 뒤에 닿는다', async () => {
    await race();
    server.net(ME.id, false);
    await play(500);
    cross(app.game.room!);
    await play(FRAME);
    const { ms } = app.game.room!;
    await play(4000);
    press('Enter');
    await play(600);
    expect([screen(), app.game.inMenu]).toEqual(['room', true]);
    await play(2000);
    expect([mine()!.ms, mine()!.out], '방은 아직 내가 달리는 줄 안다').toEqual([null, false]);
    expect([...document.querySelectorAll('.mn:not(.mn-gone) .rm-seat')].map((s) => /\d\/\d랩/.test(text(s))), '랩이 보이는 줄: 나 · 달리는 친구').toEqual([false, true]);
    expect([...document.querySelectorAll('.car-tags:not([hidden]) .car-tag')].map(text), '내 차만 이름표를 달고 서 있다').toEqual([expect.stringContaining('Kyun')]);
    server.net(ME.id, true);
    await play(9000, () => mine()?.ms != null);
    expect(mine()!.ms).toBeCloseTo(ms!, 3);
  });
});
