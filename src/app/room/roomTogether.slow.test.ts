import { Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createRng } from '../../core/rng';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import type { RoomSay } from '../../online/room/client';
import { ROOM_PROTOCOL, type RoomView, type ServerMsg } from '../../online/room/protocol';
import { BUDGET, RoomHost, type Held, type HostSocket } from '../../online/room/roomHost';
import { conn, raceOf, racing, T0 } from '../../online/room/roomTestKit';
import type { Book, News } from '../../online/room/sheet';
import { encodeBatch, encodeBook, openBook, openNews } from '../../online/room/sheetCodec';
import { buildRacingLine, RIVAL_LINE } from '../../sim/ai/racingLine';
import { buildTrack } from '../../sim/track/track';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { carById } from '../../data/cars';
import { Rivals } from '../Rivals';
import { racer } from './roomNetKit';
import type { RoomRewind } from './roomRewind';
import { RoomSession } from './roomSession';

/** 진짜 방(RoomHost)에 이은 PC 여럿이 한 판을 끝까지 달린다: 회선이 느리고 흔들리고 끊겨도 결과표와 레이스가 모두 같다. */

vi.mock('../../render/car/modelCar', async (orig) => ({
  ...(await orig<typeof import('../../render/car/modelCar')>()),
  loadCarTemplate: () => new Promise(() => {}),
}));

const track = buildTrack(COAST_CIRCUIT.layout), line = buildRacingLine(track, RIVAL_LINE);
const { startS } = COAST_CIRCUIT;
const PLAYERS = ['porsche-911-gt3-rs', 'lamborghini-aventador-svj', 'ferrari-812-competizione', 'mclaren-p1'];

/** 한 PC의 회선(한쪽 길, ms)과 화면(초당 장)과 시계 오차(ms). */
interface Line { delay: number; jitter?: number; fps?: number; clock?: number }

class Sock implements HostSocket {
  readonly pingedAt = null;
  attachment: Held | null;
  deliver: (data: string | Uint8Array) => void = () => {};
  constructor(attachment: Held | null = null) {
    this.attachment = attachment;
  }
  send(data: string | Uint8Array): void {
    this.deliver(typeof data === 'string' ? data : data.slice());
  }
  close(): void {}
}

class World {
  now = T0 - 200;
  host: RoomHost;
  readonly pcs: Pc[] = [];
  private jobs: { at: number; n: number; fn: () => void }[] = [];
  private n = 0;
  private core = '';
  private wake: (() => void) | undefined;
  private readonly socks: Sock[];

  constructor(lines: readonly Line[], { ai = 2, laps = 1, bump = true } = {}) {
    const ids = lines.map((_, i) => i + 1), base = raceOf(ids, { ai: Array.from({ length: ai }, (_, i) => i * 2), seed: 5 });
    base.runners.forEach((r, i) => (r.carId = PLAYERS[i]!));
    const room = racing(ids, ids, { race: base });
    Object.assign(room.core.config, { laps, bump });
    this.core = JSON.stringify(room.core);
    this.socks = ids.map((id) => new Sock({ v: ROOM_PROTOCOL, ...conn(id) }));
    this.host = this.boot();
    const view: RoomView = JSON.parse(JSON.stringify({ ...room.core, seats: room.core.seats.map((s) => ({ ...s, away: null, pct: null, lost: false })) }));
    lines.forEach((l, i) => this.pcs.push(new Pc(this, i, l, this.socks[i]!, structuredClone(view))));
  }
  private boot(): RoomHost {
    return new RoomHost({
      load: () => JSON.parse(this.core), save: (c) => void (this.core = JSON.stringify(c)), wipe: () => {}, sockets: () => this.socks, now: () => this.now, seed: () => 5, budget: () => BUDGET.open,
      wake: (at) => {
        this.wake?.();
        this.wake = at === null ? undefined : this.later(at, () => this.host.alarm());
      },
    });
  }
  /** 방 서버가 메모리를 잃고 다시 시작한다(소켓은 이어져 있다). */
  restart(): void {
    this.host = this.boot();
  }
  plug(sock: Sock, on: boolean): void {
    if (on) this.socks.push(sock);
    else this.socks.splice(this.socks.indexOf(sock), 1);
  }
  later(at: number, fn: () => void): () => void {
    const job = { at, n: this.n++, fn };
    this.jobs.push(job);
    return () => void (this.jobs = this.jobs.filter((j) => j !== job));
  }
  /** 서버 시각 to까지 돌린다. */
  run(to: number): void {
    for (;;) {
      const next = this.jobs.reduce<typeof this.jobs[number] | undefined>((a, b) => (!a || b.at < a.at || (b.at === a.at && b.n < a.n) ? b : a), undefined);
      if (!next || next.at > to) break;
      this.jobs = this.jobs.filter((j) => j !== next);
      this.now = Math.max(this.now, next.at);
      next.fn();
    }
    this.now = to;
  }
  get saved(): { phase: string; race: RoomView['race']; results?: unknown; seats: { id: number; resumeHash: string }[] } {
    return JSON.parse(this.core);
  }
}

