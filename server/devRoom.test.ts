import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Duplex } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer as createVite, preview } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { writeHello, type Hello } from '../src/online/room/hello';
import { CLOSE, PING, PONG, ROOM_PROTOCOL, type ClientMsg, type ServerMsg } from '../src/online/room/protocol';
import { RoomHost } from '../src/online/room/roomHost';
import { CONFIG, MIN } from '../src/online/room/roomTestKit';
import { LINE } from '../src/online/room/sheet';
import { encodeBatch, openNews } from '../src/online/room/sheetCodec';
import { newResumeToken, ROOM_SECRET_MIN, signTicket, TICKET_LIFE_MS, type Ticket } from '../src/online/room/ticket';
import type { RoomEntry } from '../src/online/types';
import { DEV_ONLY_ROOM_SECRET, DEV_ONLY_SALT, devApi, roomUpgrade } from './devApi';
import { openDevRooms, type DevRooms } from './devRoom';
import { handle } from './http/handlers';
import { enterRoom } from './rooms';
import { useMemoryDb } from './testKit';

/**
 * 개발용 방 서버: 진짜 HTTP 서버와 진짜 ws 소켓으로 본다. 방 규칙은 step · race, 한도는 roomHost 시험의 일이다.
 * 시간에 기대지 않는다: 소켓의 일은 올 때까지 기다리고, 알람과 지연은 시계를 손으로 민다.
 */

const CODE = '482913';
const HELLO: Hello = { v: ROOM_PROTOCOL, build: '3.1', car: { carId: 'car-a', paint: null, carClass: 'S' }, config: CONFIG, win: 'win-1', again: false };
const hello = writeHello(HELLO);

/** 일어날 때까지 소켓의 일을 돌린다(시계를 멈춘 시험에서도 된다). 끝내 오지 않으면 여기서 실패한다. */
async function until(done: () => boolean): Promise<void> {
  const end = performance.now() + 4000;
  while (!done()) {
    if (performance.now() > end) throw new Error('기다리던 일이 일어나지 않았다');
    await new Promise((next) => setImmediate(next));
  }
}

/** 진짜 소켓으로 붙은 사람. 온 것을 차례로 모은다. */
class Guest {
  readonly got: (ServerMsg | string | Uint8Array)[] = [];
  /** 닫힌 코드. */
  code: number | null = null;
  readonly ws: WebSocket;

  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data, isBinary) => {
      const text = String(data);
      this.got.push(isBinary ? new Uint8Array(data as Buffer) : text === PONG ? text : (JSON.parse(text) as ServerMsg));
    });
    ws.on('close', (code) => (this.code = code));
    ws.on('error', () => {});
  }
  say(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }
  all<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[] {
    return this.got.filter((m): m is Extract<ServerMsg, { t: T }> => typeof m === 'object' && 't' in m && m.t === t);
  }
  /** 그 종류가 올 때까지 기다려 마지막 것을 준다. */
  async hear<T extends ServerMsg['t']>(t: T, ok: (m: Extract<ServerMsg, { t: T }>) => boolean = () => true): Promise<Extract<ServerMsg, { t: T }>> {
    await until(() => this.all(t).some(ok));
    return this.all(t).findLast(ok)!;
  }
  /** 이때까지 방이 이 사람에게 보낸 것이 모두 닿게 한다(핑의 답은 앞의 것들 뒤에 온다). */
  async settle(): Promise<void> {
    const before = this.got.filter((m) => m === PONG).length;
    this.ws.send(PING);
    await until(() => this.got.filter((m) => m === PONG).length > before);
  }
  async gone(): Promise<number> {
    await until(() => this.code !== null);
    return this.code!;
  }
  get sheets(): Uint8Array[] {
    return this.got.filter((m) => m instanceof Uint8Array);
  }
}

/** 시험이 끝나면 되돌릴 것(나중 것부터). */
const undo: (() => unknown)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (let fn = undo.pop(); fn; fn = undo.pop()) await fn();
});

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((done) => server.listen(0, 'localhost', done));
  return (server.address() as AddressInfo).port;
};

