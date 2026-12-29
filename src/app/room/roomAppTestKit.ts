import type { WebGLRenderer } from 'three';
import { expect, vi } from 'vitest';
import { CARS } from '../../data/cars';
import { ACCOUNT_KEY } from '../../online/account';
import { RoomClient } from '../../online/room/client';
import { HostWire } from '../../online/room/clientTestKit';
import { readHello } from '../../online/room/hello';
import { BUDGET, RoomHost } from '../../online/room/roomHost';
import type { RoomCore } from '../../online/room/state';
import { ROOM_BUILD } from '../../online/room/version';
import { ACCOUNT_HEADER, type MyRecordsAnswer } from '../../online/types';
import { App } from '../App';
import { parseLaunchParams } from '../launchParams';

/** 진짜 App을 진짜 방 규칙(RoomHost)에 잇는 시험 도구(시험 파일만 가져다 쓴다). 가짜는 인터넷과 시계뿐이다. */

export const ME = { id: 7, nickname: 'Kyun' }, FRIEND = { id: 8, nickname: '민수_02' };
const RECORDS: MyRecordsAnswer = {
  ...ME, challenge: [],
  race: [{ trackId: 'coast', best: { lapMs: 70_000, carId: 'mazda-rx7', timeOfDay: 'day', weather: 'clear', date: '2026-12-13T00:00:00.000Z' }, races: 1, wins: 1, distanceKm: 3.5 }],
};
const ROOM_URL = 'wss://room.test';
export const CODE = '482913';
/** 한쪽 길의 인터넷 지연과 화면 한 장의 시간(ms). */
const LAG = 40;
export const FRAME = 50;

/** 조작 묶음(바이트)까지 나르는 줄. */
class Wire extends HostWire {
  private readonly bytes: (bytes: Uint8Array) => void;
  constructor(up: (data: string | Uint8Array) => void, down: (fn: () => void) => void, gone: () => void) {
    super(up, down, gone);
    this.bytes = up;
    const { host } = this, text = host.send;
    host.send = (data) => text((typeof data === 'string' ? data : data.slice().buffer) as string);
  }
  override send(data: string | Uint8Array): void {
    if (typeof data === 'string') super.send(data);
    else if (this.readyState === 1) this.bytes(data.slice());
  }
}

/** 방 하나. */
export interface RoomServer {
  /** 그 주소의 소켓을 잇는다. */
  open(url: string): Wire;
  /** 그 사람의 인터넷을 끊거나(false) 다시 살린다. 다시 잇는 것은 그쪽 게임의 일이다. */
  net(id: number, on: boolean): void;
  /** 방이 그 사람의 연결을 이 까닭으로 닫는다. */
  close(id: number, code: number): void;
}

function roomServer(): RoomServer {
  let core: RoomCore | null = null, serial = 0, alarm: ReturnType<typeof setTimeout> | undefined;
  const host: RoomHost = new RoomHost({
    load: () => core, save: (c) => { core = c; }, wipe: () => { core = null; },
    wake(at) {
      clearTimeout(alarm);
      if (at !== null) alarm = setTimeout(() => host.alarm(), Math.max(0, at - Date.now()));
    },
    sockets: () => [], now: () => Date.now(), seed: () => 77, budget: () => BUDGET.open,
  });
  const soon = (fn: () => void): void => void setTimeout(fn, LAG);
  const wires = new Map<number, Wire>(), offline = new Set<number>();
  /** 재입장 토큰의 주인. */
  const owners = new Map<string, number>();
  return {
    open(url) {
      const q = new URL(url).searchParams, token = q.get('resume');
      const ticket = token === null ? (JSON.parse(q.get('ticket')!) as { id: number; nick: string; use: 'create' | 'join' }) : undefined;
      const id = ticket?.id ?? owners.get(token!)!;
      const wire: Wire = new Wire((data) => soon(() => host.message(wire.host, data)), soon, () => soon(() => host.closed(wire.host)));
      if (offline.has(id)) {
        soon(() => wire.cut());
        return wire;
      }
      wires.set(id, wire);
      const fresh = `${++serial}`;
      owners.set(fresh, id);
      soon(() => host.enter(wire.host, {
        hello: readHello(q.get('hello')!), resume: { token: fresh, hash: `hash-${fresh}` },
        pass: ticket ? { v: 1, aud: 'room', exp: Date.now() + 1e9, iat: Date.now() + serial, code: CODE, ...ticket } : { hash: `hash-${token}` },
      }));
      return wire;
    },
    net(id, on) {
      if (on) return void offline.delete(id);
      offline.add(id);
      wires.get(id)?.cut();
    },
    close: (id, code) => wires.get(id)!.host.close(code),
  };
}