class Pc {
  readonly session: RoomSession;
  readonly car: Vehicle;
  readonly rivals = new Rivals(new Scene(), track, line);
  readonly said: RoomSay[] = [];
  /** 방이 닫힌 뒤 AI 기록이 다 채워지는 데 걸린 프레임. */
  tailFrames = 0;
  private readonly world: World;
  private readonly line: Line;
  private readonly rng;
  private room: RoomView;
  private sock: Sock | undefined;
  private hear: (p: News | Book) => void = () => {};
  /** 앞선 것보다 먼저 닿지 않는다(TCP). */
  private readonly last = { up: 0, down: 0 };
  private readonly id: number;

  constructor(world: World, i: number, l: Line, sock: Sock, room: RoomView) {
    this.world = world;
    this.line = l;
    this.room = room;
    this.id = i + 1;
    this.rng = createRng(77 + i);
    this.plug(sock);
    this.car = new Vehicle(calibrate(carById(PLAYERS[i]!)!));
    const drive = racer(track, 1, 0.9 + 0.03 * i, createRng(31 + i));
    this.session = new RoomSession(room.race!, {
      client: {
        time: { now: () => world.now + (l.clock ?? 0) } as never,
        state: () => ({ link: { at: this.sock ? 'on' : 'again' }, you: this.id, room: this.room }) as never,
        heardAt: 0,
        ping: () => {},
        send: (msg) => {
          this.said.push(msg);
          return this.up(JSON.stringify(msg));
        },
        sendKeys: (batch) => this.room.phase === 'race' && this.up(encodeBatch(batch)),
        sendBook: (book) => void this.up(encodeBook(book)),
        onSheets: (fn) => {
          this.hear = fn;
          return () => {};
        },
      },
      track, startS, gripScale: 1, assists: i === 1 ? 1 : 0, car: this.car, ai: this.rivals,
      drive: (me, tick, input) => drive(me, this.session.world.cars.filter((v) => v !== me), tick, input),
    });
    this.frame();
  }

  private frame(): void {
    const { world, line: { fps = 60 }, session } = this;
    session.update(emptyInput());
    if (session.world && this.room.phase !== 'race' && this.rivals.list.some((_, i) => session.aiMs(i) === null)) this.tailFrames++;
    world.later(world.now + 1000 / fps, () => this.frame());
  }
  private wire(way: 'up' | 'down', fn: () => void): void {
    const { delay, jitter = 0 } = this.line, { last, sock } = this;
    last[way] = Math.max(last[way], this.world.now + delay + this.rng.next() * jitter);
    this.world.later(last[way], () => void (this.sock === sock && fn()));
  }
  private up(data: string | Uint8Array): boolean {
    const { sock } = this;
    if (!sock) return false;
    this.wire('up', () => this.world.host.message(sock, data));
    return true;
  }
  private plug(sock: Sock): void {
    this.sock = sock;
    sock.deliver = (data) => this.wire('down', () => {
      if (typeof data === 'string') {
        const msg = JSON.parse(data) as ServerMsg;
        if (msg.t === 'welcome' || msg.t === 'room') this.room = msg.room;
        return;
      }
      const sheets = openNews(data) ?? openBook(data);
      if (sheets) this.hear(sheets);
    });
  }
  cut(): void {
    const { sock } = this;
    this.sock = undefined;
    this.world.plug(sock!, false);
    this.world.host.closed(sock!);
  }
  leave(): void {
    this.session.stop();
    this.up(JSON.stringify({ t: 'leave' }));
    this.world.later(this.world.now + 1000, () => this.cut());
  }
  back(): void {
    const sock = new Sock(), { world } = this;
    this.plug(sock);
    world.plug(sock, true);
    world.host.enter(sock, {
      pass: { hash: world.saved.seats.find((s) => s.id === this.id)!.resumeHash },
      hello: { v: ROOM_PROTOCOL, build: '3.1', car: { carId: 'car-a', paint: null, carClass: 'S' }, config: this.room.config, win: `win-${this.id}`, again: true },
      resume: { token: 't', hash: `again-${this.id}-${world.now}` },
    });
  }
  get rewind(): RoomRewind {
    return (this.session as unknown as { rewind: RoomRewind }).rewind;
  }
}

/** 판이 닫힐 때까지 돌리고, 결과표가 다 찰 때까지 둔다. at = 그 시각(초)에 할 일. */
function play(w: World, at: Record<number, () => void> = {}): void {
  const todo = Object.entries(at).map(([s, fn]) => ({ at: T0 + Number(s) * 1000, fn })).sort((a, b) => a.at - b.at);
  while (w.saved.phase === 'race' && w.now < T0 + 200_000) {
    const next = Math.min(w.now + 500, todo[0]?.at ?? Infinity);
    w.run(next);
    if (todo[0]?.at === next) todo.shift()!.fn();
  }
  w.run(w.now + 4000);
}