/** 방을 꽂은 HTTP 서버 하나(남는 포트). 페이지 요청에는 page로 답한다. */
async function serve(lag?: string) {
  const server = createServer((_req, res) => res.end('page'));
  const port = await listen(server);
  const rooms = openDevRooms({ port, secret: DEV_ONLY_ROOM_SECRET, lag });
  const load = vi.fn(async (): Promise<DevRooms> => rooms);
  server.on('upgrade', roomUpgrade(load));
  undo.push(async () => {
    const shut = new Promise((done) => server.close(done)); // 소켓이 다음 시험으로 새지 않게 끝까지 기다린다
    rooms.close();
    server.closeAllConnections();
    await shut;
  });
  return { server, port, rooms, load, ...dialer(rooms.server.url, `http://localhost:${port}`) };
}

/** 방 서버 주소에 붙는 여러 길. origin은 페이지의 출처(undefined면 싣지 않는다). */
function dialer(url: string, page: string) {
  let issued = 0;
  const open = (query: Record<string, string>, origin: string | undefined = page) => new WebSocket(`${url}/ws?${new URLSearchParams(query)}`, { origin });
  const ticket = (id: number, more: Partial<Ticket> = {}, secret = DEV_ONLY_ROOM_SECRET): Promise<string> => {
    const iat = Date.now() + ++issued; // 같은 사람의 입장권은 늘 더 새것이어야 한다
    return signTicket({ v: 1, aud: 'room', id, nick: `p${id}`, code: CODE, use: 'join', iat, exp: iat + TICKET_LIFE_MS, ...more }, secret);
  };
  return {
    open,
    ticket,
    dial: (query: Record<string, string>, origin?: string) => new Guest(open({ hello, ...query }, origin)),
    /** 입장권으로 들어와 환영까지 받는다. */
    async enter(id: number, use: Ticket['use'] = 'join', code = CODE): Promise<Guest> {
      const guest = new Guest(open({ ticket: await ticket(id, { use, code }), hello }));
      await guest.hear('welcome');
      return guest;
    },
    /** 업그레이드에 돌아온 HTTP 상태(받아들였으면 101). */
    status: (query: Record<string, string>, origin?: string | null): Promise<number> =>
      new Promise((done, fail) => {
        const ws = new WebSocket(`${url}/ws?${new URLSearchParams(query)}`, origin === null ? {} : { origin: origin ?? page });
        ws.on('error', fail).on('open', () => { ws.terminate(); done(101); });
        ws.on('unexpected-response', (req, res) => { req.destroy(); done(res.statusCode ?? 0); });
      }),
  };
}

/** 두 사람이 들어와 출발까지 한다(1번이 방장). */
async function race(s: Awaited<ReturnType<typeof serve>>): Promise<[Guest, Guest]> {
  const host = await s.enter(1, 'create'), guest = await s.enter(2);
  guest.say({ t: 'ready', on: true });
  await host.hear('room', ({ room }) => room.seats.some((x) => x.ready));
  host.say({ t: 'start', without: [] });
  await Promise.all([host.hear('go'), guest.hear('go')]);
  return [host, guest];
}

const keysAt = (tick: number) => encodeBatch({ from: 0, cov: tick, assists: 0, mark: null, lines: [{ tick: 0, kind: LINE.keys, value: 1 }] });

/** 소켓의 일은 그대로 두고 시계와 타이머만 손으로 민다. */
const freeze = () => vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });

