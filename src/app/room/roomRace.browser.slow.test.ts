import { Scene, type WebGLRenderer } from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { carById, CARS } from '../../data/cars';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import { ACCOUNT_KEY } from '../../online/account';
import { RoomClient } from '../../online/room/client';
import { HostWire } from '../../online/room/clientTestKit';
import { readHello } from '../../online/room/hello';
import type { RaceView } from '../../online/room/protocol';
import { BUDGET, RoomHost } from '../../online/room/roomHost';
import type { RoomCore } from '../../online/room/state';
import { ROOM_BUILD } from '../../online/room/version';
import type { MyRecordsAnswer } from '../../online/types';
import { accountKey } from '../../save/accountKeys';
import { AiDriver } from '../../sim/ai/driver';
import { buildRacingLine } from '../../sim/ai/racingLine';
import { SIM_STEP } from '../../sim/step';
import { buildTrack } from '../../sim/track/track';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput, FULL_ASSISTS } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { App } from '../App';
import { parseLaunchParams } from '../launchParams';
import { Rivals } from '../Rivals';
import { RoomSession } from './roomSession';

/**
 * 친구 방의 판은 아무것도 남기지 않는다(설계 5-2): 끝까지 달리는 동안 localStorage 쓰기 0 · /api 요청 0 · 계정 사본 그대로.
 * 로그인한 진짜 App의 방 연결에 진짜 방 규칙(RoomHost)과 친구 한 명을 잇는다. 가짜는 인터넷과 시계뿐이다.
 */

const ME = { id: 7, nickname: 'Kyun' }, FRIEND = { id: 8, nickname: '민수_02' };
const RECORDS: MyRecordsAnswer = {
  ...ME, challenge: [],
  race: [{ trackId: 'coast', best: { lapMs: 70_000, carId: 'mazda-rx7', timeOfDay: 'day', weather: 'clear', date: '2026-12-13T00:00:00.000Z' }, races: 1, wins: 1, distanceKm: 3.5 }],
};
const ROOM_URL = 'wss://room.test', CODE = '482913';
/** 한쪽 길의 인터넷 지연과 화면 한 장의 시간(ms). */
const LAG = 40, FRAME = 50;

const track = buildTrack(COAST_CIRCUIT.layout);
const line = buildRacingLine(track, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 });

/** 자세(바이트)까지 나르는 줄. */
class Wire extends HostWire {
  private readonly pose: (bytes: Uint8Array) => void;
  constructor(up: (data: string | Uint8Array) => void, down: (fn: () => void) => void) {
    super(up, down);
    this.pose = up;
    const { host } = this, text = host.send;
    host.send = (data) => text((typeof data === 'string' ? data : data.slice().buffer) as string);
  }
  override send(data: string | Uint8Array): void {
    if (typeof data === 'string') super.send(data);
    else if (this.readyState === 1) this.pose(data.slice());
  }
}

/** 방 하나. 부르면 그 주소의 소켓을 잇는다. */
function roomServer(): (url: string) => Wire {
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
  return (url) => {
    const q = new URL(url).searchParams;
    const wire: Wire = new Wire((data) => soon(() => host.message(wire.host, data)), soon);
    soon(() => host.enter(wire.host, {
      hello: readHello(q.get('hello')!), resume: { token: `${++serial}`, hash: `hash-${serial}` },
      pass: { v: 1, aud: 'room', exp: Date.now() + 1e9, iat: Date.now() + serial, code: CODE, ...(JSON.parse(q.get('ticket')!) as { id: number; nick: string; use: 'create' | 'join' }) },
    }));
    return wire;
  };
}

const ticketOf = ({ id, nickname }: typeof ME, use: 'create' | 'join') => ({ code: CODE, url: ROOM_URL, ticket: JSON.stringify({ id, nick: nickname, use }) });

/** 한 PC가 달리는 판. 화면 한 장마다 update를 부른다. */
interface Driving { update(): void; ms(): number | null }

/** RoomSession으로 끝까지 달리는 PC(운전은 AI). */
function drive(client: RoomClient, race: RaceView, id: number, pace: number): Driving & { session: RoomSession } {
  const car = new Vehicle(calibrate(carById(race.runners.find((r) => r.id === id)!.carId)!));
  const ai = new Rivals(new Scene(), track, line);
  const driver = new AiDriver(track, line, car, { pace, seed: id, gripScale: 1 });
  const session = new RoomSession(race, {
    client, track, startS: COAST_CIRCUIT.startS, gripScale: 1, assists: FULL_ASSISTS, car, ai, devModel: true,
    drive: (cars, input) => driver.update(SIM_STEP, cars, input),
  });
  return { session, update: () => void session.update(emptyInput()), ms: () => session.ms };
}

