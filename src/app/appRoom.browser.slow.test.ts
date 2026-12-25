import type { WebGLRenderer } from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { ACCOUNT_KEY } from '../online/account';
import { ROOM } from '../ui/menu/screens/roomScreenKit';
import { App } from './App';
import { parseLaunchParams } from './launchParams';
import { QUICK_START_KEY } from './quickStart';
import { RoomLink } from './room/roomLink';

/** 게임이 쥐는 친구 방 연결이 App에 이어져 있나: 서버(fetch)만 가짜다. */
const apps: App[] = [];
const home = location.href;
/** 부른 주소 차례(「POST /api/room」). */
let asked: string[] = [];

/** 서버(/api) 답: 길마다 [상태, 몸통]. null이면 답이 오지 않는다. 없는 길은 500. 그 밖(에셋)은 그대로 받는다. */
function serve(answers: Record<string, [status: number, body: unknown] | null>): void {
  asked = [];
  const real = window.fetch.bind(window);
  vi.spyOn(window, 'fetch').mockImplementation((url, init) => {
    if (typeof url !== 'string' || !url.startsWith('/api/')) return real(url, init);
    const what = `${init?.method ?? 'GET'} ${url}`;
    asked.push(what);
    const answer = answers[what];
    if (answer === null) return new Promise(() => {});
    const [status, body] = answer ?? [500, { error: 'server' }];
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  });
}

/** 게임 전체를 짓는다(차는 직접 만든 모델). 그리기 고리는 돌리지 않는다. */
function open(search: string): App {
  const canvas = document.createElement('canvas');
  const ui = document.createElement('div');
  document.body.append(canvas, ui);
  const query = `${search}&quality=low&devmodel=1&perfcheck=0`;
  const app = new App(canvas, ui, parseLaunchParams(query), search);
  apps.push(app);
  return app;
}

/** 방금 지은 게임의 메뉴(앞 시험의 것은 문서에 남아 있다). */
const menuOf = (): HTMLElement => [...document.querySelectorAll<HTMLElement>('.mn')].at(-1)!;

beforeAll(async () => {
  await page.viewport(320, 180);
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', home);
  for (const app of apps.splice(0)) {
    app.menu.hide();
    const r = (app.game as unknown as { renderer: WebGLRenderer }).renderer;
    r.setAnimationLoop(null);
    r.dispose();
    r.forceContextLoss();
    r.domElement.remove();
  }
});

