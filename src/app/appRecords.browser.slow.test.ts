import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { ACCOUNT_KEY } from '../online/account';
import type { MyRecordsAnswer } from '../online/types';
import { accountKey } from '../save/accountKeys';
import { SAVE_KEY } from '../save/store';
import { GUEST_RACE_NOTE } from '../ui/copy';
import { retryKeyLabel } from '../ui/kit/platform';
import { App } from './App';
import { parseLaunchParams } from './launchParams';

/**
 * App의 계정 기록 연결(계획 Task 2.7)을 실제 게임으로 본다: 「내 기록」은 첫 화면 공개가 시작된 뒤에야 묻고(설계 9-2 속도 조건),
 * 주행 중(카운트다운·경주)에는 계정 사본을 저장소에 쓰지 않다가 결승하면 쓴다. 게임 전체를 짓는 무거운 시험이라 browser-slow에서 돈다.
 * 그리기 고리(start)를 돌리지 않고 프레임을 직접 넘긴다. /api만 가짜로 답한다(에셋 받기는 그대로).
 */

const ME = { id: 7, nickname: '달리는사람' };
const RACE = '?ai=0&laps=1&autopilot=1&timescale=8&quality=low&devmodel=1&perfcheck=0&tod=day&weather=clear';
/** 결과 화면의 조작 안내 줄(손님이면 끝에 「L 로그인」). */
const RESULT_KEYS = `${retryKeyLabel()}다시 시작M트랙·차 바꾸기Esc메뉴로`;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** 서버의 「내 기록」 답: 해안 코스 레이스 한 판. */
const RECORDS: MyRecordsAnswer = {
  ...ME,
  challenge: [],
  race: [{ trackId: 'coast', best: { lapMs: 70_000, carId: 'mazda-rx7', timeOfDay: 'day', weather: 'clear', date: '2026-12-13T00:00:00.000Z' }, races: 1, wins: 1, distanceKm: 3.5 }],
};

let asked: string[];
let writes: { key: string; racing: boolean }[];
let app: App | undefined;
/** 지금 앱의 UI 뿌리(앞 시험의 앱도 문서에 남아 있어 여기서만 찾는다). */
let ui: HTMLElement;

beforeAll(async () => {
  await page.viewport(320, 180);
});

beforeEach(() => {
  localStorage.clear();
  asked = [];
  writes = [];
  const real = window.fetch.bind(window);
  vi.spyOn(window, 'fetch').mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.startsWith('/api/')) return real(input, init);
    asked.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    const body = url.pathname === '/api/records' ? RECORDS : { ok: true };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  });
  const set = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    writes.push({ key, racing: app?.game.racing ?? false });
    set.call(this, key, value);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  app = undefined;
  localStorage.clear();
});

/** 새 앱(화면에 캔버스·UI를 붙인다). */
function open(search: string): App {
  const canvas = document.createElement('canvas');
  ui = document.createElement('div');
  document.body.append(canvas, ui);
  app = new App(canvas, ui, parseLaunchParams(search), search);
  return app;
}

/** 프레임을 넘긴다(한 프레임 0.1초 — 배속이면 그만큼). until이 참이 되면 멈춘다. */
async function frames(a: App, until: () => boolean, max: number): Promise<void> {
  const g = a.game as unknown as { frame(time: number): void };
  let time = performance.now();
  for (let k = 0; k < max && !until(); k++) {
    time += 100;
    g.frame(time);
    await wait(0);
  }
}

/** 「내 기록」(GET /api/records) 답을 붙잡아 둔다: 돌려준 함수를 부르면 그때까지 온 요청에 RECORDS로 답한다. */
function holdRecords(): () => void {
  const waiting: (() => void)[] = [];
  const fetchSpy = vi.mocked(window.fetch);
  const respond = fetchSpy.getMockImplementation()!;
  fetchSpy.mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.pathname !== '/api/records' || (init?.method ?? 'GET') !== 'GET') return respond(input, init);
    asked.push(`GET ${url.pathname}`);
    return new Promise((done) => waiting.push(() => done(new Response(JSON.stringify(RECORDS), { status: 200 }))));
  });
  return () => waiting.splice(0).forEach((answer) => answer());
}

