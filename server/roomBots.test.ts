import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { KeySender } from '../src/app/room/keySender';
import type { RoomClient, RoomEnd, RoomNews } from '../src/online/room/client';
import type { RaceView, ResultRow, RoomConfig } from '../src/online/room/protocol';
import type { RoomPort } from '../src/online/room/roomHost';
import { CONFIG, SEC } from '../src/online/room/roomTestKit';
import { emptySheet, extend, LINE, type Book, type Line, type Sheet } from '../src/online/room/sheet';
import { ROOM_BUILD } from '../src/online/room/version';
import type { RoomRequest } from '../src/online/types';
import { TICK_MS } from '../src/sim/step';
import { memoryDb, type MemoryDb } from './db/memory';
import { apiMiddleware, DEV_ONLY_ROOM_SECRET, DEV_ONLY_SALT, roomUpgrade } from './devApi';
import { openDevRooms, type DevRooms } from './devRoom';
import { handle, MAX_BODY } from './http/handlers';
import { LIMITS } from './limits';
import { carOf, headless, keepRacing, RoomBot, roomConfig, signIn, type BotAccount, type BotRace, type BotSocket } from './roomBots';

/**
 * 봇으로 처음부터 끝까지: 진짜 HTTP 서버 · 처리기 · 소켓 · 방 운전기에 게임이 쓰는 RoomClient를 물려 판을 돌린다. 규칙 하나하나는
 * step · race · client 시험의 일이고, 여기서는 그것들이 맞물리는지를 본다(가짜 답을 지어 넣은 시험은 둘 사이의 어긋남을 못 잡는다).
 *
 * 실제 시간에 기대지 않는다: 시계를 0.1초씩 손으로 밀고, 밀 때마다 보낸 수와 받은 수가 같아질 때까지 기다렸다가 다음으로 간다.
 * 그래서 컴퓨터가 아무리 느려도 일어나는 차례가 같다.
 */

vi.setConfig({ testTimeout: 30_000 }); // 바쁜 컴퓨터에서 기본 5초가 until의 기다림보다 먼저 끊지 않게

/** 운전기를 지나간 것. 시험마다 새로 센다. */
const host = vi.hoisted(() => ({ saves: 0, upgrades: 0, open: 0, heard: 0, pings: 0, said: 0 }));

vi.mock('../src/online/room/roomHost', async (original) => {
  const real = await original<typeof import('../src/online/room/roomHost')>();
  /** 열린 소켓을 하나 덜 센다(소켓마다 한 번). 닫기를 부른 때 바로 세야, 닫힌다는 말이 클라이언트로 가는 동안을 조용한 때로 잘못 알지 않는다. */
  const downs = new WeakMap<object, () => void>();
  class CountedHost extends real.RoomHost {
    constructor(port: RoomPort) {
      super({
        ...port,
        save(core) {
          host.saves++;
          port.save(core);
        },
      });
    }
    override enter(...[sock, arrival]: Parameters<InstanceType<typeof real.RoomHost>['enter']>): void {
      host.upgrades++;
      host.open++;
      let up = true;
      const down = (): void => {
        if (up) host.open--;
        up = false;
      };
      downs.set(sock, down);
      const { send, close } = sock;
      sock.send = (data) => {
        host.said++;
        send(data);
      };
      sock.close = (code) => {
        down();
        close(code);
      };
      super.enter(sock, arrival);
    }
    override message(...[sock, data]: Parameters<InstanceType<typeof real.RoomHost>['message']>): void {
      host.heard++;
      if (data === 'p') host.pings++;
      super.message(sock, data);
    }
    override closed(...[sock]: Parameters<InstanceType<typeof real.RoomHost>['closed']>): void {
      downs.get(sock)!();
      super.closed(sock);
    }
  }
  return { ...real, RoomHost: CountedHost };
});

// ── 회선 ──

/** 클라이언트 쪽에서 센 것. */
const wire = { sent: 0, got: 0, entering: 0 };
const wires = new Set<Wire>();

/** 진짜 소켓 하나. 지나가는 것을 세고, 멎었다 풀리는 망을 흉내 낸다. */
class Wire implements BotSocket {
  readonly ws: WebSocket;
  /** 멎은 동안 밀린 일(null = 멎지 않았다). 보내는 쪽은 모른다: 운영체제 버퍼가 받아 주는 동안 bufferedAmount는 늘지 않는다. */
  private stuck: (() => void)[] | null = null;

