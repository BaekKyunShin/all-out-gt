import type { WebGLRenderer } from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { ACCOUNT_KEY } from '../online/account';
import { App } from './App';
import { parseLaunchParams } from './launchParams';
import { RoomLink } from './room/roomLink';

/** 게임이 쥐는 친구 방 연결이 App에 이어져 있나: 서버(fetch)만 가짜다. */
const apps: App[] = [];
const home = location.href;
/** 부른 주소 차례(「POST /api/room」). */
let asked: string[] = [];

/** 서버(/api) 답: 길마다 [상태, 몸통]. 없는 길은 500. 그 밖(에셋)은 그대로 받는다. */
function serve(answers: Record<string, [status: number, body: unknown]>): void {
  asked = [];
  const real = window.fetch.bind(window);
  vi.spyOn(window, 'fetch').mockImplementation((url, init) => {
    if (typeof url !== 'string' || !url.startsWith('/api/')) return real(url, init);
    const what = `${init?.method ?? 'GET'} ${url}`;
    asked.push(what);
    const [status, body] = answers[what] ?? [500, { error: 'server' }];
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
});