let app: App | undefined;
beforeAll(async () => {
  await page.viewport(320, 180);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  if (!app) return;
  app.room.leave();
  app.menu.hide();
  const { renderer } = app.game as unknown as { renderer: WebGLRenderer };
  renderer.setAnimationLoop(null);
  renderer.dispose();
  renderer.forceContextLoss();
  app = undefined;
});

const inside = (a: App) => a.game as unknown as { pipeline: { render(): void }; reveal?: unknown; frame(time: number): void };

/** 로그인하고 「내 기록」까지 받아 둔 게임. 부른 /api를 asked에 적는다. */
async function open(asked: string[]): Promise<App> {
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(ME));
  const real = window.fetch.bind(window);
  vi.spyOn(window, 'fetch').mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.startsWith('/api/')) return real(input, init);
    const what = `${init?.method ?? 'GET'} ${url.pathname}`;
    asked.push(what);
    const body = what === 'GET /api/records' ? RECORDS : what === 'POST /api/room' ? ticketOf(ME, 'create') : { ok: true };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  });
  const canvas = document.createElement('canvas'), ui = document.createElement('div');
  document.body.append(canvas, ui);
  const search = '?quality=low&devmodel=1&perfcheck=0';
  app = new App(canvas, ui, parseLaunchParams(search), '');
  // start를 부르지 않아 게임의 그리기 고리는 돌지 않는다: 프레임은 시험이 민다. 그림은 보지 않는다(이 묶음의 렌더러는 CPU라 한 장에 0.1초가 넘는다)
  const game = inside(app);
  vi.spyOn(game.pipeline, 'render').mockImplementation(() => {});
  // 첫 화면이 밝아질 때 앱이 「내 기록」을 한 번 맞춘다: 방에 들어가기 전의 일이라 먼저 끝낸다
  await vi.waitFor(() => {
    game.frame(performance.now());
    expect(game.reveal).toBeUndefined();
  }, { timeout: 60_000, interval: 50 });
  await app.sync.sync();
  return app;
}

/**
 * 방을 만들고 친구와 한 바퀴를 끝까지 달린 뒤 대기실로 돌아온다. mine = 출발 소식을 듣고 내 차를 달리게 하는 쪽.
 * 방에 들어간 뒤부터 돌아올 때까지의 저장과 요청을 돌려준다.
 */