const accountWrites = (): { key: string; racing: boolean }[] => writes.filter((w) => w.key.startsWith('apex-overdrive:acct:'));

describe('App — 계정 기록', () => {
  it('메뉴로 시작하면 첫 화면 공개가 시작되기 전에는 「내 기록」을 묻지 않고, 시작되면(Game.onRevealBegin) 묻는다', { timeout: 300_000 }, async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(ME));
    const a = open('?quality=low&perfcheck=0');
    expect(a.menu.visible, '메뉴로 시작').toBe(true);
    let atReveal: string[] | undefined;
    const begin = a.game.onRevealBegin!;
    a.game.onRevealBegin = () => {
      atReveal = [...asked];
      begin();
    };
    // 가림막 아래 메뉴 프레임(차·하늘을 기다린다). 끝까지 기다리면 메뉴 프레임이 200개 넘게 들어 그 전에 공개를 직접 시작한다.
    await frames(a, () => atReveal !== undefined, 40);
    await wait(300);
    if (atReveal === undefined) {
      expect(asked).toEqual([]);
      a.game.onRevealBegin();
    }
    expect(atReveal).toEqual([]);
    await vi.waitFor(() => expect(asked).toEqual(['GET /api/records']));
  });

  it('로그인한 레이스: 첫 프레임 뒤에 받은 서버 답·사본 쓰기는 주행 중이라 미뤘다가 결승하면 쓰고, 그 판은 계정 사본에 남아 보낸다', { timeout: 300_000 }, async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(ME));
    const a = open(RACE);
    expect(a.game.racing).toBe(true);
    // 주소로 바로 달리면 첫 프레임 뒤(Game.firstFrame → setTimeout)에 「내 기록」을 받는다. 그리기 고리는 돌리지 않는다(프레임은 직접 넘긴다).
    vi.spyOn(a.game, 'start').mockImplementation(() => {});
    a.start();
    expect(asked, '첫 프레임 전에는 묻지 않는다').toEqual([]);
    await frames(a, () => false, 1);
    // 주행 중에 답이 온다 — 두 사본에 합치지만 저장소에는 쓰지 않는다(막 지은 장면이 에셋을 푸는 동안이라 답 처리가 늦을 수 있다).
    await vi.waitFor(() => expect(a.sync.status).toBe('ready'), { timeout: 60_000 });
    expect(asked).toEqual(['GET /api/records']);
    expect(a.records.current?.race.stats().races).toBe(1);
    expect(accountWrites()).toEqual([]);
    await frames(a, () => a.menu.visible, 400);
    expect(a.menu.visible, '결승해 결과 화면이 떴다').toBe(true);
    expect(a.game.racing).toBe(false);
    expect(accountWrites().filter((w) => w.racing), '주행 중 계정 사본 쓰기').toEqual([]);
    const stored = JSON.parse(localStorage.getItem(accountKey(ME.id, 'race'))!) as { server: unknown; local: unknown[] };
    expect(stored.server).not.toBeNull();
    expect(stored.local).toHaveLength(1);
    expect(a.records.current?.race.stats().races).toBe(2);
    await vi.waitFor(() => expect(asked).toContain('POST /api/race'));
    // 손님 기록은 없다: 메인 저장에는 설정·마지막 고른 것·본 안내만
    expect(Object.keys(JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}'))).not.toContain('records');
    // 로그인한 레이스의 결과: 결과표 아래 한 줄도 「L 로그인」도 없다
    expect(ui.querySelector('.hud-results')).not.toBeNull();
    expect(ui.querySelector('.hud-results__note')).toBeNull();
    expect(ui.querySelector('.mn-bar')?.textContent).toBe(RESULT_KEYS);
  });

  it('로그인 전 레이스: 결승해도 기록 키가 없고 서버에 묻지도 보내지도 않는다 — 옛 공용 기록 도전 키(계정별 사본 전)는 시작할 때 지운다', { timeout: 300_000 }, async () => {
    localStorage.setItem('apex-overdrive:ghosts', '{"version":2,"slots":{}}');
    localStorage.setItem('apex-overdrive:ghosts:backup', '{"parts":{}}');
    const a = open(RACE);
    expect(localStorage.getItem('apex-overdrive:ghosts')).toBeNull();
    expect(localStorage.getItem('apex-overdrive:ghosts:backup')).toBeNull();
    await frames(a, () => a.menu.visible, 400);
    expect(a.menu.visible, '결승해 결과 화면이 떴다').toBe(true);
    expect(accountWrites()).toEqual([]);
    expect(Object.keys(localStorage).filter((k) => k.startsWith('apex-overdrive:acct:'))).toEqual([]);
    expect(asked).toEqual([]);
    // 손님 레이스의 결과: 결과표 아래 한 줄(다음 레이스부터 남는다) + 조작 안내 줄 끝 「L 로그인」(누르면 결과 화면 위 계정 화면)
    expect(ui.querySelector('.hud-results__note')?.textContent).toBe(GUEST_RACE_NOTE);
    expect(ui.querySelector('.mn-bar')?.textContent).toBe(`${RESULT_KEYS}L로그인`);
    // 결과 화면에서 로그인하면(계정 화면 · 다른 탭) 한 줄도 L도 사라진다 — 결과표는 그대로(그 판은 기록하지 않는다)
    const row = ui.querySelector('.hud-results__row');
    a.account.set(ME);
    expect(ui.querySelector('.hud-results__note')).toBeNull();
    expect(ui.querySelector('.hud-results__row')).toBe(row);
    expect(ui.querySelector('.mn-bar')?.textContent).toBe(RESULT_KEYS);
  });

  it('로그인한 메뉴: 첫 화면이 밝아지기 전(받기가 아직 시작되지 않음)에 연 기록 화면도 이 PC에 사본이 없으면 처음부터 받는 중 — 「기록 없음」을 그렸다가 바꾸지 않는다', { timeout: 300_000 }, async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(ME));
    const answer = holdRecords();
    const a = open('?quality=low&perfcheck=0');
    a.menu.show('main');
    a.menu.go('records');
    expect(a.sync.status, '받기 시작 전').toBe('idle');
    expect(asked).toEqual([]);
    const sheet = ui.querySelector('.mn-rec__sheet');
    expect(ui.querySelectorAll('.mn-record .k-skel').length).toBeGreaterThan(0);
    expect(ui.querySelector('.mn-record__race')).toBeNull();
    // 밝아지기 시작하면 받는다: 받는 중으로 넘어가도 같은 빈 막대 그대로(다시 그리지 않는다), 답이 오면 채운다
    a.game.onRevealBegin?.();
    await vi.waitFor(() => expect(asked).toEqual(['GET /api/records']));
    expect(a.sync.status).toBe('loading');
    expect(ui.querySelector('.mn-rec__sheet')).toBe(sheet);
    answer();
    await vi.waitFor(() => expect(a.sync.status).toBe('ready'));
    expect(ui.querySelector('.k-skel')).toBeNull();
    expect(ui.querySelector('.mn-record__v.k-num')?.textContent).toBe('1:10.000');
  });

  it('로그인한 메뉴: 이 PC에 그 계정의 사본이 없으면 기록 화면은 받는 중(빈 막대) → 답이 오면 기록이 채워진다(같은 화면)', { timeout: 300_000 }, async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(ME));
    const answer = holdRecords();
    const a = open('?quality=low&perfcheck=0');
    a.game.onRevealBegin?.();
    await vi.waitFor(() => expect(a.sync.status).toBe('loading'));
    a.menu.show('main');
    a.menu.go('records');
    const screen = (): string | null | undefined => ui.querySelector('.mn')?.getAttribute('data-screen');
    expect(screen()).toBe('records');
    expect(ui.querySelectorAll('.mn-record .k-skel').length).toBeGreaterThan(0);
    expect(ui.querySelector('.mn-record__v.k-num')).toBeNull();
    answer();
    await vi.waitFor(() => expect(a.sync.status).toBe('ready'));
    expect(screen()).toBe('records');
    expect(ui.querySelector('.k-skel')).toBeNull();
    expect(ui.querySelector('.mn-record__v.k-num')?.textContent).toBe('1:10.000');
  });
});