describe('들어오기', () => {
  it('입장권으로 들어와 환영을 받고, 다음 사람이 오면 먼저 있던 사람도 안다', async () => {
    const s = await serve();
    const host = await s.enter(1, 'create');
    const { you, resume, room } = await host.hear('welcome');
    expect([you, room.code, room.hostId, room.config]).toEqual([1, CODE, 1, CONFIG]);
    expect(resume).toMatch(/^[\w-]{43}$/);
    const guest = await s.enter(2);
    expect((await guest.hear('welcome')).room.seats.map((x) => x.nick)).toEqual(['p1', 'p2']);
    expect((await host.hear('notice')).what).toBe('joined');
  });

  it('코드가 다르면 다른 방이다', async () => {
    const s = await serve();
    await s.enter(1, 'create');
    const other = await s.enter(2, 'create', '000007');
    expect((await other.hear('welcome')).room.seats.map((x) => x.id)).toEqual([2]);
  });

  it('끊긴 사람이 재입장 토큰으로 제자리에 돌아온다(토큰은 새것으로 바뀐다)', async () => {
    const s = await serve();
    const host = await s.enter(1, 'create'), guest = await s.enter(2);
    const { resume } = await guest.hear('welcome');
    guest.ws.terminate();
    await host.hear('room', ({ room }) => room.seats.some((x) => x.lost));
    const back = s.dial({ code: CODE, resume });
    const again = await back.hear('welcome');
    expect(again.you).toBe(2);
    expect(again.resume).not.toBe(resume);
    expect(again.room.seats.map((x) => [x.id, x.lost])).toEqual([[1, false], [2, false]]);
  });

  it('요청과 한꺼번에 온 첫 메시지도 잃지 않는다', async () => {
    const s = await serve();
    const query = new URLSearchParams({ ticket: await s.ticket(1, { use: 'create' }), hello });
    const socket = connect(s.port, 'localhost');
    undo.push(() => socket.destroy());
    let got = Buffer.alloc(0);
    socket.on('data', (chunk) => (got = Buffer.concat([got, chunk])));
    const head = shake(s.port, `/room-ws/ws?${query}`, `Origin: http://localhost:${s.port}\r\n`);
    socket.write(Buffer.concat([Buffer.from(head), Buffer.from([0x81, 0x81, 0, 0, 0, 0, PING.charCodeAt(0)])])); // 핑 한 글자를 담은 프레임
    await until(() => got.includes(Buffer.from([0x81, 0x01, PONG.charCodeAt(0)])));
    expect(got.toString('latin1')).toMatch(/^HTTP\/1\.1 101 /);
    expect(got.includes('"t":"welcome"')).toBe(true);
  });
});

/** 손으로 쓴 업그레이드 요청. */
const shake = (port: number, path: string, more = ''): string =>
  `GET ${path} HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${Buffer.alloc(16).toString('base64')}\r\n${more}\r\n`;

describe('거절', () => {
  it('까닭을 알려야 하는 것은 소켓을 받은 뒤 코드로 닫는다', async () => {
    const s = await serve();
    const forged = await s.ticket(1, { use: 'create' }, 'x'.repeat(ROOM_SECRET_MIN));
    expect(await s.dial({ ticket: forged }).gone()).toBe(CLOSE.auth);
    expect(await s.dial({ ticket: forged, hello: writeHello({ ...HELLO, v: ROOM_PROTOCOL + 1 }) }).gone()).toBe(CLOSE.version);
    const now = Date.now();
    expect(await s.dial({ ticket: await s.ticket(1, { iat: now - 2 * MIN, exp: now - MIN }) }).gone()).toBe(CLOSE.auth);
    expect(await s.dial({ ticket: await s.ticket(1, { use: 'create' }), hello: writeHello({ ...HELLO, v: ROOM_PROTOCOL + 1 }) }).gone()).toBe(CLOSE.version);
    expect(await s.dial({ ticket: await s.ticket(1, { use: 'create' }), hello: '{}' }).gone()).toBe(CLOSE.auth);
    expect(await s.dial({ ticket: await s.ticket(1, { use: 'peek' }) }).gone()).toBe(CLOSE.auth);
    expect(await s.dial({ ticket: await s.ticket(1) }).gone()).toBe(CLOSE.missing);
    expect(await s.dial({ code: CODE, resume: (await newResumeToken(CODE, DEV_ONLY_ROOM_SECRET)).token }).gone()).toBe(CLOSE.missing);
    expect(await s.dial({ code: CODE, resume: 'A'.repeat(43) }).gone()).toBe(CLOSE.auth); // 지어낸 토큰은 방까지 가지 않는다
    expect(await s.rooms.server.peek(await s.ticket(1, { use: 'peek' }))).toBe(false); // 거절한 소켓은 방을 남기지 않는다
  });

  it('꼴이 아닌 요청은 업그레이드 전에 400', async () => {
    const s = await serve();
    expect(await s.status({ code: CODE, resume: 'A'.repeat(43), hello })).toBe(101);
    expect(await s.status({ code: CODE, resume: 'x', hello })).toBe(400);
    expect(await s.status({ hello })).toBe(400);
  });

  it('이 컴퓨터에서 연 이 서버의 페이지만 받는다 — 다른 출처와 출처 없는 요청은 403', async () => {
    const s = await serve();
    const query = { ticket: await s.ticket(1, { use: 'create' }), hello };
    for (const origin of ['http://evil.example', `http://evil.example:${s.port}`, `https://localhost:${s.port}`, 'http://localhost:1', 'null', null]) {
      expect(await s.status(query, origin), String(origin)).toBe(403);
    }
    expect(await s.status(query, `http://127.0.0.1:${s.port}`)).toBe(101);
  });
});

