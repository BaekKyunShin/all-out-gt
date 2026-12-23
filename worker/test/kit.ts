import { runInDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { vi } from 'vitest';
import type { ApiResult } from '../../src/online/api';
import { RoomClient, type RoomNews, type RoomPoses, type RoomSocket } from '../../src/online/room/client';
import { type Hello, writeHello } from '../../src/online/room/hello';
import { encodePoses } from '../../src/online/room/poseCodec';
import { type ClientMsg, PING, PONG, ROOM_PROTOCOL, type RoomView, type ServerMsg } from '../../src/online/room/protocol';
import { CONFIG, T0 } from '../../src/online/room/roomTestKit';
import { signTicket, type Ticket, TICKET_LIFE_MS } from '../../src/online/room/ticket';
import type { RoomEntryAnswer } from '../../src/online/types';

/**
 * 방 서버 시험의 도구. 손님은 둘이다: Player는 게임이 쓰는 RoomClient 그대로이고, Guest는 우리 클라이언트가 하지 않는 짓까지 해 보는 날것 소켓이다.
 * 시계(Date)는 손으로 민다. 알람은 손으로 울린다(runDurableObjectAlarm) — 시각이 먼 앞날이라 런타임이 스스로 울리는 일은 없다.
 */

export const SECRET = env.ROOM_SECRET!;
export const PAGE = 'https://game.example';
const CAR = { carId: 'car-a', paint: null, carClass: 'S' };
export const HELLO: Hello = { v: ROOM_PROTOCOL, build: '3.1', car: CAR, config: CONFIG, win: 'win-1', again: false };
export const hello = writeHello(HELLO);

/** 시험마다 다른 방을 쓴다(객체는 시험 사이에도 남는다). */
let rooms = 0;
export const newCode = (): string => String(++rooms).padStart(6, '0');
export const roomAt = (code: string) => env.ROOM.getByName(code);

export async function until(done: () => boolean): Promise<void> {
  for (let k = 0; !done(); k++) {
    if (k > 2000) throw new Error('기다리던 일이 일어나지 않았다');
    await scheduler.wait(1);
  }
}

// ── 시계 ──

const timers = new Set<{ at: number; fn: () => void }>();
const wires = new Set<Wire>();
/** 시계를 맞춘 때마다의 [진짜 시각, 시험의 시각]. */
const jumps: [real: number, fake: number][] = [];

export async function startClock(): Promise<void> {
  timers.clear();
  wires.clear();
  jumps.length = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  setClock(T0);
  // 자동 응답의 시각은 런타임이 진짜 시계로 적는다 → 시험의 시각으로 옮긴다. 휴면 뒤의 새 객체에도 듣게 원형을 바꾼다
  const proto = await runInDurableObject(roomAt('시계'), (_, state) => Object.getPrototypeOf(state) as DurableObjectState);
  const real = proto.getWebSocketAutoResponseTimestamp;
  vi.spyOn(proto, 'getWebSocketAutoResponseTimestamp').mockImplementation(function (this: DurableObjectState, ws) {
    const at = real.call(this, ws);
    return at && new Date(jumps.findLast(([then]) => then <= at.getTime())?.[1] ?? T0);
  });
}

export function setClock(at: number): void {
  vi.setSystemTime(at);
  jumps.push([vi.getRealSystemTime(), at]);
}

/** 시계를 민다. 그사이 때가 된 손님의 타이머를 차례로 부르고, 5초마다 핑의 답이 모두 오기를 기다린다(한 번에 밀면 손님이 끊긴 것으로 친다). */
export async function pass(ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const stop = Math.min(end, Date.now() + 5000);
    for (;;) {
      const next = [...timers].filter((t) => t.at <= stop).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers.delete(next);
      setClock(Math.max(Date.now(), next.at));
      next.fn();
    }
    setClock(stop);
    await until(() => [...wires].every((w) => w.readyState !== 1 || w.unanswered === 0));
  }
}

function later(fn: () => void, ms: number): () => void {
  const timer = { at: Date.now() + ms, fn };
  timers.add(timer);
  return () => void timers.delete(timer);
}

// ── 들어가기 ──

let issued = 0;
export function ticket(id: number, code: string, use: Ticket['use'] = 'join', more: Partial<Ticket> = {}, secret = SECRET): Promise<string> {
  const iat = Date.now() + ++issued; // 같은 사람의 입장권은 늘 더 새것이어야 한다
  return signTicket({ v: 1, aud: 'room', id, nick: `p${id}`, code, use, iat, exp: iat + TICKET_LIFE_MS, ...more }, secret);
}

/** 앞단에 묻는다. origin이 null이면 싣지 않는다. */
export function ask(path: string, query: Record<string, string> = {}, headers: Record<string, string> = {}): Promise<Response> {
  return exports.default.fetch(`https://room.example${path}?${new URLSearchParams(query)}`, { headers });
}
export const knock = (query: Record<string, string>, origin: string | null = PAGE): Promise<Response> =>
  ask('/ws', query, { Upgrade: 'websocket', ...(origin === null ? {} : { Origin: origin }) });