describe('App — 친구 방 연결', () => {
  it('창이 보이는지와 차를 받는 중인지를 방에 알리고, 쿠키가 다른 계정이면 「내 기록」으로 계정을 바로잡는다', { timeout: 120_000 }, async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ id: 7, nickname: 'Kyun' }));
    serve({ 'POST /api/room': [409, { error: 'account' }], 'GET /api/records': [200, { id: 8, nickname: '민수_02', challenge: [], race: [] }] });
    const visible = vi.spyOn(RoomLink.prototype, 'setVisible'), loading = vi.spyOn(RoomLink.prototype, 'setLoading');
    const app = open('?');
    expect(visible).toHaveBeenCalledWith(true);
    await vi.waitFor(() => expect(loading).toHaveBeenLastCalledWith(false, undefined), { timeout: 30_000 });
    expect(asked).toEqual([]);

    app.room.enter('482913');
    expect(new URL(location.href).searchParams.get('room')).toBe('482913');
    await vi.waitFor(() => expect(app.account.id).toBe(8));
    expect(asked.slice(0, 2)).toEqual(['POST /api/room', 'GET /api/records']);
    expect(app.room.view()?.link).toEqual({ at: 'off', why: 'account' });
    app.room.leave();
    expect(new URL(location.href).searchParams.has('room')).toBe(false);
  });

  it('초대 주소로 온 손님: 방부터 확인하고 누구의 방인지 말하는 계정 카드. 닫으면 메인이고 주소의 코드도 지워진다', { timeout: 120_000 }, async () => {
    serve({ 'GET /api/room?code=482913': [200, { room: { host: '민수_02' } }] });
    history.replaceState(null, '', `${location.pathname}?room=482913`);
    const app = open('?room=482913');
    const menu = menuOf();
    await vi.waitFor(() => expect(menu.dataset.screen).toBe('account'));
    expect(menu.querySelector('.ol-card__reason')?.textContent?.replaceAll('\u00a0', ' ')).toBe('민수_02 님의 방은 로그인하면 들어갈 수 있습니다');
    expect(asked).toEqual(['GET /api/room?code=482913']);
    expect(location.search).toBe('?room=482913');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));
    expect(menu.dataset.screen).toBe('main');
    expect(app.room.view()).toBeNull();
    expect(location.search).toBe('');
  });

  it('초대 주소로 왔는데 방 서버가 답하지 않는다: 나와서 혼자 하는 레이스를 그대로 달린다', { timeout: 120_000 }, async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ id: 7, nickname: 'Kyun' }));
    serve({ 'POST /api/room': null });
    const app = open('?room=482913');
    const menu = menuOf();
    expect(menu.dataset.screen).toBe('friends');
    expect(asked).toContain('POST /api/room');
    const key = (code: string): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
    key('Escape');
    expect(menu.dataset.screen).toBe('main');
    app.menu.go('setup');
    key('Enter');
    // 장면이 다 선 뒤에 출발한다: 그리기 고리 대신 시험이 프레임을 돌린다.
    const { frame } = app.game as unknown as { frame(time: number): void };
    await vi.waitFor(() => {
      frame.call(app.game, performance.now());
      expect(app.game.racing).toBe(true);
    }, { timeout: 60_000 });
    expect(app.menu.visible).toBe(false);
  });

  it('방에서 품질을 낮추면 그 방으로 돌아올 표시를 남기고 다시 연다(출발하지 않는다)', { timeout: 120_000 }, () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ id: 7, nickname: 'Kyun' }));
    serve({});
    vi.spyOn(RoomLink.prototype, 'view').mockReturnValue({ code: '482913', link: { at: 'on' }, you: 7, room: ROOM });
    const app = open('?room=482913');
    const page = app as unknown as { quality: string; reopen(): void; applyQuality(level: string, kind: string): void };
    page.quality = 'high';
    const reopened: (string | null)[] = [];
    page.reopen = () => reopened.push(sessionStorage.getItem(QUICK_START_KEY));
    page.applyQuality('low', 'room');
    expect(reopened).toEqual(['room:482913']);
    expect(app.save.data.settings).toMatchObject({ quality: 'low', qualityCheck: 'answered' });
    expect(app.game.racing).toBe(false);
    // 그사이 방이 없어졌어도 혼자 하는 레이스로 다시 열지 않는다
    sessionStorage.clear();
    vi.mocked(RoomLink.prototype.view).mockReturnValue({ code: '482913', link: { at: 'off', why: 'kicked' }, you: 7, room: ROOM });
    page.applyQuality('low', 'room');
    expect(reopened).toEqual(['room:482913', null]);
  });

  it('방에서 품질을 낮추는데 저장할 수 없으면 출발하지 않고 방에 남는다', { timeout: 120_000 }, () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ id: 7, nickname: 'Kyun' }));
    serve({});
    vi.spyOn(RoomLink.prototype, 'view').mockReturnValue({ code: '482913', link: { at: 'on' }, you: 7, room: { ...ROOM, ai: [0, 1] } });
    const app = open('?room=482913');
    app.save.persistent = false;
    (app as unknown as { applyQuality(level: string, kind: string): void }).applyQuality('low', 'room');
    expect(menuOf().dataset.screen).toBe('room');
    expect(menuOf().querySelectorAll('.rm-seat .rm-ai'), '방의 AI를 뽑는 것도 이어져 있다').toHaveLength(2);
    expect(app.menu.visible).toBe(true);
    expect(app.game.racing).toBe(false);
  });

  it('새 버전이라 방에서 나왔을 때의 「새로 고침」: 레이스 주소로 연 페이지라도 그 방으로 돌아올 표시를 남기고 다시 연다. 만들던 방이면 돌아갈 곳이 없다', { timeout: 120_000 }, () => {
    serve({});
    const view = vi.spyOn(RoomLink.prototype, 'view').mockReturnValue({ code: '482913', link: { at: 'off', why: 'version' }, you: 7, room: null });
    const app = open('?laps=1');
    const reopened: (string | null)[] = [];
    // 진짜로 다시 열면 시험이 끝난다
    const page = app as unknown as { reopen(): void; menu: { on: { reload(): void } } };
    page.reopen = () => reopened.push(sessionStorage.getItem(QUICK_START_KEY));
    page.menu.on.reload();
    view.mockReturnValue({ code: null, link: { at: 'off', why: 'version' }, you: null, room: null });
    sessionStorage.clear();
    page.menu.on.reload();
    expect(reopened).toEqual(['room:482913', null]);
  });
});