describe('주고받기', () => {
  it('글자는 규칙을 거쳐, 조작은 장부에 이은 조각이 되어 보낸 사람까지 모두에게 간다', async () => {
    freeze();
    const s = await serve();
    const [host, guest] = await race(s);
    guest.say({ t: 'chat', text: '안녕' });
    expect(await host.hear('chat')).toEqual({ t: 'chat', id: 2, nick: 'p2', text: '안녕' });
    const { goAt, runners } = (await guest.hear('go')).race;
    vi.advanceTimersByTime(goAt - Date.now() + 1);
    host.ws.send(keysAt(30));
    await until(() => guest.sheets.length > 0 && host.sheets.length > 0);
    for (const bytes of [guest.sheets[0]!, host.sheets[0]!]) {
      const news = openNews(bytes)!;
      expect([runners[news.runner]!.id, news.from, news.cov, news.lines]).toEqual([1, 0, 30, [{ tick: 0, kind: LINE.keys, value: 1 }]]);
    }
  });

  it('핑만 하는 조용한 사람은 남고, 2분 넘게 소식이 없는 사람은 다음 사건 때 다시 잇게 닫힌다', async () => {
    freeze();
    const s = await serve();
    const host = await s.enter(1, 'create'), quiet = await s.enter(2), dead = await s.enter(3);
    for (let k = 0; k < 3; k++) {
      vi.advanceTimersByTime(MIN);
      await quiet.settle();
    }
    host.say({ t: 'chat', text: '다들 있어?' });
    expect(await dead.gone()).toBe(CLOSE.retry);
    expect((await quiet.hear('chat')).text).toBe('다들 있어?');
    expect(quiet.all('room').at(-1)!.room.seats.map((x) => x.lost)).toEqual([false, false, true]);
  });
});

describe('ROOM_LAG — 지연 흉내', () => {
  it('보내는 길과 받는 길을 저마다 평균만큼 늦춘다 — 들어오는 것부터', async () => {
    freeze();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const s = await serve('80,30');
    const ticket = await s.ticket(1, { use: 'create' });
    const dialed = Date.now();
    const host = s.dial({ ticket });
    await until(() => vi.getTimerCount() === 1);
    vi.advanceTimersByTime(80);
    const idle = 1; // 방의 알람
    expect(vi.getTimerCount()).toBe(idle + 1); // 환영이 가는 길
    vi.advanceTimersByTime(80);
    // 환영이 왕복의 한가운데에서 나와야 한다: 들어오는 것만 빠르면 클라이언트가 서버 시각을 지연의 절반만큼 틀리게 안다(ServerTime의 첫 표본)
    expect((await host.hear('welcome')).now - dialed).toBe(80);
    host.ws.send(PING);
    await until(() => vi.getTimerCount() === idle + 1); // 방에 닿기 전
    vi.advanceTimersByTime(79);
    expect(vi.getTimerCount()).toBe(idle + 1);
    vi.advanceTimersByTime(1);
    expect(vi.getTimerCount()).toBe(idle + 1); // 답이 돌아오는 길
    expect(host.got).not.toContain(PONG);
    vi.advanceTimersByTime(80);
    await until(() => host.got.includes(PONG));
  });

  it('흔들려도 차례는 바뀌지 않는다', async () => {
    const s = await serve('6,6');
    const host = await s.enter(1, 'create');
    let n = 0;
    vi.spyOn(Math, 'random').mockImplementation(() => (n++ % 2 === 0 ? 0.999 : 0)); // 하나 걸러 하나가 12ms 늦고 나머지는 바로 온다
    const asked = Array.from({ length: 12 }, (_, k) => k);
    for (const c of asked) host.say({ t: 'time', c });
    await until(() => host.all('time').length === asked.length);
    expect(host.all('time').map((m) => m.c)).toEqual(asked);
  });

  it('마지막 말은 닫힘보다 먼저 닿는다', async () => {
    const s = await serve('6,6');
    const host = await s.enter(1, 'create'), guest = await s.enter(2);
    guest.say({ t: 'chat', text: '먼저 갈게' });
    guest.ws.close();
    await host.hear('room', ({ room }) => room.seats.some((x) => x.lost));
    expect(host.all('chat').map((m) => m.text)).toEqual(['먼저 갈게']);
  });

  it('내보내기 전에 한 말은 내보내진 사람에게도 닿는다', async () => {
    const s = await serve('6,0');
    const host = await s.enter(1, 'create'), guest = await s.enter(2);
    host.say({ t: 'chat', text: '미안, 자리가 모자라' });
    host.say({ t: 'kick', id: 2 });
    expect(await guest.gone()).toBe(CLOSE.kicked);
    expect(guest.all('chat').map((m) => m.text)).toEqual(['미안, 자리가 모자라']);
  });

  it('틀린 값은 조용히 넘기지 않는다', () => {
    for (const lag of ['80', '80,', 'a,b', '-1,0', '80,30,1', ' ']) expect(() => openDevRooms({ port: 1, secret: DEV_ONLY_ROOM_SECRET, lag }), lag).toThrow('ROOM_LAG');
    expect(() => openDevRooms({ port: 1, secret: DEV_ONLY_ROOM_SECRET, lag: '' })).not.toThrow();
  });
});

