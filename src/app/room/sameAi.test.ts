import { Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { carById } from '../../data/cars';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import type { RoomPoses, RoomSay } from '../../online/room/client';
import { follow, openLedger, type AiLog } from '../../online/room/ledger';
import { openRelay } from '../../online/room/poseCodec';
import type { RoomView, ServerMsg } from '../../online/room/protocol';
import { BUDGET, RoomHost, type HostSocket } from '../../online/room/roomHost';
import { conn, raceOf, racing, T0 } from '../../online/room/roomTestKit';
import type { Conn } from '../../online/room/state';
import { createRng } from '../../core/rng';
import { AiDriver } from '../../sim/ai/driver';
import { purePursuitSteer } from '../../sim/ai/purePursuit';
import { buildRacingLine } from '../../sim/ai/racingLine';
import { SIM_STEP } from '../../sim/step';
import { buildTrack } from '../../sim/track/track';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput, FULL_ASSISTS, type DriverInput } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { Rivals } from '../Rivals';
import type { AiRewind } from './aiRewind';
import { aiState } from './aiTestKit';
import { RoomSession } from './roomSession';

/** 진짜 방 운전기(RoomHost)에 이은 PC 여럿: 저마다 AI를 들이받고, 회선이 느리고 흔들리고 끊겨도 AI와 그 기록은 모두 같다. */

vi.mock('../../render/car/modelCar', async (orig) => ({
  ...(await orig<typeof import('../../render/car/modelCar')>()),
  loadCarTemplate: () => new Promise(() => {}),
}));

const track = buildTrack(COAST_CIRCUIT.layout), line = buildRacingLine(track, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 });
const { startS } = COAST_CIRCUIT, L = track.length;
const PLAYERS = ['porsche-911-gt3-rs', 'lamborghini-aventador-svj', 'ferrari-812-competizione'];
const ahead = (a: Vehicle, b: Vehicle): number => ((a.q.s - b.q.s + 1.5 * L) % L) - L / 2;

/** 한 PC의 회선(한쪽 길, ms)과 화면(초당 장)과 시계 오차(ms). */
interface Line { delay: number; jitter?: number; fps?: number; clock?: number }

class World {
  now = T0 - 200;
  readonly host: RoomHost;
  readonly pcs: Pc[] = [];
  private jobs: { at: number; n: number; fn: () => void }[] = [];
  private n = 0;
  private core = '';

  constructor(lines: readonly Line[], { ai = 3, laps = 1 } = {}) {
    const ids = lines.map((_, i) => i + 1), base = raceOf(ids, { ai: Array.from({ length: ai }, (_, i) => i * 2), seed: 5 });
    base.runners.forEach((r, i) => (r.carId = PLAYERS[i]!));
    const room = racing(ids, ids, { race: base });
    room.core.config.laps = laps;
    this.core = JSON.stringify(room.core);
    let wake: (() => void) | undefined;
    const socks = ids.map((id) => new Sock(conn(id)));
    this.host = new RoomHost({
      load: () => JSON.parse(this.core), save: (c) => void (this.core = JSON.stringify(c)), wipe: () => {}, sockets: () => socks, now: () => this.now, seed: () => 5, budget: () => BUDGET.open,
      wake: (at) => {
        wake?.();
        wake = at === null ? undefined : this.later(at, () => this.host.alarm());
      },
    });
    const view: RoomView = JSON.parse(JSON.stringify({ ...room.core, seats: room.core.seats.map((s) => ({ ...s, away: null, pct: null, lost: false })) }));
    lines.forEach((l, i) => this.pcs.push(new Pc(this, i, l, socks[i]!, structuredClone(view))));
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
  get phase(): string {
    return (JSON.parse(this.core) as { phase: string }).phase;
  }
  hashOf(id: number): string {
    return (JSON.parse(this.core) as { seats: { id: number; resumeHash: string }[] }).seats.find((s) => s.id === id)!.resumeHash;
  }
}

class Sock implements HostSocket {
  readonly pingedAt = null;
  attachment: Conn | null;
  deliver: (data: string | Uint8Array) => void = () => {};
  constructor(attachment: Conn | null = null) {
    this.attachment = attachment;
  }
  send(data: string | Uint8Array): void {
    this.deliver(typeof data === 'string' ? data : data.slice());
  }
  close(): void {}
}

class Pc {
  readonly session: RoomSession;
  readonly car: Vehicle;
  readonly rivals = new Rivals(new Scene(), track, line);
  aiLog: AiLog = { turn: 0, lines: [] };
  /** 그려진 AI가 한 화면 사이에 제 빠르기로 갈 자리에서 벗어난 가장 큰 거리(m). */
  hop = 0;
  sent = 0;
  /** 방이 닫힌 순간의 AI 기록. */
  results?: (number | null)[];
  private readonly world: World;
  private readonly line: Line;
  private readonly rng;
  private room: RoomView;
  private sock: Sock | undefined;
  private hear: (p: RoomPoses) => void = () => {};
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
    const driver = new AiDriver(track, line, this.car, { pace: 0.99, seed: 40 + i, gripScale: 1 }), pc = this;
    this.session = new RoomSession(room.race!, {
      client: {
        time: { now: () => world.now + (l.clock ?? 0) } as never,
        get aiLog() { return pc.aiLog; },
        state: () => ({ link: { at: this.sock ? 'on' : 'again' }, you: this.id, room: this.room }) as never,
        heardAt: 0,
        ping: () => {},
        send: (msg: RoomSay) => this.up(JSON.stringify(msg)),
        sendPoses: (bytes) => this.up(bytes.slice()),
        onPoses: (fn) => {
          this.hear = fn;
          return () => {};
        },
      },
      track, startS, gripScale: 1, assists: FULL_ASSISTS, car: this.car, ai: this.rivals,
      drive: (_cars, input) => this.hunt(driver, input),
    });
    this.frame();
  }