  constructor(url: string, page: string) {
    this.ws = new WebSocket(url, { origin: page });
    wires.add(this);
    this.ws.on('message', () => wire.got++);
    this.ws.on('close', () => wires.delete(this));
  }
  get binaryType(): string {
    return this.ws.binaryType;
  }
  set binaryType(type: string) {
    this.ws.binaryType = type as 'arraybuffer';
  }
  get readyState(): number {
    return this.ws.readyState;
  }
  get bufferedAmount(): number {
    return this.ws.bufferedAmount;
  }
  send(data: string | Uint8Array): void {
    this.pass(() => {
      wire.sent++;
      this.ws.send(data);
    });
  }
  close(): void {
    this.pass(() => this.ws.close());
  }
  terminate(): void {
    this.ws.terminate();
  }
  addEventListener(type: 'message' | 'close' | 'error', fn: (e: never) => void): void {
    this.ws.addEventListener(type as 'message', (e) => (type === 'message' ? this.pass(() => fn(e as never)) : fn(e as never)));
  }
  stall(): void {
    this.stuck = [];
  }
  flow(): void {
    const jobs = this.stuck ?? [];
    this.stuck = null;
    for (const job of jobs) job();
  }
  private pass(job: () => void): void {
    if (this.stuck) this.stuck.push(job);
    else job();
  }
}

/** 일어날 때까지 소켓의 일을 돌린다. 끝내 오지 않으면 여기서 실패한다. */
async function until(done: () => boolean): Promise<void> {
  const end = performance.now() + 20_000;
  while (!done()) {
    if (performance.now() > end) throw new Error('기다리던 일이 일어나지 않았다');
    await new Promise((next) => setImmediate(next));
  }
}

/** 날아가는 것이 하나도 없을 때까지: 입장권을 받는 중인 사람 · 열리거나 닫히는 중인 소켓이 없고, 양쪽이 센 수가 같다. */
const settle = (): Promise<void> =>
  until(() => wire.entering === 0 && host.open === wires.size && host.heard === wire.sent && host.said === wire.got && [...wires].every((w) => w.readyState === WebSocket.OPEN));

const STEP = 100;
/** 시계를 민다. */
async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= STEP) {
    vi.advanceTimersByTime(STEP);
    await settle();
  }
}
async function passUntil(done: () => boolean, most = 5 * 60 * SEC): Promise<void> {
  for (let left = most; !done(); left -= STEP) {
    if (left <= 0) throw new Error('기다리던 때가 오지 않았다');
    await pass(STEP);
  }
}

// ── 달리는 사람들 ──

let db: MemoryDb;
let server: Server;
let page: string;
/** 시험마다 새로 여는 방 서버. */
let rooms: DevRooms;
let accounts: BotAccount[];
/** 시험이 끝나면 내보낼 봇. */
const bots: RoomBot[] = [];