describe('끝난 방', () => {
  const { db } = useMemoryDb();

  it('비고 10분이 지나면 사라져 /api/room이 「없음」으로 답한다', async () => {
    freeze();
    const s = await serve();
    const [row] = await db.query<{ id: number }>(`INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ('kim', 'kim', 'x') RETURNING id`);
    const made = await enterRoom(db, s.rooms.server, { playerId: row!.id, nickname: 'kim' }, { create: true }, 'ip');
    const { code, ticket } = (made as { value: RoomEntry }).value;
    const find = async (): Promise<unknown> =>
      (await handle('room', new Request(`http://localhost:${s.port}/api/room?code=${code}`), { db, ipSalt: DEV_ONLY_SALT, room: s.rooms.server })).json();
    expect(await find()).toEqual({}); // 만들었지만 아직 아무도 들어오지 않은 방

    const host = s.dial({ ticket });
    await host.hear('welcome');
    expect(await find()).toEqual({ room: { host: 'kim' } });
    host.say({ t: 'leave' });
    await host.gone();
    vi.advanceTimersByTime(9 * MIN);
    expect(await find()).toEqual({ room: { host: 'kim' } });
    vi.advanceTimersByTime(MIN);
    expect(vi.getTimerCount()).toBe(0); // 묻기 전에 센다(PGlite도 타이머를 건다)
    expect(await find()).toEqual({});
  });

  it('묻는 입장권이 아니면 모른다고 답한다', async () => {
    const s = await serve();
    await s.enter(1, 'create');
    expect(await s.rooms.server.peek(await s.ticket(1, { use: 'peek' }))).toBe(true);
    for (const raw of ['아무 글', await s.ticket(1), await s.ticket(1, { use: 'create' })]) expect(await s.rooms.server.peek(raw)).toBeUndefined();
  });
});

describe('규약을 어긴 소켓', () => {
  it('가리지 않은 프레임을 보내면 그 사람만 끊긴다', async () => {
    const s = await serve();
    const host = await s.enter(1, 'create');
    const socket = connect(s.port, 'localhost');
    undo.push(() => socket.destroy());
    let got = Buffer.alloc(0), ended = false;
    socket.on('data', (chunk) => (got = Buffer.concat([got, chunk]))).on('close', () => (ended = true));
    socket.write(shake(s.port, `/room-ws/ws?${new URLSearchParams({ ticket: await s.ticket(2), hello })}`, `Origin: http://localhost:${s.port}\r\n`));
    await host.hear('room', ({ room }) => room.seats.length === 2);
    socket.write(Buffer.from([0x81, 0x01, PING.charCodeAt(0)])); // 브라우저는 늘 가려서 보낸다
    await until(() => got.includes(Buffer.from([0x88, 0x02, 1002 >> 8, 1002 & 0xff]))); // 규약 위반(1002)으로 닫는다
    socket.end();
    await until(() => ended);
    await host.hear('room', ({ room }) => room.seats.some((x) => x.lost));
    await host.settle();
  });

  it('아주 큰 글은 한 번에 도배로 닫는다', async () => {
    const s = await serve();
    await s.enter(1, 'create');
    const guest = await s.enter(2);
    guest.ws.send('x'.repeat(1024 * 1024));
    expect(await guest.gone()).toBe(CLOSE.flood);
  });
});