  /** 앞의 AI를 쫓아가 들이받고, 없으면 늦춰서 뒤의 AI를 기다린다. */
  private hunt(driver: AiDriver, input: DriverInput): void {
    const { car } = this, prey = this.rivals.list.map((r) => r.vehicle).filter((v) => ahead(v, car) > 0 && ahead(v, car) < 60).sort((a, b) => ahead(a, car) - ahead(b, car))[0];
    driver.update(SIM_STEP, [], input);
    if (prey) {
      input.nitro = true;
      if (Math.abs(prey.q.lateral - car.q.lateral) < 6) input.steer = purePursuitSteer(car, track, 14, prey.q.lateral + 0.5);
      if (car.speed < 45) Object.assign(input, { throttle: 1, brake: 0 });
    } else if (car.speed > 22 && this.session.ticks < 5000) Object.assign(input, { throttle: 0, brake: 0.3 });
  }

  private frame(): void {
    const { world, line: { fps = 60 }, session } = this;
    const was = this.rivals.list.map(({ vehicle: v }) => ({ x: v.x, z: v.z, vx: v.vx, vz: v.vz, tick: session.ticks }));
    session.update(emptyInput());
    this.rivals.list.forEach(({ vehicle: v }, i) => {
      const w = was[i]!, t = (session.ticks - w.tick) * SIM_STEP;
      this.hop = Math.max(this.hop, Math.hypot(v.x - w.x - ((v.vx + w.vx) / 2) * t, v.z - w.z - ((v.vz + w.vz) / 2) * t));
    });
    if (this.room.phase === 'results') this.results ??= this.rivals.list.map((_, i) => session.aiMs(i));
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
    this.sent++;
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
      const l = openLedger(data);
      if (l) this.aiLog = follow(this.aiLog, l);
      else {
        const p = openRelay(data);
        if (p) this.hear(p);
      }
    });
  }
  /** 인터넷이 끊긴다: 날아가던 것도 닿지 않는다. */
  cut(): void {
    const { sock } = this;
    this.sock = undefined;
    this.world.host.closed(sock!);
  }
  /** 방을 나간다. */
  leave(): void {
    this.world.host.message(this.sock!, JSON.stringify({ t: 'leave' }));
    this.cut();
  }
  back(): void {
    const sock = new Sock();
    this.plug(sock);
    this.world.host.enter(sock, { pass: { hash: this.world.hashOf(this.id) }, hello: { v: 1, build: '3.1', car: { carId: 'car-a', paint: null, carClass: 'S' }, config: this.room.config, win: `win-${this.id}`, again: true }, resume: { token: 't', hash: `again-${this.id}-${this.world.now}` } });
  }
  get state(): string {
    return aiState(this.play.run);
  }
  get play(): AiRewind {
    return (this.session as unknown as { play: AiRewind }).play;
  }
}