const ticketOf = ({ id, nickname }: typeof ME, use: 'create' | 'join') => ({ code: CODE, url: ROOM_URL, ticket: JSON.stringify({ id, nick: nickname, use }) });
/** 게임을 둘 열면 요청의 계정 번호로 가린다. */
const ticketFor = (account: string | null) => (account === String(FRIEND.id) ? ticketOf(FRIEND, 'join') : ticketOf(ME, 'create'));

/** 게임을 둘 열어도 서로의 가짜를 부르지 않게 처음 것을 쥔다. */
const real = window.fetch.bind(window);

export const inside = (a: App) => a.game as unknown as { pipeline: { render(): void }; reveal?: unknown; timer: { update(time: number): void }; frame(time: number): void; compileHidden(): void };

/**
 * 로그인하고 「내 기록」까지 받아 둔 게임. 부른 /api를 asked에 적는다.
 * 그리기 고리는 돌지 않고(프레임은 시험이 민다) 그림도 그리지 않는다 — 이 묶음의 렌더러는 CPU라 한 장에 0.1초가 넘는다.
 * who = 이 게임에 로그인한 사람(둘을 열면 나중 것이 친구다).
 */
export async function openGame(asked: string[], who = ME): Promise<App> {
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(who));
  vi.spyOn(window, 'fetch').mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.startsWith('/api/')) return real(input, init);
    const what = `${init?.method ?? 'GET'} ${url.pathname}`;
    asked.push(what);
    const body = what === 'GET /api/records' ? { ...RECORDS, ...who } : what === 'POST /api/room' ? ticketFor(new Headers(init?.headers).get(ACCOUNT_HEADER)) : { ok: true };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  });
  const canvas = document.createElement('canvas'), ui = document.createElement('div');
  document.body.append(canvas, ui);
  const app = new App(canvas, ui, parseLaunchParams('?quality=low&devmodel=1&perfcheck=0'), '');
  const game = inside(app);
  vi.spyOn(game.pipeline, 'render').mockImplementation(() => {});
  // 서킷을 바꿀 때 셰이더를 먼저 만드는 것도 건너뛴다(trackSwap 시험이 본다): 만드는 데는 진짜 시간이 드는데 가림막의 시계는 가짜라, 걷히는 때가 돌릴 때마다 달라진다.
  vi.spyOn(game, 'compileHidden').mockImplementation(() => {});
  // 첫 화면이 밝아질 때 앱이 「내 기록」을 한 번 맞춘다: 방에 들어가기 전의 일이라 먼저 끝낸다
  await vi.waitFor(() => {
    game.frame(performance.now());
    expect(game.reveal).toBeUndefined();
  }, { timeout: 60_000, interval: 50 });
  await app.sync.sync();
  return app;
}

export function closeGame(app: App): void {
  app.room.leave();
  app.menu.hide();
  const { renderer } = app.game as unknown as { renderer: WebGLRenderer };
  renderer.setAnimationLoop(null);
  renderer.dispose();
  renderer.forceContextLoss();
}

/** 가짜 시계로 ms를 보낸다. */
export const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

/** 방을 만들고 친구들이 들어와 준비했다. 여기서부터 시계는 가짜다(vi.useRealTimers · vi.unstubAllGlobals로 되돌린다). */
export async function meet(app: App, { who = [FRIEND], ai = true }: { who?: readonly (typeof ME)[]; ai?: boolean } = {}): Promise<{ server: RoomServer; friend: RoomClient; friends: RoomClient[] }> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  inside(app).timer.update(performance.now()); // 가짜 시계는 0부터 간다: 게임이 시간을 거꾸로 세지 않게
  const server = roomServer(), RealSocket = WebSocket;
  vi.stubGlobal('WebSocket', function (url: string, protocols?: string) {
    return url.startsWith(ROOM_URL) ? server.open(url) : new RealSocket(url, protocols);
  });
  app.room.create();
  // 입장권의 본문을 읽는 데는 진짜 시간이 든다: 정한 만큼이 아니라 방에 설 때까지 기다린다
  for (let k = 0; k < 200 && !app.room.view()?.room; k++) await pass(FRAME);
  await pass(3000);
  const config = { ...app.room.view()!.room!.config, trackId: 'coast', laps: 1, weather: 'clear' };
  const car = CARS.find((c) => c.carClass === 'S')!;
  const friends = who.map((one) => new RoomClient({
    want: { code: CODE }, build: ROOM_BUILD, car: { carId: car.id, paint: null, carClass: car.carClass }, config,
    enter: () => Promise.resolve({ ok: true, value: ticketOf(one, 'join') }),
    open: server.open, now: () => performance.now(), random: () => 0.5,
    later(fn, ms) {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
  }));
  app.room.send({ t: 'config', config });
  if (ai) app.room.send({ t: 'ai', add: true });
  await pass(8000);
  for (const friend of friends) friend.send({ t: 'ready', on: true });
  await pass(1000);
  return { server, friend: friends[0]!, friends };
}