describe('방이 던질 때', () => {
  /** 방의 이 일이 던지게 한다(처음 times번, 없으면 늘). 찍힌 오류를 모아 준다. */
  const breaks = (job: 'enter' | 'message' | 'closed' | 'alarm', times = Infinity) => {
    const real = RoomHost.prototype[job] as (...args: unknown[]) => void;
    let left = times;
    vi.spyOn(RoomHost.prototype, job).mockImplementation(function (this: RoomHost, ...args: unknown[]) {
      if (left-- > 0) throw new Error(`${job}가 던졌다`);
      real.apply(this, args);
    });
  };
  /** 찍힌 오류의 말. 스택이 있는 오류 그대로 찍혀야 한다. */
  const logged = () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    return () => log.mock.calls.map((args) => (args.find((a) => a instanceof Error) as Error | undefined)?.message);
  };

  for (const lag of [undefined, '6,6']) {
    describe(`지연 ${lag ?? '없음'}`, () => {
      it('메시지에서 던지면 그 사람만 끊기고, 방은 끊긴 것을 안다', async () => {
        const said = logged();
        const s = await serve(lag);
        const host = await s.enter(1, 'create'), guest = await s.enter(2);
        const { resume } = await guest.hear('welcome');
        breaks('message', 1);
        guest.say({ t: 'chat', text: '안녕' });
        expect(await guest.gone()).toBe(1006); // 클라이언트는 끊긴 줄 알고 다시 잇는다
        await host.hear('room', ({ room }) => room.seats.some((x) => x.lost));
        expect(said()).toEqual(['message가 던졌다']);
        const back = await s.dial({ code: CODE, resume }).hear('welcome');
        expect(back.room.seats.map((x) => x.lost)).toEqual([false, false]);
        await host.settle();
      });

      it('들어오기에서 던지면 그 사람만 끊긴다', async () => {
        const said = logged();
        const s = await serve(lag);
        const host = await s.enter(1, 'create');
        breaks('enter', 1);
        expect(await s.dial({ ticket: await s.ticket(2) }).gone()).toBe(1006);
        expect(said()).toEqual(['enter가 던졌다']);
        await s.enter(2);
        await host.settle();
      });

      it('닫힘에서 던져도 서버가 산다', async () => {
        const said = logged();
        const s = await serve(lag);
        const host = await s.enter(1, 'create'), guest = await s.enter(2);
        breaks('closed', 1);
        guest.ws.close();
        await until(() => said().length > 0);
        expect(said()).toEqual(['closed가 던졌다']);
        await host.settle();
      });

      it('알람에서 던지면 그 방의 모두가 끊긴다 — 닫힘까지 던져도 되풀이하지 않고, 다른 방은 그대로다', async () => {
        const said = logged();
        const s = await serve(lag);
        const other = await s.enter(9, 'create', '000007');
        freeze();
        const pass = async (): Promise<void> => {
          for (let k = 0; k < 20; k++) {
            vi.advanceTimersByTime(20);
            await new Promise((next) => setImmediate(next));
          }
        };
        const guests = [s.dial({ ticket: await s.ticket(1, { use: 'create' }) }), s.dial({ ticket: await s.ticket(2, { use: 'create' }) })];
        await until(() => guests.every(({ ws }) => ws.readyState === WebSocket.OPEN));
        await pass();
        for (const g of guests) expect(g.all('welcome')).toHaveLength(1);
        breaks('alarm');
        breaks('closed');
        // 이 방에 걸린 하나뿐인 타이머가 알람이다(다른 방의 것은 시계를 멈추기 전에 걸려 여기 없다)
        expect(vi.getTimerCount()).toBe(1);
        vi.runOnlyPendingTimers();
        await pass();
        expect(await Promise.all(guests.map((g) => g.gone()))).toEqual([1006, 1006]);
        expect(said()).toEqual(['alarm가 던졌다', 'closed가 던졌다', 'closed가 던졌다']);
        expect(vi.getTimerCount()).toBe(0);
        vi.useRealTimers();
        await other.settle();
      });
    });
  }
});