const hits = (pc: Pc): number[] => pc.aiLog.lines.filter((l) => l.ai !== null).map((l) => l.runner);
/** 판이 닫힐 때까지 돌리고, 날아가던 것이 모두 닿게 둔다. at = 그 시각(초)에 할 일. */
function play(w: World, at: Record<number, () => void> = {}): void {
  const todo = Object.entries(at).map(([s, fn]) => ({ at: T0 + Number(s) * 1000, fn })).sort((a, b) => a.at - b.at);
  while (w.phase === 'race' && w.now < T0 + 200_000) {
    const next = Math.min(w.now + 500, todo[0]?.at ?? Infinity);
    w.run(next);
    if (todo[0]?.at === next) todo.shift()!.fn();
  }
  w.run(w.now + 2000);
}
/** 장부 · 결승 기록 · 같은 틱의 AI가 모두 비트까지 같다. */
function same(w: World, pcs = w.pcs): void {
  const [first] = pcs as [Pc], tick = Math.max(...pcs.map((p) => p.play.tick));
  expect(first.results!.every((ms) => ms !== null)).toBe(true);
  for (const p of pcs) {
    expect(p.aiLog.lines).toEqual(first.aiLog.lines);
    expect(p.results).toEqual(first.results);
    while (p.play.tick < tick) p.play.advance();
    p.play.settle(Infinity);
  }
  expect(new Set(pcs.map((p) => p.state)).size).toBe(1);
}
const rams = (pc: Pc, runner: number): number => hits(pc).filter((r) => r === runner).length;

describe('모든 PC의 AI가 같다', () => {
  it.each<[string, Line[]]>([
    ['50 · 150ms', [{ delay: 25 }, { delay: 75, fps: 144 }]],
    ['50 · 150 · 400ms에 흔들림', [{ delay: 25, jitter: 20, clock: 12 }, { delay: 75, jitter: 60, fps: 144, clock: -15 }, { delay: 200, jitter: 150, fps: 30 }]],
  ])('저마다 AI를 들이받아도 자리와 결승 기록이 비트까지 같다: %s', (_, lines) => {
    const w = new World(lines);
    play(w);
    same(w);
    expect(hits(w.pcs[0]!).length).toBeGreaterThan(100);
    for (const p of w.pcs) {
      expect(rams(w.pcs[0]!, w.pcs.indexOf(p))).toBeGreaterThan(0);
      expect(p.hop).toBeLessThan(1); // 화면의 AI는 순간 이동하지 않는다
      expect(p.sent / (p.session.ticks * SIM_STEP)).toBeLessThan(11); // 문질러도 자세의 초당 10번에 얹혀 간다
    }
  }, 60_000);

  it('끊긴 동안 저 혼자 들이받은 것은 없던 일이 되고, 다시 이으면 모두와 같아진다. 잠깐 끊긴 것은 뒤늦게라도 적힌다', () => {
    const w = new World([{ delay: 40 }, { delay: 60 }]), [a, b] = w.pcs as [Pc, Pc];
    let alone = 0;
    play(w, {
      15: () => b.cut(),
      16: () => b.back(),
      25: () => {
        alone = rams(a, 1);
        b.cut();
      },
      40: () => {
        expect(rams(a, 1)).toBe(alone);
        b.back();
      },
    });
    same(w);
    expect(rams(a, 0)).toBeGreaterThan(5);
  }, 60_000);

  it('방장이 나가도 남은 사람들의 AI는 그대로 달린다', () => {
    const w = new World([{ delay: 40 }, { delay: 60 }, { delay: 100 }]), [host, ...rest] = w.pcs as [Pc, Pc, Pc];
    play(w, {
      20: () => {
        host.leave();
      },
    });
    same(w, rest);
    expect(rest[0]!.aiLog.lines.some((l) => l.runner === 0)).toBe(true);
  }, 60_000);
});