/** 결과표의 AI, 방이 받은 기록, 굳은 장부가 모두 같다. */
function same(w: World, pcs = w.pcs): void {
  const [first] = pcs as [Pc], ai = first.rivals.list.map((_, i) => first.session.aiMs(i));
  expect(ai.every((ms) => ms !== null)).toBe(true);
  for (const p of pcs) {
    expect(p.rewind.split).toBe(false);
    expect(p.rivals.list.map((_, i) => p.session.aiMs(i))).toEqual(ai);
    expect(p.rewind.book.sheets).toEqual(first.rewind.book.sheets);
    w.saved.race!.runners.forEach(({ ms }, i) => expect(p.session.runners[i]!.ms).toBe(ms));
  }
  const tick = Math.min(...pcs.map((p) => p.session.ticks));
  for (let t = 0; t <= tick; t += 80) for (const p of pcs) p.session.runners.forEach((r, i) => {
    const other = first.session.runners[i]!;
    if (t <= Math.min(r.log.lastTick, other.log.lastTick)) expect(r.log.distanceAt(t)).toBe(other.log.distanceAt(t));
  });
}
/** 저마다 판의 끝(결승이거나 멈춤)을 꼭 한 번 알리고, 방이 적은 것도 그것이다. */
function onceEach(w: World, pcs = w.pcs): void {
  for (const p of pcs) {
    const ends = p.said.filter((m) => m.t === 'finish' || m.t === 'stop'), { ms, out } = w.saved.race!.runners[p.session.me]!;
    expect(ends).toHaveLength(1);
    expect(out ? null : ms).toBe(ends[0]!.t === 'finish' ? ends[0]!.ms : null);
  }
  expect(w.saved.race!.runners.some((r) => r.ms !== null)).toBe(true);
}

describe('한 방의 모든 PC가 같은 레이스를 달린다', () => {
  it.each<[string, Line[]]>([
    ['가까운 셋', [{ delay: 20, jitter: 10 }, { delay: 30, jitter: 15, fps: 144 }, { delay: 25, clock: 8 }]],
    ['먼 셋, 시계와 화면이 제각각', [{ delay: 25, jitter: 20, clock: 12 }, { delay: 75, jitter: 40, fps: 144, clock: -15 }, { delay: 100, jitter: 40, fps: 30 }]],
  ])('%s: 결과표가 같고, 저마다 끝을 한 번 알린다', (_, lines) => {
    const w = new World(lines);
    play(w);
    same(w);
    onceEach(w);
  }, 120_000);

  it('통과하는 방도 같다', () => {
    const w = new World([{ delay: 40, jitter: 20 }, { delay: 60 }], { bump: false });
    play(w);
    same(w);
    onceEach(w);
  }, 120_000);

  it('끊겼다 돌아온 사람도 같은 레이스로 끝난다', () => {
    const w = new World([{ delay: 40 }, { delay: 60 }, { delay: 50 }]), [, b] = w.pcs as [Pc, Pc, Pc];
    play(w, { 15: () => b.cut(), 16: () => b.back(), 25: () => b.cut(), 33: () => b.back() });
    same(w);
    onceEach(w);
  }, 120_000);

  it('나간 사람의 차는 모두의 화면에서 같은 자리에 천천히 서고, 남은 사람은 그대로 달린다', () => {
    const w = new World([{ delay: 40 }, { delay: 60 }, { delay: 100 }]), [host, ...rest] = w.pcs as [Pc, Pc, Pc];
    play(w, { 20: () => host.leave() });
    same(w, rest);
    onceEach(w);
  }, 120_000);

  it('방 서버가 다시 시작해도 같은 레이스로 끝난다', () => {
    const w = new World([{ delay: 40 }, { delay: 60 }, { delay: 50 }]);
    play(w, { 30: () => w.restart() });
    same(w);
    onceEach(w);
  }, 120_000);

  it('끊긴 사이에 판이 닫힌 사람도 돌아오면 같은 결과를 본다(환영과 장부 사이에 화면을 여러 장 그려도)', () => {
    const w = new World([{ delay: 40 }, { delay: 60, jitter: 80, fps: 144 }]), [, b] = w.pcs as [Pc, Pc];
    play(w, { 20: () => b.cut() }); // 1등이 들어온 뒤의 마감까지 지나 판이 닫혔다
    expect(w.saved.phase).toBe('results');
    b.back();
    w.run(w.now + 3000);
    expect(w.saved.phase).toBe('results');
    same(w);
  }, 120_000);
});