async function playRace(mine: (app: App, race: RaceView) => Driving) {
  const asked: string[] = [], writes: string[] = [];
  const app = await open(asked);
  expect(localStorage.getItem(accountKey(ME.id, 'race'))).toContain('70000');

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  const server = roomServer(), RealSocket = WebSocket;
  vi.stubGlobal('WebSocket', function (url: string, protocols?: string) {
    return url.startsWith(ROOM_URL) ? server(url) : new RealSocket(url, protocols);
  });
  const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

  app.room.create();
  // 입장권의 본문을 읽는 데는 진짜 시간이 든다: 정한 만큼이 아니라 방에 설 때까지 기다린다
  for (let k = 0; k < 200 && !app.room.view()?.room; k++) await pass(FRAME);
  await pass(3000);
  const config = { ...app.room.view()!.room!.config, trackId: 'coast', laps: 1, weather: 'clear' };
  const car = CARS.find((c) => c.carClass === 'S')!;
  const friend = new RoomClient({
    want: { code: CODE }, build: ROOM_BUILD, car: { carId: car.id, paint: null, carClass: car.carClass }, config,
    enter: () => Promise.resolve({ ok: true, value: ticketOf(FRIEND, 'join') }),
    open: server, now: () => performance.now(), random: () => 0.5,
    later(fn, ms) {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
  });
  app.room.send({ t: 'config', config });
  app.room.send({ t: 'ai', add: true });
  await pass(8000);
  friend.send({ t: 'ready', on: true });
  await pass(1000);

  const before = JSON.stringify({ ...localStorage });
  asked.length = 0;
  for (const how of ['setItem', 'removeItem', 'clear'] as const) {
    const real = Storage.prototype[how] as (this: Storage, ...a: string[]) => void;
    vi.spyOn(Storage.prototype, how).mockImplementation(function (this: Storage, ...a: string[]) {
      if (this === localStorage) writes.push(`${how} ${a[0]}`);
      real.apply(this, a);
    });
  }

  let me: Driving | undefined, other: ReturnType<typeof drive> | undefined;
  app.room.on((news) => { if (news.t === 'go') me = mine(app, news.race); });
  friend.on((news) => { if (news.t === 'go') other = drive(friend, news.race, FRIEND.id, 0.9); });
  app.room.send({ t: 'start', without: [] });
  const phase = (): string => app.room.view()!.room!.phase;
  const run = async (until: () => boolean): Promise<void> => {
    for (let k = 0; k < 6000 && !until(); k++) {
      await pass(FRAME);
      me?.update();
      other?.update();
    }
    expect(until()).toBe(true);
  };
  await run(() => phase() === 'results');
  const { results } = app.room.view()!.room!;
  await run(() => phase() === 'lobby');
  expect(me!.ms(), '내 차가 결승까지 달렸다').not.toBeNull();
  // 달리는 동안 미뤄 둔 쓰기(DeferredWriter)가 있었다면 여기서 나간다
  app.menu.go('main');
  app.game.showMenu();
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pagehide'));
  await pass(2000);
  friend.leave();
  return { asked, writes, kept: JSON.stringify({ ...localStorage }) === before, results: results!, me: me!, other: other! };
}

describe('친구 방의 판은 아무것도 남기지 않는다', () => {
  it('방 판 묶음(RoomSession)으로 친구 · AI와 끝까지 달리는 동안 저장도 요청도 없고, 두 화면의 순위와 공식 결과가 같다', { timeout: 300_000 }, async () => {
    let session: RoomSession | undefined;
    const got = await playRace((app, race) => {
      const mine = drive(app.room.client!, race, ME.id, 0.97);
      ({ session } = mine);
      return mine;
    });
    expect({ writes: got.writes, asked: got.asked, kept: got.kept }).toEqual({ writes: [], asked: [], kept: true });

    expect(session!.race.entrants.length).toBe(2); // 나와 AI 하나
    expect(got.results.map(({ id, rank, ms }) => ({ id, rank, ms }))).toEqual([
      { id: ME.id, rank: 1, ms: got.me.ms() },
      { id: FRIEND.id, rank: 2, ms: got.other.ms() },
    ]);
    // 자세가 오갔다: 먼저 들어온 내 차는 친구 화면에서 결승 뒤에도 달린다. 마지막 사람이 들어오면 방이 곧 결과로 넘어가 그 뒤의 자세는 오지 않는다
    const heard = ({ runners, me }: RoomSession): number => runners[1 - me]!.log.lastTick * SIM_STEP * 1000;
    expect(heard(got.other.session)).toBeGreaterThan(got.me.ms()! + 200);
    expect(heard(session!)).toBeGreaterThan(got.other.ms()! - 300);
    const ids = ({ order, runners }: RoomSession): number[] => order.order.map((i) => runners[i]!.id);
    expect([ids(session!), ids(got.other.session)]).toEqual([[ME.id, FRIEND.id], [ME.id, FRIEND.id]]);
  });

  it('게임(Game.startRoom)으로 끝까지 달려도 저장도 요청도 없고, 화면의 순위가 공식 결과와 같다', { timeout: 300_000 }, async () => {
    const finished = vi.fn();
    const got = await playRace((app, race) => {
      const { game, room } = app;
      const { onRaceFinished } = game;
      game.onRaceFinished = (r) => {
        finished();
        onRaceFinished?.(r);
      };
      Object.assign(game, { autopilot: true }); // 주소의 autopilot은 메뉴를 건너뛰어 방에 들어갈 수 없다
      game.startRoom(race, room.client!);
      const { room: mine } = game;
      return { update: () => inside(app).frame(performance.now()), ms: () => mine!.ms };
    });
    expect({ writes: got.writes, asked: got.asked, kept: got.kept }).toEqual({ writes: [], asked: [], kept: true });
    expect(finished).not.toHaveBeenCalled();
    expect(got.results.map(({ id, rank, ms }) => ({ id, rank, ms }))).toEqual([
      { id: ME.id, rank: 1, ms: got.me.ms() },
      { id: FRIEND.id, rank: 2, ms: got.other.ms() },
    ]);
  });
});