describe('서버 닫기', () => {
  for (const lag of [undefined, '80,30']) {
    it(`소켓과 타이머가 남지 않는다(지연 ${lag ?? '없음'})`, async () => {
      freeze();
      const s = await serve(lag);
      const guests = [s.dial({ ticket: await s.ticket(1, { use: 'create' }) }), s.dial({ ticket: await s.ticket(2, { use: 'create', code: '000007' }) })];
      await until(() => guests.every(({ ws }) => ws.readyState === WebSocket.OPEN) && vi.getTimerCount() >= 2);
      for (const { ws } of guests) ws.send(PING);
      const shut = new Promise((done) => s.server.close(done));
      s.rooms.close();
      await shut; // 붙어 있는 소켓이 있으면 끝나지 않는다
      await Promise.all(guests.map((g) => g.gone()));
      expect(vi.getTimerCount()).toBe(0);
    });
  }

  it('끊긴 소식이 닫은 뒤에 와서 방이 알람을 다시 맞춰도 타이머가 남지 않는다', async () => {
    freeze();
    const s = await serve();
    await s.enter(1, 'create');
    await s.enter(2);
    const closed = vi.spyOn(RoomHost.prototype, 'closed');
    s.rooms.close();
    expect(closed).not.toHaveBeenCalled();
    await until(() => closed.mock.results.length === 2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('준비를 기다리던 업그레이드는 받지 않는다', async () => {
    const s = await serve();
    let ready!: () => void;
    s.load.mockImplementation(() => new Promise((done) => (ready = () => done(s.rooms))));
    const answer = s.status({ ticket: await s.ticket(1, { use: 'create' }), hello });
    await until(() => s.load.mock.calls.length > 0);
    s.rooms.close();
    ready();
    expect(await answer).toBe(503);
  });
});

describe('준비', () => {
  it('첫 준비가 실패하면 그 소켓만 끊기고, 다음 소켓이 다시 준비해 들어온다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = await serve();
    s.load.mockRejectedValueOnce(new Error('DB를 열지 못했다'));
    await expect(s.status({ ticket: await s.ticket(1, { use: 'create' }), hello })).rejects.toThrow('socket hang up');
    expect(log.mock.calls).toEqual([['[dev-api] 방 소켓: DB를 열지 못했다']]);
    await s.enter(1, 'create');
    expect(s.load).toHaveBeenCalledTimes(2);
  });
});

describe('다른 업그레이드', () => {
  it('손대지 않는다 — 방도 준비하지 않고, 아무도 받지 않은 소켓이 끊겨도 서버가 죽지 않는다', async () => {
    const s = await serve();
    const others = new WebSocketServer({ noServer: true });
    const left: Duplex[] = [];
    s.server.on('upgrade', (req, socket, head) => {
      if (req.url === '/other') others.handleUpgrade(req, socket, head, (ws) => ws.on('message', (data) => ws.send(`들음 ${data}`)));
      else left.push(socket);
    });
    const other = new WebSocket(`ws://localhost:${s.port}/other`);
    undo.push(() => other.terminate());
    const heard: string[] = [];
    other.on('open', () => other.send('안녕')).on('message', (data) => heard.push(String(data)));
    await until(() => heard.length > 0);
    expect(heard).toEqual(['들음 안녕']);

    for (const path of ['/', '/room-ws', '/room-ws/', '/room-ws/wsx', '/room-ws/ws/1', '/x/room-ws/ws']) {
      const socket = connect(s.port, 'localhost').on('error', () => {});
      socket.write(shake(s.port, path));
      const n = left.length;
      await until(() => left.length > n);
      const mine = left.at(-1) as Socket;
      expect([mine.bytesWritten, mine.destroyed], path).toEqual([0, false]);
      socket.resetAndDestroy();
      await until(() => mine.destroyed);
    }
    expect(s.load).not.toHaveBeenCalled();
    expect(await (await fetch(`http://localhost:${s.port}/`)).text()).toBe('page');
  });

  it('Vite 개발 서버의 HMR 소켓과 한 포트에서 함께 산다', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dev-room-'));
    undo.push(() => rm(root, { recursive: true, force: true }));
    const vite = await createVite({ root, configFile: false, cacheDir: join(root, '.cache'), logLevel: 'silent', optimizeDeps: { noDiscovery: true }, server: { port: 0 } });
    undo.push(() => vite.close());
    await vite.listen();
    const { port } = vite.httpServer!.address() as AddressInfo;
    const rooms = openDevRooms({ port, secret: DEV_ONLY_ROOM_SECRET });
    vite.httpServer!.on('upgrade', roomUpgrade(async () => rooms));
    undo.push(() => rooms.close());

    const hmr = new WebSocket(`ws://localhost:${port}/`, 'vite-hmr');
    const news: unknown[] = [];
    hmr.on('message', (data) => news.push(JSON.parse(String(data))));
    await until(() => news.length > 0);
    const host = await dialer(rooms.server.url, `http://localhost:${port}`).enter(1, 'create');
    vite.ws.send({ type: 'full-reload' });
    await until(() => news.length > 1);
    expect(news).toEqual([{ type: 'connected' }, { type: 'full-reload' }]);
    await host.settle();
    expect(hmr.readyState).toBe(WebSocket.OPEN);
  });
});

describe('devApi 플러그인', () => {
  it('미리보기 서버에서 가입 → 방 만들기 → 소켓까지 이어지고, 닫으면 매달리지 않는다', { timeout: 30_000 }, async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'dev-room-'));
    undo.push(() => rm(outDir, { recursive: true, force: true }));
    const site = await preview({ root: resolve(import.meta.dirname, '..'), configFile: false, plugins: [devApi()], logLevel: 'silent', build: { outDir }, preview: { port: 0 } });
    let open = true;
    undo.push(() => open && site.close());
    const { port } = site.httpServer.address() as AddressInfo;
    const page = `http://localhost:${port}`;
    const post = (path: string, body: object, cookie = '') =>
      fetch(`${page}/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: page, cookie }, body: JSON.stringify(body) });
    const signup = await post('signup', { nickname: '방만들기', password: '비밀번호-12345' });
    const cookie = signup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const { code, url, ticket } = (await (await post('room', { create: true }, cookie)).json()) as RoomEntry;
    expect(url).toBe(`ws://localhost:${port}/room-ws`);
    const host = dialer(url, page).dial({ ticket });
    expect((await host.hear('welcome')).room.seats.map((x) => x.nick)).toEqual(['방만들기']);
    expect(await (await fetch(`${page}/api/room?code=${code}`)).json()).toEqual({ room: { host: '방만들기' } });
    open = false;
    await site.close();
    await host.gone();
  });

  it('미리보기 서버에는 업그레이드를 듣는 쪽이 이것뿐이라, 모르는 업그레이드를 404로 끊는다', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'dev-room-'));
    undo.push(() => rm(outDir, { recursive: true, force: true }));
    const site = await preview({ root: outDir, configFile: false, plugins: [devApi()], logLevel: 'silent', build: { outDir }, preview: { port: 0 } });
    undo.push(() => site.close());
    const { port } = site.httpServer.address() as AddressInfo;
    const socket = connect(port, 'localhost');
    undo.push(() => socket.destroy());
    let got = '', ended = false;
    socket.on('data', (chunk) => (got += chunk)).on('close', () => (ended = true));
    socket.write(shake(port, '/other'));
    await until(() => ended);
    expect(got).toMatch(/^HTTP\/1\.1 404 /);
  });

  it('개발 서버에서는 HMR 소켓을 건드리지 않는다', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dev-room-'));
    undo.push(() => rm(root, { recursive: true, force: true }));
    const vite = await createVite({ root, configFile: false, plugins: [devApi()], cacheDir: join(root, '.cache'), logLevel: 'silent', optimizeDeps: { noDiscovery: true }, server: { port: 0 } });
    undo.push(() => vite.close());
    await vite.listen();
    const hmr = new WebSocket(`ws://localhost:${(vite.httpServer!.address() as AddressInfo).port}/`, 'vite-hmr');
    const news: unknown[] = [];
    hmr.on('message', (data) => news.push(JSON.parse(String(data)))).on('error', (e) => news.push(e));
    await until(() => news.length > 0);
    expect(news).toEqual([{ type: 'connected' }]);
  });
});