/** 날것 소켓으로 붙은 사람. 온 것을 차례로 모은다. */
export class Guest {
  readonly got: (ServerMsg | string | Uint8Array)[] = [];
  code: number | null = null;
  readonly ws: WebSocket;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.addEventListener('message', ({ data }) => {
      this.got.push(typeof data !== 'string' ? new Uint8Array(data as ArrayBuffer) : data === PONG ? data : (JSON.parse(data) as ServerMsg));
    });
    ws.addEventListener('close', ({ code }) => {
      this.code = code;
    });
    ws.accept();
  }
  static async dial(query: Record<string, string>): Promise<Guest> {
    const res = await knock({ hello, ...query });
    if (!res.webSocket) throw new Error(`소켓을 받지 못했다: ${res.status}`);
    return new Guest(res.webSocket);
  }
  /** 입장권으로 들어와 환영까지 받는다. */
  static async enter(id: number, code: string, use: Ticket['use'] = 'join', more: Partial<Hello> = {}): Promise<Guest> {
    const guest = await Guest.dial({ ticket: await ticket(id, code, use), hello: writeHello({ ...HELLO, ...more }) });
    await guest.hear('welcome');
    return guest;
  }
  say(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }
  all<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[] {
    return this.got.filter((m): m is Extract<ServerMsg, { t: T }> => typeof m === 'object' && 't' in m && m.t === t);
  }
  async hear<T extends ServerMsg['t']>(t: T, ok: (m: Extract<ServerMsg, { t: T }>) => boolean = () => true): Promise<Extract<ServerMsg, { t: T }>> {
    await until(() => this.all(t).some(ok));
    return this.all(t).findLast(ok)!;
  }
  async gone(): Promise<number> {
    await until(() => this.code !== null);
    return this.code!;
  }
}

/** RoomClient가 쓰는 꼴의 소켓. 런타임 안에서는 주소로 바로 열 수 없어 앞단의 답에서 꺼내 끼운다. */
class Wire implements RoomSocket {
  binaryType = 'arraybuffer';
  readyState = 0;
  readonly bufferedAmount = 0;
  ws: WebSocket | null = null;
  /** 답이 오지 않은 핑. */
  unanswered = 0;
  private readonly hearers: { [K in 'message' | 'close' | 'error']: ((e: never) => void)[] } = { message: [], close: [], error: [] };

  constructor(url: string) {
    wires.add(this);
    void this.open(new URL(url));
  }
  private async open(url: URL): Promise<void> {
    const { webSocket: ws } = await knock(Object.fromEntries(url.searchParams));
    if (!ws || this.readyState !== 0) return ws ? ws.accept() : this.shut(1006);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.addEventListener('message', ({ data }) => {
      if (data === PONG) this.unanswered--;
      this.hearers.message.forEach((fn) => fn({ data } as never));
    });
    ws.addEventListener('close', ({ code }) => this.shut(code));
    this.readyState = 1;
    ws.accept();
  }
  private shut(code: number): void {
    this.readyState = 3;
    this.hearers.close.forEach((fn) => fn({ code } as never));
  }
  addEventListener(type: 'message' | 'close' | 'error', fn: (e: never) => void): void {
    this.hearers[type].push(fn);
  }
  send(data: string | Uint8Array<ArrayBuffer>): void {
    if (data === PING) this.unanswered++;
    this.ws!.send(data);
  }
  close(): void {
    this.readyState = 2;
    this.ws?.close();
  }
}

/** 게임의 RoomClient로 들어온 사람. */
export class Player {
  readonly id: number;
  readonly client: RoomClient;
  readonly news: RoomNews[] = [];
  readonly poses: RoomPoses[] = [];
  wire!: Wire;

  constructor(id: number, code: string, use: Ticket['use'] = 'join') {
    this.id = id;
    this.client = new RoomClient({
      want: use === 'create' ? { create: true } : { code },
      build: '3.1',
      car: CAR,
      config: CONFIG,
      enter: async (): Promise<ApiResult<RoomEntryAnswer>> => ({ ok: true, value: { code, url: 'wss://room.example', ticket: await ticket(id, code, use) } }),
      open: (url) => (this.wire = new Wire(url)),
      now: () => Date.now(),
      later,
      random: () => 0.5 + id / 100,
    });
    this.client.on((n) => this.news.push(n));
    this.client.onPoses((p) => this.poses.push(p));
  }
  /** 들어와 앉을 때까지. */
  static async sit(id: number, code: string, use: Ticket['use'] = 'join'): Promise<Player> {
    const player = new Player(id, code, use);
    await player.see(() => player.link === 'on');
    return player;
  }
  get room(): RoomView {
    return this.client.state().room!;
  }
  get link(): string {
    const { link } = this.client.state();
    return link.at === 'off' ? link.why : link.at;
  }
  get phase(): string {
    return this.room.phase;
  }
  see(ok: (room: RoomView) => boolean): Promise<void> {
    return until(() => ok(this.room));
  }
  /** 인터넷이 끊긴 것처럼 말없이 사라진다(다시 잇지 않는다). */
  vanish(): void {
    this.wire.ws!.close();
  }
}

/** 여럿이 들어와 모두 준비하고 출발한다(첫 사람이 방장). GO까지 시계를 민다. */
export async function startRace(code: string, n = 2, ai = 0): Promise<Player[]> {
  const all: Player[] = [];
  for (let id = 1; id <= n; id++) all.push(await Player.sit(id, code, id === 1 ? 'create' : 'join'));
  for (const p of all.slice(1)) p.client.send({ t: 'ready', on: true });
  const [host] = all as [Player];
  for (let k = 0; k < ai; k++) host.client.send({ t: 'ai', add: true });
  await host.see((r) => r.seats.filter((s) => s.ready).length === n - 1 && r.ai.length === ai);
  host.client.send({ t: 'start', without: [] });
  await until(() => all.every((p) => p.phase === 'race'));
  await pass(host.room.race!.goAt - Date.now());
  return all;
}

export const posesAt = (tick: number, count = 1): Uint8Array<ArrayBuffer> => encodePoses(Array.from({ length: count }, (_, k) => ({
  tick: tick + k * 3, distance: tick / 4, flags: 0,
  frame: { x: 1, y: 0, z: 2, yaw: 0, nx: 0, nz: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, speed: 30, brake: false, reverse: false },
})));