beforeAll(async () => {
  const api = apiMiddleware(async () => ({ handle, maxBody: MAX_BODY, deps: { db, ipSalt: DEV_ONLY_SALT, room: rooms.server } }));
  server = createServer((req, res) => api(req, res, () => void res.writeHead(404).end()));
  server.on('upgrade', roomUpgrade(async () => rooms));
  await new Promise<void>((done) => server.listen(0, 'localhost', done));
  openRooms();
  page = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  rooms.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

/** 이 describe만의 새 DB와 봇 여덟. 횟수 한도(한 주소의 입장권은 한 시간 120장, 방 만들기는 한 사람 10번)를 서로 나눠 쓰지 않는다. */
function freshDb(): void {
  beforeAll(async () => {
    db = await memoryDb();
    accounts = await Promise.all(['봇하나', '봇둘', '봇셋', '봇넷', '봇다섯', '봇여섯', '봇일곱', '봇여덟'].map((nick) => signIn(page, nick)));
  }, 60_000);
  afterAll(() => db.close());
}

beforeEach(() => {
  Object.assign(host, { saves: 0, upgrades: 0, open: 0, heard: 0, pings: 0, said: 0 });
  Object.assign(wire, { sent: 0, got: 0, entering: 0 });
  wires.clear();
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  openRooms();
});
afterEach(async () => {
  for (const bot of bots.splice(0)) bot.leave();
  await until(() => wires.size === 0 && host.open === 0); // 닫히다 만 소켓이 다음 시험의 셈에 끼지 않게
  vi.useRealTimers();
});

function openRooms(): void {
  rooms?.close();
  rooms = openDevRooms({ port: (server.address() as AddressInfo).port, secret: DEV_ONLY_ROOM_SECRET });
}

/** 한 바퀴(m)와, 키를 바꾸는 박자(틱): 한 사람이 1초에 여덟 묶음 남짓을 보낸다(가장 바쁠 때 — 설계 3-9절). */
const LAP_M = 3000, TAP = 14;

/**
 * 물리 없이 각본대로 달리는 판: goal(ms) 만에 두 바퀴를 돌고 그때를 방에 알린다. 조작은 게임의 박자(KeySender)로 보내고 장부는 들은 대로 잇는다.
 * 게임과 똑같이 달리는 봇은 아래 「봇」이 본다.
 */
class Script implements BotRace {
  readonly mine: Line[] = [];
  readonly book: Book;
  private readonly race: RaceView;
  private readonly client: RoomClient;
  private readonly goal: number;
  private readonly me: number;
  private readonly sender: KeySender;
  private laps = 0;
  private over = false;

  constructor(race: RaceView, client: RoomClient, goal: number, onSend: () => void) {
    const { runners } = race;
    this.race = race;
    this.client = client;
    this.goal = goal;
    this.me = runners.findIndex((r) => r.id === client.state().you);
    this.book = { seq: 0, at: 0, gathering: false, sheets: runners.map(emptySheet) };
    this.sender = new KeySender((batch) => {
      const ok = client.sendKeys(batch);
      if (ok) onSend();
      return ok;
    }, runners.length);
    client.onSheets((heard) => {
      if ('sheets' in heard) Object.assign(this.book, heard);
      else extend(this.book.sheets[heard.runner]!, heard);
    });
  }

  private get now(): number {
    return this.client.time.now() - this.race.goAt;
  }
  /** 그 사람의 장. */
  sheetOf(id: number): Sheet {
    return this.book.sheets[this.race.runners.findIndex((r) => r.id === id)]!;
  }

  frame(): void {
    const { now, client, goal, mine } = this, tick = Math.floor(now / TICK_MS), deadline = client.state().room!.race!.deadlineMs ?? Infinity;
    const at = Math.floor(tick / TAP) * TAP;
    if (!this.over && at > (mine.at(-1)?.tick ?? 0)) mine.push({ tick: at, kind: LINE.keys, value: 1 + ((at / TAP) % 2) });
    this.flush(tick + 1);
    while (!this.over && now >= ((this.laps + 1) * goal) / 2) {
      const laps = ++this.laps;
      if (laps === 1) client.send({ t: 'lap', laps, distance: LAP_M });
      else this.end(tick, () => client.send({ t: 'finish', ms: goal, bestLapMs: goal / 2 }));
    }
    if (now >= deadline) this.stop();
  }
  stop(): void {
    const { now, client, goal } = this;
    this.end(Math.floor(now / TICK_MS), () => client.send({ t: 'stop', distance: (2 * LAP_M * now) / goal }));
  }
  dispose(): void {}

  private end(tick: number, tell: () => void): void {
    if (this.over) return;
    this.over = true;
    tell();
    this.mine.push({ tick: tick + 1, kind: LINE.end, value: 0 }); // tick까지는 벌써 보냈다
    this.flush(tick + 2);
  }
  private flush(tick: number): void {
    this.sender.flush(tick, this.mine, this.book.sheets[this.me]!, null, true);
  }
}

/** 창 하나: 봇과 그 회선, 그리고 여태 보고 들은 것. */
class Player {
  readonly bot: RoomBot;
  readonly id: number;
  /** 다음 판에서 결승할 시각(ms). */
  goal = 20 * SEC;
  private line: Wire | undefined;
  private stalled = false;
  readonly news: RoomNews[] = [];
  /** 이 판에서 보낸 조작 묶음의 수. */
  sent = 0;
  /** 마지막에 달린(달리는) 판. */
  script: Script | undefined;

  constructor(who: number, want: RoomRequest, config: Partial<RoomConfig> = {}, drive?: ConstructorParameters<typeof RoomBot>[0]['drive']) {
    const account = accounts[who]!;
    this.id = account.id;
    this.bot = new RoomBot({
      account: { ...account, api: { ...account.api, enterRoom: (...a) => this.enter(() => account.api.enterRoom(...a)) } },
      want, page,
      car: { carId: 'car-a', paint: null, carClass: 'S' },
      config: { ...CONFIG, ...config },
      drive: drive ?? ((race, client) => {
        this.sent = 0;
        return (this.script = new Script(race, client, this.goal, () => this.sent++));
      }),
      now: () => Date.now(),
      open: (url) => this.open(url),
    });
    bots.push(this.bot);
    this.bot.client.on((news) => void this.news.push(news));
  }

  private async enter<T>(ask: () => Promise<T>): Promise<T> {
    wire.entering++;
    try {
      return await ask();
    } finally {
      wire.entering--;
    }
  }
  private open(url: string): BotSocket {
    if (this.stalled) throw new Error('망이 멎었다');
    return (this.line = new Wire(url, page));
  }

  get room() {
    return this.bot.room!;
  }
  /** 이어져 있으면 'on', 끝났으면 그 까닭. */
  get link(): RoomEnd | 'on' | 'entering' | 'again' {
    const { link } = this.bot.client.state();
    return link.at === 'off' ? link.why : link.at;
  }
  /** 이 사람이 본 마지막 출발. */
  get race(): RaceView {
    return this.news.findLast((n) => n.t === 'go')!.race;
  }

  async cut(): Promise<void> {
    this.bot.offline();
    await settle();
  }
  async back(): Promise<void> {
    this.bot.online();
    await settle();
  }
  /** 망이 멎는다: 보내고 받는 것이 밀리고 새로 잇지도 못한다. */
  stall(): void {
    this.stalled = true;
    this.line!.stall();
  }
  /** 망이 풀린다: 밀린 것이 먼저 닿고, 끊긴 것으로 쳤으면 그다음에 잇는다. */
  async flow(): Promise<void> {
    this.stalled = false;
    this.line!.flow();
    await settle();
    await this.back();
  }
}

/** n명이 차례로 들어와 앉는다. 첫 사람이 방을 만든다. */
async function gather(n: number, config: Partial<RoomConfig> = {}): Promise<Player[]> {
  const all = [new Player(0, { create: true }, config)];
  await settle();
  for (let k = 1; k < n; k++) {
    all.push(new Player(k, { code: all[0]!.room.code }));
    await settle();
  }
  return all;
}

/** 모두 준비하고 방장이 출발시켜 신호까지 간다. goals = 저마다의 결승 시각. */
async function go(all: Player[], goals: number[]): Promise<void> {
  const boss = all.find((p) => p.id === p.room.hostId)!;
  all.forEach((p, k) => (p.goal = goals[k]!));
  for (const p of all) if (p !== boss) p.bot.ready();
  await settle();
  boss.bot.start();
  await settle();
  for (const p of all) expect(p.room.phase).toBe('race');
  await pass(boss.race.goAt - Date.now());
}

/** 결과가 나올 때까지 간다. 보고 있는 모두에게 같은 결과를 준다. */
async function finish(watching: Player[]): Promise<ResultRow[]> {
  await passUntil(() => watching[0]!.room.phase === 'results');
  const results = watching[0]!.room.results!;
  for (const p of watching) expect(p.room.results).toEqual(results);
  return results;
}

const toLobby = (p: Player): Promise<void> => passUntil(() => p.room.phase === 'lobby', 20 * SEC);
/** 결과표를 [누구, 순위, 기록]으로. */
const board = (rows: ResultRow[]) => rows.map(({ id, rank, ms }) => [id, rank, ms]);
const ids = (all: { id: number }[]): number[] => all.map((p) => p.id);

/**
 * 중계 확인: from이 누른 것이 to의 장부에 그대로(빠짐없이, 차례대로) 적혔다. ms = 판이 끝난 때 — 마지막 결승과 엇갈린 묶음은
 * 방이 이미 판을 닫은 뒤일 수 있어 그 앞까지만 본다.
 */
function expectRelayed(from: Player, to: Player, ms: number): void {
  const early = (lines: Line[]): Line[] => lines.filter((l) => l.tick * TICK_MS < ms - 3 * STEP);
  const got = early(to.script!.sheetOf(from.id).lines);
  expect(got.length).toBeGreaterThan(0);
  expect(got).toEqual(early(from.script!.mine));
}

describe('두 판을 끝까지', () => {
  freshDb();

  for (const n of [2, 5, 8]) {
    it(`${n}명 — 같은 순위와 기록을 보고, 둘째 판은 지난 판의 역순으로 서고, 우승 횟수가 맞는다`, async () => {
      const all = await gather(n);
      expect(all[0]!.room.seats.map((s) => s.build)).toEqual(all.map(() => ROOM_BUILD));
      const wins = new Map(ids(all).map((id) => [id, 0]));
      let grid = ids(all); // 첫 판은 들어온 순서
      // 첫 판은 늦게 온 사람일수록 빠르고, 둘째 판은 둘째로 온 사람이 이긴다
      for (const goals of [all.map((_, k) => 20_000.25 - 700 * k), all.map((_, k) => 15_000.5 + 900 * ((k + n - 1) % n))]) {
        await go(all, goals);
        for (const p of all) expect(p.race).toEqual(all[0]!.race);
        expect(ids(all[0]!.race.runners)).toEqual(grid);

        const results = await finish(all);
        const order = all.map((p, k) => ({ id: p.id, ms: goals[k]! })).sort((a, b) => a.ms - b.ms);
        expect(results.map(({ id, rank, ms, bestLapMs }) => ({ id, rank, ms, bestLapMs }))).toEqual(order.map(({ id, ms }, k) => ({ id, rank: k + 1, ms, bestLapMs: ms / 2 })));
        wins.set(order[0]!.id, wins.get(order[0]!.id)! + 1);
        grid = ids(order).reverse();

        for (const p of all) {
          expect(p.sent).toBeGreaterThan(15 * 8); // 15초 넘게 초당 여덟 묶음
          for (const o of all) expectRelayed(o, p, order.at(-1)!.ms); // 제 것도 돌려받는다: 어디까지 닿았는지는 방만 안다
        }

        await toLobby(all[0]!);
        for (const p of all) {
          expect(p.room.grid).toEqual(grid);
          expect(new Map(p.room.seats.map((s) => [s.id, s.wins]))).toEqual(wins);
          expect(p.room.seats.some((s) => s.ready)).toBe(false);
        }
      }
      expect(all[0]!.room.raceNo).toBe(2);
      expect(host.upgrades).toBe(n); // 아무도 끊긴 적이 없다
    });
  }
});

describe('끊김과 다시 잇기', () => {
  freshDb();

  it('달리다 끊겨도 제자리로 돌아오고, 끊긴 사이에 들어온 결승도 남는다', async () => {
    const all = await gather(3);
    const [, shaky, other] = all as [Player, Player, Player];
    await go(all, [18_000, 12_000, 15_000]);
    await pass(4 * SEC);
    await shaky.cut();
    expect(other.room.seats.map((s) => s.lost)).toEqual([false, true, false]);
    await pass(2 * SEC);
    await shaky.back();
    expect([shaky.link, other.room.seats[1]!.lost]).toEqual(['on', false]);
    await pass(5.9 * SEC);
    await shaky.cut();
    const before = shaky.sent;
    await pass(2 * SEC); // 결승선은 이 사이에 지난다
    expect(other.room.race!.runners.map((r) => r.ms)).toEqual([null, null, null]);
    await shaky.back();
    expect(board(await finish(all))).toEqual([[shaky.id, 1, 12_000], [other.id, 2, 15_000], [all[0]!.id, 3, 18_000]]);
    expect(shaky.sent).toBeGreaterThan(before); // 다시 이은 뒤 못 보낸 조작을 보냈다
    expectRelayed(shaky, other, 18_000);
  });

  it('끊긴 사이에 한 판이 지나가면 준비가 되살아나지 않는다', async () => {
    const all = await gather(3);
    const away = all[2]!;
    const readyOf = () => all[0]!.room.seats[2]!.ready;
    away.bot.ready();
    await settle();
    await away.cut();
    await pass(SEC);
    await away.back();
    await pass(2 * SEC);
    expect([away.link, readyOf()]).toEqual(['on', true]); // 잠깐 끊긴 것이면 되살아난다

    await away.cut();
    await go(all.slice(0, 2), [8000, 8500]);
    await finish(all.slice(0, 2));
    await toLobby(all[0]!);
    expect(all[0]!.room.seats).toHaveLength(3); // 아직 30초가 지나지 않아 자리는 그대로다
    await away.back();
    await pass(3 * SEC);
    expect([away.link, readyOf(), away.bot.seat!.ready]).toEqual(['on', false, false]);
  });

  it('방장이 출발을 누르는 순간 끊겨 있던 손님도 돌아와 이어 달린다', async () => {
    const all = await gather(2);
    const [boss, guest] = all as [Player, Player];
    [boss.goal, guest.goal] = [40_000, 35_000];
    guest.bot.ready();
    await settle();
    guest.stall(); // 방은 아직 모른다: 준비한 사람으로 치고 출발시킨다
    boss.bot.start();
    await pass(26 * SEC); // 25초 조용하면 스스로 끊긴 것으로 친다
    expect([guest.link, guest.news.some((n) => n.t === 'go')]).toEqual(['again', false]);
    await guest.flow();
    expect([guest.link, guest.race.goAt]).toEqual(['on', boss.race.goAt]);
    expect(board(await finish(all))).toEqual([[guest.id, 1, 35_000], [boss.id, 2, 40_000]]);
  });

  it('새 창으로 들어가 달리는데 옛 창이 뒤늦게 이어져도 새 창이 그대로 달린다', async () => {
    const all = await gather(2);
    const [boss, old] = all as [Player, Player];
    await go(all, [12_000, 11_000]);
    await pass(5 * SEC);
    await old.cut();
    const fresh = new Player(1, { code: boss.room.code });
    await settle();
    expect(board(await finish([boss, fresh]))).toEqual([[boss.id, 1, 12_000], [fresh.id, 2, null]]); // 새 창은 달리던 판을 이어 달릴 수 없다
    await toLobby(boss);

    await go([boss, fresh], [12_000, 11_000]);
    await pass(5 * SEC);
    expect(old.link).toBe('again');
    await old.back();
    await pass(SEC);
    expect([old.link, fresh.link]).toEqual(['replaced', 'on']);
    expect(board(await finish([boss, fresh]))).toEqual([[fresh.id, 1, 11_000], [boss.id, 2, 12_000]]);
    expectRelayed(fresh, boss, 12_000);
  });

  // 32초면 브라우저가 스스로 끊긴 것으로 치지만, 밀린 것은 다시 잇기보다 먼저 닿는다.
  // 14.5초에 멎으면 풀렸을 때 상대는 이미 들어왔다 → 밀린 결승 보고에 판이 끝나, 그 뒤의 조작은 적을 곳이 없다
  it.each([
    [12, 6, 20_000, 2],
    [14.5, 6, 15_000, 2],
    [14.5, 32, 15_000, 3],
  ])('%s초에 망이 %s초 멎었다 풀려 밀린 것이 한꺼번에 닿아도 쫓겨나지 않고 결승 기록이 남는다', async (from, stall, relayed, upgrades) => {
    const all = await gather(2);
    const [boss, slow] = all as [Player, Player];
    await go(all, [20_000, 15_000]);
    await pass(from * SEC);
    slow.stall();
    await pass(stall * SEC);
    expect(boss.room.race!.runners.find((r) => r.id === slow.id)!.ms).toBeNull();
    await slow.flow();
    expect(board(await finish(all))).toEqual([[slow.id, 1, 15_000], [boss.id, 2, 20_000]]);
    expect([slow.link, host.upgrades]).toEqual(['on', upgrades]);
    expectRelayed(slow, boss, relayed);
  });
});

/** 지금이 출발부터 ms가 지난 때다(시계는 0.1초씩 간다). */
function expectAt(goAt: number, ms: number): void {
  expect(Math.abs(Date.now() - goAt - ms)).toBeLessThanOrEqual(STEP);
}

describe('판을 마치지 못한 사람', () => {
  freshDb();

  it('1등이 들어오고 50초(두 바퀴)가 지나면 아직 달리는 사람은 「완주 못 함」이다', async () => {
    const all = await gather(3);
    await go(all, [12_000, 100_000, 40_000]);
    const { goAt } = all[0]!.race;
    await passUntil(() => all[1]!.room.race!.deadlineMs !== null);
    for (const p of all) expect(p.room.race!.deadlineMs).toBe(62_000);
    expect(board(await finish(all))).toEqual([[all[0]!.id, 1, 12_000], [all[2]!.id, 2, 40_000], [all[1]!.id, 3, null]]);
    expectAt(goAt, 62_000);
  });

  it('포기하면 남은 사람만 기다린다', async () => {
    const all = await gather(3);
    await go(all, [12_000, 11_000, 10_000]);
    await pass(6 * SEC);
    all[2]!.bot.giveUp();
    await pass(4 * SEC);
    all[1]!.bot.giveUp();
    expect(board(await finish(all))).toEqual([[all[0]!.id, 1, 12_000], [all[1]!.id, 2, null], [all[2]!.id, 3, null]]); // 더 멀리 간 사람이 위다
    expectAt(all[0]!.race.goAt, 12_000);
  });
});

describe('드나들기', () => {
  freshDb();

  it('달리다 방장이 나가면 대기실에서 다음 사람이 방장이 되어 새 판을 연다', async () => {
    const all = await gather(3);
    const [boss, ...rest] = all as [Player, Player, Player];
    await go(all, [9000, 12_000, 11_000]);
    await pass(5 * SEC);
    boss.bot.leave();
    await settle();
    expect(board(await finish(rest))).toEqual([[rest[1]!.id, 1, 11_000], [rest[0]!.id, 2, 12_000], [boss.id, 3, null]]);
    await toLobby(rest[0]!);
    for (const p of rest) expect([p.room.hostId, ids(p.room.seats)]).toEqual([rest[0]!.id, ids(rest)]);
    expect(rest[1]!.news).toContainEqual({ t: 'notice', what: 'host', id: rest[0]!.id, nick: rest[0]!.bot.account.nick });

    await go(rest, [10_000, 11_000]);
    expect(board(await finish(rest))).toEqual([[rest[0]!.id, 1, 10_000], [rest[1]!.id, 2, 11_000]]);
  });

  it('내보낸 사람은 코드로 다시 와도 들어오지 못한다', async () => {
    const all = await gather(3);
    const [boss, out, other] = all as [Player, Player, Player];
    boss.bot.client.send({ t: 'kick', id: out.id });
    await settle();
    expect(out.link).toBe('kicked');
    const again = new Player(1, { code: boss.room.code });
    await settle();
    expect(again.link).toBe('kicked');
    expect([boss, other].map((p) => ids(p.room.seats))).toEqual([ids([boss, other]), ids([boss, other])]);
  });

  it('없는 코드와, 만들고 아무도 들어가지 않은 방의 코드는 「없는 방」이다', async () => {
    const made = await accounts[0]!.api.enterRoom({ create: true }, accounts[0]!.id);
    const { code } = (made as { value: { code: string } }).value;
    const lost = [new Player(1, { code }), new Player(2, { code: String((Number(code) + 1) % 1_000_000).padStart(6, '0') })];
    await settle();
    expect(lost.map((p) => p.link)).toEqual(['missing', 'missing']);
  });
});

describe('무료 한도', () => {
  freshDb();

  it('8명이 2랩을 3분 달리는 판은 저장 30번 미만, 요청 750개 이하다', async () => {
    const all = await gather(8);
    const seated = host.saves;
    await go(all, all.map((_, k) => 160_000 + 4000 * k)); // 꼴찌가 3분 8초
    await finish(all);
    await toLobby(all[0]!);
    // 받는 메시지 스무 개와 업그레이드 하나가 저마다 요청 하나다. 자동 응답 핑도 세는지는 문서에 없어 넣어 둔다
    const requests = host.upgrades + host.heard / 20;
    expect(host.saves - seated).toBeLessThan(30);
    expect(host.heard).toBeGreaterThan(8 * 8 * 150); // 정말로 끝까지 보냈다
    expect(requests).toBeLessThanOrEqual(750);
  });
});

describe('봇', () => {
  freshDb();

  it('같은 이름이면 있던 계정을 다시 쓴다', async () => {
    const { id, nick } = accounts[0]!;
    expect(await signIn(page, nick)).toMatchObject({ id, nick });
    expect(await db.query('SELECT 1 FROM players')).toHaveLength(accounts.length);
  });

  it('로그인 한도에 걸리면 언제 다시 되는지 말한다', async () => {
    const { nick } = accounts[1]!; // 만들 때 한 번 썼다
    await Promise.all(Array.from({ length: LIMITS.login.max - 1 }, () => signIn(page, nick)));
    await expect(signIn(page, nick)).rejects.toThrow(`${nick}: 횟수 한도에 걸렸다. 15분 뒤에 다시 해 본다`);
  });

  it('방 설정은 게임에 있는 트랙과 랩 수만 받는다', () => {
    expect(roomConfig('city', 5)).toMatchObject({ trackId: 'city', laps: 5, timeOfDay: 'day', weather: 'clear', bump: true });
    expect(roomConfig('city', 5, { timeOfDay: 'night', weather: undefined, bump: false })).toMatchObject({ timeOfDay: 'night', weather: 'clear', bump: false });
    expect(() => roomConfig('coast', 1, { weather: 'hail' })).toThrow('없는 날씨다: hail');
    expect(() => roomConfig('coast', 1, { timeOfDay: 'noon' })).toThrow('없는 시간대다: noon');
    expect(() => roomConfig('monaco', 1)).toThrow('없는 트랙이다: monaco(coast · alpine · canyon · city · proving 가운데 하나)');
    for (const laps of [0, 6, 1.5, NaN]) expect(() => roomConfig('coast', laps)).toThrow('랩 수는 1~5다');
  });

  it('게임과 같은 판을 화면 없이 달린다: 셋이 부딪히며 달려 모두 완주하고, 장부와 AI의 기록까지 같다', async () => {
    const warn = vi.spyOn(console, 'warn');
    const pcs: ReturnType<typeof headless>[] = [];
    const drive = (race: RaceView, client: RoomClient, config: RoomConfig) => (pcs[pcs.length] = headless(race, client, config, 0.74 + 0.05 * pcs.length));
    const all = [new Player(0, { create: true }, { laps: 1, classes: null, bump: true }, drive)];
    await settle();
    for (const k of [1, 2]) all.push(new Player(k, { code: all[0]!.room.code }, {}, drive));
    await settle();
    for (const p of all) p.bot.client.send({ t: 'car', ...carOf(0, ['S']) });
    all[0]!.bot.client.send({ t: 'ai', add: true });
    await settle();
    await go(all, [0, 0, 0]);
    const results = await finish(all);
    expect(results.map((r) => r.ms! > 50 * SEC)).toEqual([true, true, true]);
    await pass(SEC); // 닫힌 장부로 끝까지 돈다
    const books = pcs.map(({ session }) => (session as unknown as { rewind: { book: Book } }).rewind.book.sheets);
    expect(books[0]!.map((s) => s.lines.length > 50)).toEqual([true, true, true]);
    for (const sheets of books.slice(1)) expect(sheets).toEqual(books[0]);
    for (const { session } of pcs) expect(session.runners.map((r) => r.ms)).toEqual(pcs[0]!.session.runners.map((r) => results.find((x) => x.id === r.id)!.ms));
    expect(warn).not.toHaveBeenCalled(); // 레이스가 어긋났다
    warn.mockRestore();
  }, 60_000);

  it('내버려 두면 스스로 준비하고 출발해 판을 되풀이한다 — 등급 제한이 걸리면 차도 바꾼다', async () => {
    const all = await gather(3);
    const boss = all[0]!;
    keepRacing(all[2]!.bot, 2);
    await pass(2 * SEC);
    expect(boss.room.seats.map((s) => s.ready)).toEqual([false, false, true]); // 방에 아무 일이 없어도 준비한다

    all.forEach((p, k) => {
      p.goal = 8000 + 100 * k;
      if (k < 2) keepRacing(p.bot, k, k === 0);
    });
    boss.bot.client.send({ t: 'car', ...carOf(0, ['A']) });
    boss.bot.client.send({ t: 'config', config: { ...CONFIG, classes: ['A', 'B'] } });
    await passUntil(() => boss.room.raceNo === 2);
    expect(boss.room.seats[0]!.carClass).toBe('A');
    for (const s of boss.room.seats) expect(['A', 'B']).toContain(s.carClass);
    expect(boss.room.seats.map((s) => s.wins)).toEqual([1, 0, 0]);
  });
});
