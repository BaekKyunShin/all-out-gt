import { Scene } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carById, CARS } from '../../data/cars';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import type { RoomSay, RoomState } from '../../online/room/client';
import type { RaceView, RoomView, RunnerView } from '../../online/room/protocol';
import { LINE, SheetBook, type Batch, type Book, type Line, type News } from '../../online/room/sheet';
import { raceCapMs } from '../../online/room/state';
import { buildRacingLine, RIVAL_LINE } from '../../sim/ai/racingLine';
import { driftNitro } from '../../sim/race/drift';
import { createGhostPose } from '../../sim/race/motionLerp';
import { keyDrive } from '../../sim/room/keyDrive';
import { KEY, keysOf } from '../../sim/room/keys';
import type { RoomWorld } from '../../sim/room/roomWorld';
import { SIM_STEP } from '../../sim/step';
import { buildTrack } from '../../sim/track/track';
import type { AssistLevel } from '../../sim/vehicle/assistLevels';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput, type DriverInput } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { Rivals } from '../Rivals';
import { friendPaint } from './friendPaint';
import type { RoomRewind } from './roomRewind';
import { RoomSession, type RoomEvents } from './roomSession';

// 실사 모델은 받지 않는다(직접 만든 차체로 선다)
vi.mock('../../render/car/modelCar', async (orig) => ({
  ...(await orig<typeof import('../../render/car/modelCar')>()),
  loadCarTemplate: () => new Promise(() => {}),
}));

const track = buildTrack(COAST_CIRCUIT.layout);
const line = buildRacingLine(track, RIVAL_LINE);
const { startS } = COAST_CIRCUIT;
const GO = 1_800_000_000_000;
const TICK = SIM_STEP * 1000;
const PLAYERS = ['porsche-911-gt3-rs', CARS[3]!.id, CARS[7]!.id];
/** 방 시계가 그 틱에 막 들어섰을 때(부동소수 오차를 피해 조금 뒤). */
const at = (tick: number): number => GO + tick * TICK + 0.01;

/** 친구 한 사람: 지금 누르는 키(null = 소식이 없다). */
type Friend = ((car: Vehicle, tick: number) => number | null);
const still: Friend = () => 0, go: Friend = () => KEY.gas, silent: Friend = () => null;
/** 키보드로 달리는 친구. corner가 클수록 빠르다. */
function racer(corner: number): Friend {
  const drive = keyDrive(track, 1, { corner }), input = emptyInput();
  return (car, tick) => {
    drive(car, tick, input);
    return keysOf(input);
  };
}

interface Setup {
  you?: number; laps?: number; ai?: number[]; humans?: number; seed?: number; bump?: boolean; assists?: AssistLevel;
  /** 자동 주행의 빠르기(굽이 한계의 몫). 없으면 넘긴 조작으로 달린다. */
  auto?: number;
  /** 자동 주행이 이만큼(틱) 늦게 출발한다. */
  wait?: number;
  /** 방에서 나까지(ms). */
  lag?: number;
  /** 장면을 다 지은 때(틱). 없으면 출발 7초 앞이다. */
  born?: number;
  /** 나를 뺀 사람들(출발 자리 차례). 없으면 서 있다. */
  friends?: Friend[];
}

/** 방 하나와 그 방을 보는 한 PC. 방은 진짜 장부(SheetBook)이고, 친구의 장은 시험이 적는다. 시각도 시험이 민다. */
class Pc {
  now = GO - 7000;
  readonly sent: { tick: number; msg: RoomSay }[] = [];
  readonly batches: { tick: number; batch: Batch }[] = [];
  /** 보낸 차례 그대로(조작은 여기까지 안다는 틱). */
  readonly wire: (string | number)[] = [];
  readonly books: Book[] = [];
  /** 소켓이 받아 준다. */
  open = true;
  /** 보냈지만 방에 닿지 않는다(소켓이 말없이 죽어 간다). */
  lost = false;
  /** 서버가 핑에 답한다. 아니면 내 소켓이 말없이 죽었다. */
  answers = true;
  pings = 0;
  heardAt = 0;
  readonly sheets: SheetBook;
  state: RoomState;
  readonly race: RaceView;
  readonly car: Vehicle;
  readonly ai = new Rivals(new Scene(), track, line);
  readonly session: RoomSession;
  readonly friends = new Map<number, Friend>();
  private readonly lag: number;
  private readonly you: number;
  private inbox: { at: number; sheets: News | Book }[] = [];
  private hear: ((sheets: News | Book) => void) | null = null;

  constructor({ you = 0, laps = 1, ai = [], humans = 2, seed = 5, bump = true, assists = 0, auto, wait = 0, lag = 0, born, friends = [] }: Setup = {}, mail: (News | Book)[] = []) {
    const runners = PLAYERS.slice(0, humans).map((carId, i): RunnerView => ({ id: 11 + i, nick: `p${i}`, carId, paint: null, laps: 0, ms: null, bestLapMs: null, out: false }));
    this.race = { goAt: GO, seed, runners, ai, aiClass: 'S', deadlineMs: null };
    this.sheets = new SheetBook(GO, humans, GO - 7000);
    if (born !== undefined) this.now = at(born);
    this.lag = lag;
    this.you = you;
    runners.map((_, i) => i).filter((i) => i !== you).forEach((r, k) => this.friends.set(r, friends[k] ?? still));
    const seats = runners.map(({ id }) => ({ id, away: null, lost: false }));
    const room = { code: '482913', phase: 'race', config: { trackId: 'coast', laps, bump }, seats, race: this.race } as unknown as RoomView;
    this.state = { link: { at: 'on' }, you: 11 + you, room };
    this.car = new Vehicle(calibrate(carById(PLAYERS[you]!)!));
    this.car.nitro = 0.3; // 앞 판에서 쓰던 차
    const pc = this;
    this.session = new RoomSession(this.race, {
      client: {
        time: { now: () => this.now } as never,
        state: () => this.state,
        get heardAt() {
          return pc.heardAt;
        },
        ping: () => {
          this.pings++;
          if (this.answers) this.heardAt = this.now;
        },
        send: (msg) => {
          this.sent.push({ tick: this.session.ticks, msg });
          this.wire.push(msg.t);
          return true;
        },
        sendKeys: (batch) => {
          if (!this.open) return false;
          this.batches.push({ tick: this.session.ticks, batch: structuredClone(batch) });
          this.wire.push(batch.cov);
          if (!this.lost) this.post(this.sheets.take(you, structuredClone(batch), this.now));
          return true;
        },
        sendBook: (book) => void this.books.push(structuredClone(book)),
        onSheets: (fn) => {
          mail.forEach(fn);
          this.hear = fn;
          return () => (this.hear = null);
        },
      },
      track, startS, gripScale: 1, assists, car: this.car, ai: this.ai,
      ...(auto === undefined ? {} : { drive: keyDriver(auto, wait) }),
    });
  }

  /** 방이 모두에게 알린 것. 내게는 lag 뒤에 온다. */
  post(news: News | Book | undefined): void {
    if (news && this.state.link.at === 'on') this.inbox.push({ at: this.now + this.lag, sheets: structuredClone(news) });
  }
  /** 친구가 지금까지의 조작을 방에 보낸다. */
  private press(r: number, friend: Friend): void {
    const cov = Math.floor((this.now - GO) / TICK), sheet = this.sheets.sheets[r]!, from = sheet.cov;
    if (cov <= from) return;
    const keys = friend(this.session.world.cars[r]!, from), last = sheet.lines.findLast((l) => l.kind === LINE.keys)?.value ?? 0;
    if (keys !== null) this.write(r, cov, keys === last ? [] : [{ tick: from, kind: LINE.keys, value: keys }]);
  }
  /** 친구의 조작이 방에 닿는다. */
  write(r: number, cov: number, lines: Line[] = []): void {
    this.post(this.sheets.take(r, { from: this.sheets.sheets[r]!.cov, cov, assists: 0, mark: null, lines }, this.now));
  }
  /** 화면 한 장. */
  frame(input: DriverInput = emptyInput(), on?: RoomEvents, late = 0): ReturnType<RoomSession['update']> {
    for (const [r, friend] of this.friends) this.press(r, friend);
    const due = this.inbox.filter((m) => m.at <= this.now);
    this.inbox = this.inbox.filter((m) => m.at > this.now);
    if (due.length > 0) this.heardAt = this.now;
    for (const { sheets } of due) this.hear?.(sheets);
    return this.session.update(input, on, late);
  }
  /** 지금 틱에서 to 틱까지 frame틱마다 그린다. */
  drive(to: number, frame: number | (() => number) = 2, input: DriverInput = emptyInput(), on?: RoomEvents): void {
    let tick = Math.max(0, this.session.ticks);
    while (tick < to) {
      tick = Math.min(to, tick + (typeof frame === 'number' ? frame : frame()));
      this.now = at(tick);
      this.frame(input, on);
    }
  }
  /** 방이 바뀐다. */
  room(change: Partial<RoomView>, runner?: [index: number, change: Partial<RunnerView>]): void {
    const race = { ...this.state.room!.race!, ...change.race };
    if (runner) race.runners = race.runners.map((r, i) => (i === runner[0] ? { ...r, ...runner[1] } : r));
    this.state = { ...this.state, room: { ...this.state.room!, ...change, race } };
  }
  seat(r: number, change: { away?: 'loading' | null; lost?: boolean }): void {
    this.room({ seats: this.state.room!.seats.map((s, i) => (i === r ? { ...s, ...change } : s)) });
  }
  /** 방이 그 사람을 그만둔 것으로 쳤다. */
  quit(r: number): void {
    this.friends.delete(r);
    this.post(this.sheets.quit(r, this.now));
    this.room({}, [r, { out: true }]);
  }
  cut(): void {
    this.state = { ...this.state, link: { at: 'again', tries: 1, nextAt: null } };
    this.open = false;
    this.inbox = [];
  }
  /** 다시 이었다: 방이 장부를 통째로 준다. */
  back(): void {
    this.state = { ...this.state, link: { at: 'on' } };
    this.open = true;
    this.post({ seq: this.sheets.seq, at: this.sheets.at, gathering: false, sheets: this.sheets.sheets });
  }
  /** 늦게 온 소식이 판을 고친 것처럼: ago틱 전부터의 모습을 바꾸고 거기서부터 다시 돌게 한다. */
  amend(change: (world: RoomWorld) => void, ago = 10): void {
    const inner = this.rewind as unknown as { saves: RoomWorld[]; spoil(tick: number): void };
    inner.saves.forEach(change);
    inner.spoil(this.session.ticks - ago);
  }
  get rewind(): RoomRewind {
    return (this.session as unknown as { rewind: RoomRewind }).rewind;
  }
  get world(): RoomWorld {
    return this.session.world;
  }
  /** 판의 내 차. */
  get mine(): Vehicle {
    return this.world.cars[this.you]!;
  }
  get distance(): number {
    return this.world.progress[this.you]!.distance;
  }
  reports(t: RoomSay['t']): { tick: number; msg: RoomSay }[] {
    return this.sent.filter(({ msg }) => msg.t === t);
  }
}
/** 자동 주행(Game이 넘기는 것과 같은 운전자). */
function keyDriver(corner: number, wait: number): ReturnType<typeof keyDrive> {
  const drive = keyDrive(track, 1, { corner });
  return (me, tick, out) => void (tick < wait ? Object.assign(out, emptyInput()) : drive(me, tick, out));
}

const bits = (v: Vehicle): number[] => [v.x, v.y, v.z, v.yaw, v.vx, v.vz, v.yawRate, v.rpm, v.nitro, v.speed];
const all = (pc: Pc): number[][] => pc.world.cars.map(bits);
const gas: DriverInput = { ...emptyInput(), throttle: 1 };
const events = () => ({ tick: vi.fn(), gate: vi.fn(), pair: vi.fn(), drift: vi.fn() });
/** 진행 방향으로 d(m) 옮긴다. */
const push = (v: Vehicle, d: number): void => void Object.assign(v, { x: v.x + Math.sin(v.yaw) * d, z: v.z + Math.cos(v.yaw) * d });
/** car를 other의 축으로 뒤 behind(m) · 옆 side(m)에 같은 방향으로 둔다. */
function beside(world: RoomWorld, car: number, other: number, behind: number, side: number, speed: number): void {
  const a = world.cars[car]!, b = world.cars[other]!, fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
  Object.assign(a, { x: b.x - fx * behind + fz * side, z: b.z - fz * behind - fx * side, yaw: b.yaw });
  a.setSpeed(speed);
}

beforeEach(() => void vi.spyOn(performance, 'now').mockReturnValue(0)); // 되감기는 언제나 한 프레임에 끝난다
afterEach(() => void vi.restoreAllMocks());

describe('RoomSession — 출발', () => {
  it('신호등은 방 시계가 켜고, 정확히 GO에 꺼진다. 그 순간부터 틱을 세고 경기 시각은 0에서 시작한다', () => {
    const pc = new Pc(), { session } = pc;
    const lights = new Set<number>();
    for (pc.now = GO - 7000; pc.now < GO; pc.now += 10) {
      pc.frame(gas);
      lights.add(session.race.lightsOn);
      expect(session.race.phase).toBe('countdown');
    }
    expect([...lights]).toEqual([0, 1, 2, 3, 4, 5]);
    pc.now = GO - 0.001;
    pc.frame(gas);
    expect([session.race.lightsOn, session.ticks, pc.car.speed]).toEqual([5, 0, 0]);
    pc.now = at(1);
    pc.frame(gas);
    expect(session.race).toMatchObject({ phase: 'racing', lightsOn: 0, timeMs: TICK });
    expect(session.race.entrants[0]!.progress.lapTimeMs).toBe(TICK);
    expect(session.ticks).toBe(1);
  });

  it('다섯 개가 켜져 있는 시간은 판마다 다르되 모두의 화면에서 같다', () => {
    const allOnAt = (you: number, seed: number): number => {
      const pc = new Pc({ you, seed });
      for (pc.now = GO - 7000; pc.now < GO; pc.now += 5) {
        pc.frame(gas);
        if (pc.session.race.lightsOn === 5) return GO - pc.now;
      }
      return 0;
    };
    const holds = [1, 2, 3, 4].map((seed) => allOnAt(0, seed));
    expect(holds).toEqual([1, 2, 3, 4].map((seed) => allOnAt(1, seed)));
    expect(new Set(holds).size).toBeGreaterThan(2);
    for (const ms of holds) expect(ms).toBeGreaterThanOrEqual(295);
    for (const ms of holds) expect(ms).toBeLessThanOrEqual(1005);
  });

  it('모두가 같은 출발 자리와 같은 AI를 본다. 내 자리는 내 차가, 남의 자리는 그 사람의 차가 서 있다', () => {
    const [a, b] = [new Pc({ you: 0, ai: [0, 2, 5] }), new Pc({ you: 1, ai: [0, 2, 5] })];
    expect(all(a)).toEqual(all(b));
    expect(a.ai.list.map((r) => [r.spec.id, r.driver, r.paint])).toEqual(b.ai.list.map((r) => [r.spec.id, r.driver, r.paint]));
    expect(a.ai.list.every((r) => r.spec.carClass === 'S')).toBe(true);
    const seen = a.session.runners[1]!.look.poseAt(0, createGhostPose());
    expect([seen.x, seen.z]).toEqual([b.car.x, b.car.z]);
    expect([a.car.x, a.car.z]).toEqual([a.mine.x, a.mine.z]);
    expect(a.session.runners[1]!.log.distanceAt(0)).toBeCloseTo(-26, 0);
    expect(a.car.nitro).toBe(1);
  });

  it('AI의 달리기는 방의 시드를 따른다', () => {
    const run = (seed: number): number[][] => {
      const pc = new Pc({ ai: [0, 2], seed });
      pc.drive(1200);
      return pc.ai.list.map((r) => bits(r.vehicle));
    };
    expect(run(5)).not.toEqual(run(6));
  });

  it('이 판을 달리지 않는 사람에게는 만들지 않는다', () => {
    expect(() => new Pc({ you: 2, humans: 2 })).toThrow();
  });

  it('주행 보조 단계가 첫 묶음에 실린다: 물리의 일부라 모두가 알아야 한다', () => {
    const pc = new Pc({ assists: 1 });
    pc.drive(60, 2, gas);
    expect(pc.batches[0]!.batch).toMatchObject({ from: 0, assists: 1, lines: [{ tick: 0, kind: LINE.keys, value: KEY.gas }] });
    expect(pc.sheets.sheets[0]!.assists).toBe(1);
  });
});

describe('RoomSession — 틱', () => {
  it('화면을 어떻게 나눠 그리든 같은 틱의 모든 차는 비트까지 같다', () => {
    const run = (frame: number | (() => number)): number[][] => {
      const pc = new Pc({ ai: [0, 1, 2, 3], auto: 0.8, friends: [go] });
      pc.drive(1800, frame);
      return all(pc);
    };
    let k = 0;
    const smooth = run(2);
    expect(run(1)).toEqual(smooth);
    expect(run(() => [1, 5, 12, 2, 17][k++ % 5]!)).toEqual(smooth);
    expect(smooth[0]![9]).toBeGreaterThan(20);
  }, 30_000);

  it('부딪히는 방: 옆에서 밀면 친구 차의 길이 바뀐다. 통과하는 방: 바뀌지 않는다', () => {
    const run = (bump: boolean, hit: boolean): { friend: number[]; pairs: number } => {
      const pc = new Pc({ bump, friends: [go] }), on = events();
      pc.drive(360, 2, gas);
      beside(pc.world, 0, 1, hit ? 0 : -60, 2.1, pc.world.cars[1]!.speed);
      if (hit) Object.assign(pc.mine, { vx: pc.mine.vx - Math.cos(pc.mine.yaw) * 4, vz: pc.mine.vz + Math.sin(pc.mine.yaw) * 4 });
      pc.drive(480, 2, gas, on);
      return { friend: bits(pc.world.cars[1]!), pairs: on.pair.mock.calls.length };
    };
    const alone = run(true, false), hit = run(true, true), through = run(false, true);
    expect(hit.friend).not.toEqual(alone.friend);
    expect(hit.pairs).toBeGreaterThan(0);
    expect(through).toEqual({ friend: run(false, false).friend, pairs: 0 });
  });

  it('늦게 들어오면 그 순간의 틱부터 달린다: 밀린 동안은 조작이 없던 것으로 하고, 크게 따라잡는 동안의 소리와 흔들림은 없다', () => {
    const late = new Pc({ you: 1, ai: [0, 1, 2], friends: [go] }), on = events();
    late.now = at(1200);
    expect(late.frame(gas, on)).toMatchObject({ steps: 1200, idle: true });
    expect(late.car.speed).toBe(0);
    expect(late.ai.list[0]!.vehicle.speed).toBeGreaterThan(20);
    for (const fn of Object.values(on)) expect(fn).not.toHaveBeenCalled();
    late.drive(1322, 2, gas, on);
    expect(late.car.speed).toBeGreaterThan(5);
    expect(on.tick).toHaveBeenCalledTimes(122);
  });

  it('30초 넘게 지난 판에 들어오면 달리지 않고 멈춘 것이다', () => {
    const pc = new Pc();
    expect(pc.session.status).toBe('driving');
    pc.now = GO + 40_000;
    expect(pc.frame(gas).lost).toBe(true);
    expect([pc.session.status, pc.reports('stop')]).toEqual(['stopped', [expect.anything()]]);
  });

  it('0.25초까지 밀린 프레임은 누르던 조작 그대로 돈다', () => {
    const [slow, fast] = [new Pc(), new Pc()];
    slow.drive(600, 30, gas);
    fast.drive(600, 1, gas);
    expect(bits(slow.mine)).toEqual(bits(fast.mine));
    expect(slow.car.speed).toBeGreaterThan(20);
  });

  it('30초 넘게 밀리면 한 번 알리고 그만둔다. 그 뒤로는 프레임마다 240틱까지만 따라잡고, 친구들의 순위는 계속 나온다', () => {
    const pc = new Pc({ friends: [racer(0.9)] }), { session } = pc;
    pc.drive(600, 2, gas);
    pc.now = at(600 + 3601);
    const first = { ...pc.frame(gas) };
    expect(first).toMatchObject({ lost: true, idle: true, steps: 240 });
    expect([session.status, session.ticks]).toEqual(['stopped', 840]);
    let frames = 0;
    while (session.ticks < Math.floor((pc.now - GO) / TICK) && frames++ < 100) {
      pc.now += 16;
      expect(pc.frame(gas)).toMatchObject({ lost: false });
    }
    expect(frames).toBeLessThan(20);
    expect(pc.reports('stop')).toHaveLength(1);
    pc.drive(session.ticks + 60);
    expect(pc.car.speed).toBeLessThan(1);
    expect(session.order.order).toEqual([1, 0]);
  });

  it('앞 틱의 자리를 남긴다(그림은 그 사이를 잇는다). 친구와 AI도 같다', () => {
    const pc = new Pc({ ai: [1, 2], friends: [go] }), one = new Pc({ ai: [1, 2], friends: [go] });
    one.drive(599, 1, gas);
    const spot = ({ x, y, z, yaw }: Vehicle) => ({ x, y, z, yaw }), before = one.world.cars.map(spot);
    pc.drive(596, 1, gas);
    pc.now = GO + 600.5 * TICK;
    const frame = pc.frame(gas);
    expect(frame.steps).toBe(4);
    expect(frame.alpha).toBeCloseTo(0.5, 3);
    expect(pc.session.prev).toEqual(before[0]);
    expect(pc.ai.list.map((r) => r.prev)).toEqual(before.slice(2));
    const friend = pc.session.runners[1]!.look.poseAt(0, createGhostPose());
    expect([friend.x, friend.z]).toEqual([before[1]!.x, before[1]!.z]);
  });

  it('화면 한 장의 일을 늦게 시작해도 그 화면의 시각에 있을 자리를 낸다. 신호등도 그 시각에 꺼진다', () => {
    const steady = new Pc(), jerky = new Pc();
    for (let k = -30; k < 300; k++) {
      const late = [0, 9, 3, 14][k & 3]!;
      steady.now = at(k * 2 + 0.5);
      jerky.now = steady.now + late;
      const a = { ...steady.frame(gas) }, b = { ...jerky.frame(gas, undefined, late) };
      expect(b.steps).toBe(a.steps);
      expect(b.alpha).toBeCloseTo(a.alpha, 5);
      expect(jerky.session.race.lightsOn).toBe(steady.session.race.lightsOn);
    }
    expect(bits(jerky.car)).toEqual(bits(steady.car));
  });

  it('트랙 복귀는 다음 틱에 하고 장부에 적는다. 그 프레임의 카메라는 새 자리에 바로 붙는다. 출발 전에 누른 것은 듣지 않는다', () => {
    const pc = new Pc();
    const grid = pc.car.q.lateral;
    pc.session.requestRecover();
    pc.drive(2);
    expect(pc.car.q.lateral).toBeCloseTo(grid, 6);
    pc.drive(601, 2, gas);
    pc.session.requestRecover();
    pc.now = at(603);
    expect(pc.frame(gas).recovered).toBe(true);
    expect(pc.car.speed).toBeLessThan(1);
    const { x, z } = pc.car;
    expect(pc.session.prev).toMatchObject({ x, z });
    pc.now = at(605);
    expect(pc.frame(gas).recovered).toBe(false);
    pc.drive(700, 2, gas);
    expect(pc.sheets.sheets[0]!.lines.filter((l) => l.kind === LINE.recover)).toEqual([{ tick: 601, kind: LINE.recover, value: 0 }]);
    expect(pc.session.passing(1)).toBe(true); // 3초 동안 지나간다
  });

  it('부스트 보너스는 1/255 단위로 적고, 남은 끝수는 다음에 더한다', () => {
    const pc = new Pc(), amounts: number[] = [];
    pc.drive(240, 2, gas);
    pc.amend((w) => void (w.cars[0]!.nitro = 0));
    for (const amount of [10.6, 10.6, 0.3]) {
      pc.session.boost(amount / 255);
      pc.drive(pc.session.ticks + 2, 2, gas);
    }
    pc.drive(pc.session.ticks + 60, 2, gas);
    for (const l of pc.sheets.sheets[0]!.lines) if (l.kind === LINE.boost) amounts.push(l.value);
    expect(amounts).toEqual([10, 11]);
    expect(pc.car.nitro).toBeCloseTo(21 / 255, 6);
  });

  it('드리프트 점수가 확정되면 그 프레임에 알리고, 부스트는 다음 틱에 찬다', () => {
    const pc = new Pc(), on = events();
    pc.drive(240, 2, gas);
    const event = { kind: 'bank' } as never;
    vi.spyOn(pc.session.drift, 'update').mockImplementationOnce(() => 0).mockImplementationOnce(() => {
      pc.session.drift.lastEvent = event;
      return 900;
    });
    pc.now = at(242);
    expect(pc.frame(gas, on).banked).toBe(900);
    expect(on.drift.mock.calls).toEqual([[event]]);
    pc.drive(300, 2, gas);
    expect(pc.sheets.sheets[0]!.lines.find((l) => l.kind === LINE.boost)).toEqual({ tick: 242, kind: LINE.boost, value: Math.floor(driftNitro(900) * 255) });
  });

  it('AI와 부딪히면 알린다. 스쳐 앞지른 것은 크게 따라잡는 동안의 것만 버린다', () => {
    const pc = new Pc({ ai: [0] }), on = events();
    pc.drive(240);
    beside(pc.world, 0, 2, 8, 0, pc.world.cars[2]!.speed + 15);
    pc.drive(300, 2, gas, on);
    expect(on.pair).toHaveBeenCalled();
    // 부딪힌 틱의 내 차를 함께 준다: 불꽃은 그때 내 차의 어디였는지로 자리를 잡는다
    for (const [, c, me] of on.pair.mock.calls) expect(Math.hypot(c.x - me.x, c.z - me.z)).toBeLessThan(3);
    const event = { index: 0, gap: 1, relSpeed: 5, speed: 40, side: 'left' } as const;
    pc.session.near.nearMisses.push(event);
    pc.drive(314);
    expect(pc.session.near.nearMisses).toContain(event);
    pc.drive(414, 100);
    expect(pc.session.near.nearMisses).toEqual([]);
  });
});

describe('RoomSession — 고쳐지는 판', () => {
  /** 화면의 내 차와 판의 내 차 사이(m). */
  const off = (pc: Pc): number => Math.hypot(pc.car.x - pc.mine.x, pc.car.z - pc.mine.z);

  it('늦게 온 조작이 내 차를 밀면 화면의 차는 튀지 않고 0.2초 안에 판의 자리로 간다', () => {
    const pc = new Pc();
    pc.drive(600, 2, gas);
    const { x, z, speed } = pc.car;
    pc.amend((w) => void (w.cars[0]!.x += 1.5));
    pc.drive(602, 2, gas);
    expect(Math.hypot(pc.car.x - x, pc.car.z - z)).toBeCloseTo((speed * 2) / 120, 1);
    expect(off(pc)).toBeGreaterThan(1.3);
    pc.drive(626, 2, gas);
    expect(off(pc)).toBeLessThan(1e-9);
  });

  it('12m 넘게 달라지면 바로 옮기고, 카메라도 그 자리에 붙인다', () => {
    const pc = new Pc();
    pc.drive(600, 2, gas);
    pc.amend((w) => push(w.cars[0]!, 14));
    pc.now = at(602);
    expect(pc.frame(gas).recovered).toBe(true);
    expect(off(pc)).toBe(0);
    pc.now = at(604);
    expect(pc.frame(gas).recovered).toBe(false);
  });

  it('섹터와 랩은 그 선을 되감아 두 번 지나도, 다시 도는 동안에 지나도 한 번씩만 알린다', () => {
    const gates = (shaky: boolean): { gates: string[]; end: number } => {
      const pc = new Pc({ laps: 2, auto: 0.9 }), got: string[] = [];
      const on: RoomEvents = { tick() {}, pair() {}, drift() {}, gate: (p) => void got.push(p.lapDone ? `랩${p.lapsDone}` : `섹터${p.sectorDone}`) };
      let k = 0;
      while (pc.world.ms[0] === null) {
        if (shaky) pc.amend((w) => void (w.cars[0]!.nitro = Math.min(1, w.cars[0]!.nitro + 1e-9 * (k++ % 3))), 20); // 화면마다 20틱을 다시 돈다
        pc.drive(pc.session.ticks + 6, 6, undefined, on);
      }
      return { gates: got, end: pc.session.ticks };
    };
    expect(gates(false).gates).toEqual(['섹터0', '섹터1', '랩1', '섹터0', '섹터1', '랩2']);
    expect(gates(true).gates).toEqual(['섹터0', '섹터1', '랩1', '섹터0', '섹터1', '랩2']);
  }, 60_000);

  it('되감는 데 프레임당 2ms 남짓만 쓴다: 다 못 돌면 다음 프레임에 잇고, 그동안은 고치기 전의 판을 보인다', () => {
    const pc = new Pc();
    pc.drive(600, 2, gas);
    const { x } = pc.mine;
    let ms = 0;
    vi.mocked(performance.now).mockImplementation(() => (ms += 0.5));
    pc.amend((w) => void (w.cars[0]!.x += 1.5), 60);
    pc.drive(602, 2, gas);
    expect(Math.abs(pc.mine.x - x)).toBeLessThan(1); // 아직 앞의 판이다
    let frames = 1;
    for (; frames < 40 && off(pc) < 0.5; frames++) pc.drive(pc.session.ticks + 2, 2, gas);
    expect(frames).toBeGreaterThan(2);
    expect(frames).toBeLessThan(10);
  });

  it('느린 PC가 0.1초 넘게 못 따라잡으면 몫을 늘린다: 되감는 사이 새 소식이 자꾸 앞으로 끌어내려도 밀린 채 달리지 않는다', () => {
    const pc = new Pc();
    pc.drive(600, 4, gas);
    let ms = 0, behind = 0, most = 0;
    vi.mocked(performance.now).mockImplementation(() => (ms += 0.5)); // 2ms에 열여섯 틱
    for (let k = 0; k < 90; k++) {
      pc.amend(() => {}, 40);
      pc.drive(pc.session.ticks + 4, 4, gas);
      behind = pc.rewind.behind ? behind + 1 : 0;
      most = Math.max(most, behind);
    }
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThan(6);
  });

  it('처음 오는 장부가 나보다 모르면(방이 다시 시작했다) 내 장부를 보낸다', () => {
    const pc = new Pc({ friends: [go] });
    pc.drive(600, 2, gas);
    pc.post({ seq: 0, at: 0, gathering: true, sheets: pc.sheets.sheets.map(() => ({ cov: 0, assists: 0, lines: [], spans: [] })) });
    const world = pc.world;
    pc.drive(602, 2, gas);
    expect(pc.books).toHaveLength(1);
    expect(pc.books[0]!.sheets[1]!.lines).toEqual([{ tick: 0, kind: LINE.keys, value: KEY.gas }]);
    expect(pc.books[0]!.seq).toBeGreaterThan(20);
    expect(pc.world).toBe(world);
    pc.post({ ...structuredClone(pc.books[0]!), gathering: false });
    pc.drive(604, 2, gas);
    expect(pc.books).toHaveLength(1);
  });

  it('장면을 짓는 동안 모인 소식은 소식이 묵는 시간으로 치지 않는다: 친구가 늦는 것을 늦게 알아채지 않게', () => {
    const news = (cov: number): News => ({ runner: 1, at: cov, from: cov - 12, cov, assists: 0, mark: null, late: false, lines: [] });
    const mail = Array.from({ length: 30 }, (_, k) => news((k + 1) * 12));
    const pc = new Pc({ friends: [silent], born: 360 }, mail);
    expect((pc.session as unknown as { down: number }).down).toBe(0);
  });

  it('소식이 끊긴 친구는 0.35초쯤부터 지나가고, 1초면 사라진다. 돌아오면 다시 보인다', () => {
    const pc = new Pc({ friends: [go] }), { look } = pc.session.runners[1]!;
    pc.drive(600, 2, gas);
    expect([look.passing(), look.fade()]).toEqual([false, 1]);
    pc.friends.set(1, silent);
    pc.drive(660, 2, gas);
    expect([look.passing(), look.fade()]).toEqual([true, 1]);
    pc.drive(730, 2, gas);
    expect(look.fade()).toBe(0);
    pc.friends.set(1, go);
    pc.drive(734, 2, gas);
    expect(look.fade()).toBe(1);
    pc.drive(900, 2, gas);
    expect(look.passing()).toBe(false);
  });
});

describe('RoomSession — 랩과 결승', () => {
  it('마지막 전 랩은 lap으로, 마지막은 finish로 한 번씩 알린다. 기록은 틱 안에서 보간한 값이고, 결승 뒤에는 천천히 선다', () => {
    const pc = new Pc({ laps: 2, auto: 0.9 }), { session } = pc;
    while (session.status === 'driving') pc.drive(session.ticks + 3, 3);
    const end = session.ticks;
    pc.drive(end + 1200, 3);
    expect(pc.sent.map(({ msg }) => msg.t)).toEqual(['lap', 'finish']);
    const [lap, finish] = pc.sent.map(({ msg }) => msg) as [Extract<RoomSay, { t: 'lap' }>, Extract<RoomSay, { t: 'finish' }>];
    expect(lap.laps).toBe(1);
    expect(lap.distance).toBeCloseTo(track.length, -1.5);
    expect(finish.ms).toBeGreaterThan((end - 3) * TICK);
    expect(finish.ms).toBeLessThanOrEqual(end * TICK);
    expect(finish.ms % TICK).not.toBeCloseTo(0, 3);
    expect(finish.bestLapMs).toBeGreaterThan(finish.ms * 0.4);
    expect(finish.bestLapMs).toBeLessThan(finish.ms / 2);
    expect([session.ms, session.race.entrants[0]!.finishedAtMs]).toEqual([finish.ms, finish.ms]);
    expect(pc.sheets.sheets[0]!.cov).toBe(Infinity); // 결승한 장은 끝났다
    expect(Math.abs(pc.car.speed)).toBeLessThan(0.5);
    expect(pc.car.q.lateral).toBeGreaterThan(2);

    pc.session.requestRecover(); // 결승한 뒤에는 듣지 않는다
    pc.now = at(session.ticks + 2);
    expect(pc.frame(gas)).toMatchObject({ steps: 2, recovered: false });
    pc.session.stop(); // 그만두기도 아무것도 알리지 않는다
    expect(pc.sent).toHaveLength(2);

    pc.room({}, [0, { ms: 123_456 }]); // 방이 다른 기록을 주면 그것을 쓰고, 마감을 넘겼다고 하면 기록이 없다
    pc.drive(session.ticks + 2);
    expect(session.ms).toBe(123_456);
    pc.room({}, [0, { ms: null, out: true }]);
    pc.drive(session.ticks + 2);
    expect([session.ms, session.status, session.runners[0]!.away]).toEqual([null, 'stopped', true]);
    expect(session.endedMs).toBe(finish.ms); // 들어온 때는 그대로다: 카드가 다시 뜨지 않는다
  });

  /** 마지막 left(m)를 남긴 1랩 판. */
  const near = (more: Setup = {}, left = 100): Pc => {
    const pc = new Pc({ auto: 0.9, ...more });
    while (pc.distance < track.length - left) pc.drive(pc.session.ticks + 2);
    return pc;
  };
  const crossed = (pc: Pc): void => {
    while (pc.session.status === 'driving') pc.drive(pc.session.ticks + 1, 1);
  };

  it('들어온 프레임에 결승이 되고, 방에는 확정된 뒤에 한 번 알린다', () => {
    const pc = near({ lag: 100 }), { session } = pc;
    crossed(pc);
    expect([session.status, session.race.phase, session.ms !== null, pc.sent]).toEqual(['finished', 'finished', true, []]);
    const { ticks, ms } = session;
    pc.drive(ticks + 60, 1);
    expect(pc.sent.map(({ msg }) => msg)).toEqual([{ t: 'finish', ms, bestLapMs: ms }]);
    expect(pc.sent[0]!.tick - ticks).toBeGreaterThanOrEqual(12);
    expect(pc.sent[0]!.tick - ticks).toBeLessThan(50);
  });

  it('그사이 고쳐지면 알리는 기록은 고친 값이다', () => {
    const pc = near({ lag: 100 }), { session } = pc;
    crossed(pc);
    const first = session.ms!;
    pc.amend((w) => push(w.cars[0]!, -0.4), 8);
    pc.drive(session.ticks + 80, 1);
    const [msg] = pc.reports('finish').map((r) => r.msg) as [Extract<RoomSay, { t: 'finish' }>];
    expect(msg.ms).toBeGreaterThan(first + 3);
    expect(msg.ms).toBeLessThan(first + 60);
    expect([session.ms, pc.sent.length]).toEqual([msg.ms, 1]);
  });

  it('아직 못 들어온 것으로 고쳐지면 다시 달리는 중이고, 정말 들어온 때를 알린다', () => {
    const pc = near({ lag: 100 }), { session } = pc;
    crossed(pc);
    const { ticks } = session;
    pc.amend((w) => push(w.cars[0]!, -8), 8);
    pc.drive(ticks + 2, 1);
    expect([session.status, session.race.phase]).toEqual(['driving', 'racing']);
    pc.drive(ticks + 120, 1);
    expect(pc.sent.map(({ msg }) => msg.t)).toEqual(['finish']);
    expect(session.ms).toBeGreaterThan(ticks * TICK);
  });

  it('끝내 확정하지 못하는 느린 PC도 2.5초 뒤에는 아는 기록을 알린다: 방은 마감 뒤 5초만 기다린다', () => {
    const pc = near(), { session } = pc;
    crossed(pc);
    const { ticks, ms } = session;
    vi.spyOn(pc.rewind, 'known').mockReturnValue(-1);
    pc.drive(ticks + 290);
    expect(pc.sent).toEqual([]);
    pc.drive(ticks + 310);
    expect(pc.sent.map(({ msg }) => msg)).toEqual([{ t: 'finish', ms, bestLapMs: ms }]);
  });

  it('알리기 전에 방을 나가면 짐작한 기록을 바로 알린다', () => {
    const pc = near({ lag: 100 });
    crossed(pc);
    expect(pc.sent).toEqual([]);
    pc.session.stop();
    expect(pc.sent.map(({ msg }) => msg)).toEqual([{ t: 'finish', ms: pc.session.ms, bestLapMs: pc.session.ms }]);
    pc.session.stop();
    expect(pc.sent).toHaveLength(1);
  });

  it('그만두면 남은 조작을 보낸 뒤 달린 거리를 한 번 알리고 천천히 선다. 그 뒤로는 결승도 알리지 않는다', () => {
    const pc = near({}, 60), { session } = pc;
    session.stop();
    session.stop();
    const { ticks } = session, { distance } = pc;
    expect(pc.sent).toEqual([{ tick: ticks, msg: { t: 'stop', distance } }]);
    expect(pc.wire.slice(-2)).toEqual([ticks, 'stop']);
    pc.drive(ticks + 1200);
    expect(pc.sent).toHaveLength(1);
    expect(pc.sheets.sheets[0]!.lines.at(-1)).toEqual({ tick: ticks, kind: LINE.end, value: 0 });
    expect([session.race.phase === 'countdown', session.status]).toEqual([false, 'stopped']);
    expect(pc.distance).toBeLessThan(track.length + 60);
    expect(Math.abs(pc.car.speed)).toBeLessThan(0.5);
    expect(session.runners[0]!.away).toBe(true);
  });

  describe('마감', () => {
    const until = (pc: Pc, deadlineMs: number): void => pc.room({ race: { deadlineMs } as RaceView });

    it('마감이 된 바로 그 틱에 멈추고, 확정되면 한 번 알린다', () => {
      const pc = near(), end = pc.session.ticks + 40;
      until(pc, end * TICK - 1);
      pc.drive(end - 1, 1);
      expect(pc.session.status).toBe('driving');
      pc.drive(end, 1);
      expect(pc.session.status).toBe('stopped');
      expect(pc.session.endedMs).toBeCloseTo(end * TICK, 6);
      pc.drive(end + 600);
      expect(pc.sent.map(({ msg }) => msg)).toEqual([{ t: 'stop', distance: expect.any(Number) }]);
      expect(pc.sent[0]!.tick - end).toBeLessThan(30);
      expect(pc.sheets.sheets[0]!.lines.at(-1)).toEqual({ tick: end, kind: LINE.end, value: 0 });
    });

    it('랩을 마친 지 오래여도 멈춤은 확정될 때까지 기다린다', () => {
      const pc = new Pc({ auto: 0.9, laps: 2, lag: 100 }), { session } = pc;
      while (pc.reports('lap').length === 0) pc.drive(session.ticks + 4, 4);
      pc.drive(session.ticks + 400, 4);
      until(pc, (session.ticks + 10) * TICK);
      while (session.status === 'driving') pc.drive(session.ticks + 1, 1);
      const { ticks } = session;
      pc.drive(ticks + 60, 1);
      expect(pc.reports('stop')).toHaveLength(1);
      expect(pc.reports('stop')[0]!.tick - ticks).toBeGreaterThanOrEqual(12);
    });

    it('남은 친구의 소식이 끊겨 확정될 길이 없으면 0.5초만 기다렸다 알린다: 방의 시각은 누가 소식을 보내야 나아가는데 나도 끝을 보냈다', () => {
      const pc = near({ friends: [silent] }), end = pc.session.ticks + 40;
      until(pc, end * TICK - 1);
      pc.drive(end + 59, 1);
      expect([pc.session.status, pc.sent]).toEqual(['stopped', []]);
      pc.drive(end + 62, 1);
      expect(pc.sent.map(({ msg }) => msg)).toEqual([{ t: 'stop', distance: expect.any(Number) }]);
    });

    it('아무도 들어오지 못한 채 판의 상한이 되면, 방이 닫기 조금 앞에서 멈추고 달린 거리를 알린다: 방은 마지막 랩 뒤에 앞지른 것을 모른다', () => {
      const pc = new Pc(), end = Math.ceil((raceCapMs(1) - 1000) / TICK);
      pc.drive(end - 1, 30);
      expect([pc.session.status, pc.sent]).toEqual(['driving', []]);
      pc.drive(end, 1);
      expect(pc.session.status).toBe('stopped');
      pc.drive(end + 60);
      expect(pc.sent.map(({ msg }) => msg)).toEqual([{ t: 'stop', distance: expect.closeTo(pc.distance, 2) }]);
      expect((pc.sent[0]!.tick * TICK) / raceCapMs(1)).toBeLessThan(1);
    });

    it('한 프레임에 여러 틱을 따라잡아도 마감을 넘겨 달리지 않는다: 창을 떠나 있던 동안 넘긴 결승은 없다', () => {
      const pc = near(), end = pc.session.ticks + 40;
      until(pc, end * TICK - 1);
      pc.drive(pc.session.ticks + 1200, 1200, gas);
      expect([pc.session.status, pc.session.endedMs]).toEqual(['stopped', expect.closeTo(end * TICK, 6)]);
      pc.drive(pc.session.ticks + 60);
      expect(pc.sent.map(({ msg }) => msg.t)).toEqual(['stop']);
    });

    it('마감과 결승이 한 틱에 들었으면 ms로 가른다: 몇 ms라도 늦었으면 결승이 아니다(방이 받지 않을 기록을 잠깐이라도 보이지 않는다)', () => {
      const probe = near();
      crossed(probe);
      const ms = probe.session.ms!, end = probe.session.ticks;
      for (const [late, status] of [[-0.001, 'finished'], [0, 'finished'], [0.001, 'stopped']] as const) {
        const pc = near();
        until(pc, ms - late);
        pc.drive(end, 1);
        expect([pc.session.status, pc.session.ms]).toEqual([status, status === 'finished' ? ms : null]);
        const { endedMs } = pc.session;
        expect(endedMs).toBeCloseTo(end * TICK, -2);
        pc.drive(end + 60);
        expect(pc.sent.map(({ msg }) => msg.t)).toEqual([status === 'finished' ? 'finish' : 'stop']);
        expect([pc.session.endedMs, pc.session.runners[0]!.away]).toEqual([endedMs, status === 'stopped']);
      }
    });

    it('마감 틱에 멈췄는데 고쳐 보니 그 앞에서 들어왔으면 멈춤이 아니라 결승을 알린다', () => {
      const probe = near();
      crossed(probe);
      const end = probe.session.ticks - 2, pc = near({ lag: 100 });
      until(pc, end * TICK - 0.01);
      pc.drive(end, 1);
      expect([pc.session.status, pc.sent]).toEqual(['stopped', []]);
      pc.amend((w) => push(w.cars[0]!, 3), 6);
      pc.drive(end + 80, 1);
      expect(pc.sent.map(({ msg }) => msg.t)).toEqual(['finish']);
      expect([pc.session.status, pc.session.ms! < end * TICK]).toEqual(['finished', true]);
    });

    it('달리는 중에 판이 닫혔거나 방이 나를 멈춘 사람으로 알면 멈춘다', () => {
      for (const phase of ['results', 'race'] as const) {
        const pc = new Pc({ auto: 0.8 });
        pc.drive(600);
        expect(pc.session.endedMs).toBeUndefined();
        pc.room({ phase }, [0, { out: true }]);
        pc.drive(601, 1);
        expect(pc.session.status).toBe('stopped');
        expect(pc.session.endedMs).toBeCloseTo(600 * TICK, 6);
        if (phase === 'results') expect(pc.sent).toEqual([]);
      }
    });

    it('닫힌 판에 30초 넘게 늦게 돌아오면 밀려난 것이 아니라 끝난 것이다: 결과를 본다', () => {
      const pc = new Pc({ auto: 0.8 });
      pc.drive(600);
      pc.room({ phase: 'results' }, [0, { out: true }]);
      pc.now = at(600 + 40 / SIM_STEP);
      expect(pc.frame().lost).toBe(false);
      expect(pc.session.status).toBe('stopped');
    });
  });
});

describe('RoomSession — 닫힌 판의 AI', () => {
  it('아직 달리던 AI의 기록은 끝까지 달렸을 때의 기록이다: 판이 그대로 이어진 것과 같다', () => {
    const run = (close: boolean): (number | null)[] => {
      const pc = new Pc({ ai: [0, 1], friends: [go] });
      pc.drive(3600, 2, gas);
      expect([pc.session.aiMs(0), pc.session.aiLeftM(0) > 500]).toEqual([null, true]);
      for (const r of [0, 1]) pc.quit(r);
      if (close) pc.room({ phase: 'results' });
      pc.drive(close ? 3630 : 14_000, 6);
      return [0, 1].map((i) => pc.session.aiMs(i));
    };
    const early = run(true);
    expect(early).toEqual(run(false));
    expect(early.every((ms) => ms !== null && ms > 40_000)).toBe(true);
  });

  it('기록은 프레임마다 조금씩 채워지고, 다 채워질 때까지는 없다. 프레임당 2ms 남짓만 쓴다', () => {
    const pc = new Pc({ ai: [0, 1] });
    pc.drive(3600, 6);
    pc.room({ phase: 'results' });
    let ms = 0, calls = 0;
    vi.mocked(performance.now).mockImplementation(() => (calls++, ms += 0.01));
    const seen: (number | null)[] = [];
    for (let k = 0; k < 200 && seen.at(-1) == null; k++) {
      calls = 0;
      pc.drive(pc.session.ticks + 2);
      expect(calls).toBeLessThan(230);
      seen.push(pc.session.aiMs(0));
    }
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.slice(0, -1).every((v) => v === null)).toBe(true);
    const first = pc.session.aiMs(0);
    pc.drive(pc.session.ticks + 240);
    expect(pc.session.aiMs(0)).toBe(first);
  });

  it('끊긴 사이에 닫힌 판은 다시 이은 방의 장부를 받은 뒤에 굳힌다. 장부가 끝내 안 오면 1초 뒤에 아는 데까지로', () => {
    const cut = (books: boolean): Pc => {
      const pc = new Pc({ friends: [go] });
      pc.drive(600, 2, gas);
      pc.cut();
      pc.drive(840, 2, gas);
      pc.room({ phase: 'results' });
      pc.back();
      if (!books) (pc as unknown as { inbox: unknown[] }).inbox = [];
      return pc;
    };
    const with_ = cut(true);
    (with_ as unknown as { inbox: { at: number }[] }).inbox[0]!.at = at(850);
    with_.friends.clear();
    with_.drive(848, 2);
    expect(with_.rewind.closed).toBe(false);
    with_.drive(852, 2);
    expect(with_.rewind.closed).toBe(true);
    expect(with_.rewind.book.sheets[1]!.lines.at(-1)).toEqual({ tick: 840, kind: LINE.end, value: 0 });

    const without = cut(false);
    without.friends.clear();
    without.drive(950, 2);
    expect(without.rewind.closed).toBe(false);
    without.drive(966, 2);
    expect(without.rewind.closed).toBe(true);
  });
});

describe('RoomSession — 친구들', () => {
  it('모두에게 확정된 거리로 순위를 내고, 방의 기록과 멈춤을 따른다. 끊긴 사람은 멈춘 것이 아니다', () => {
    const pc = new Pc({ humans: 3, friends: [racer(0.7), racer(0.95)] }), { session } = pc;
    pc.drive(1200);
    expect(session.order.order.at(-1)).toBe(0); // 나는 서 있다
    expect(session.order.rankOf(session.me)).toBe(3);
    expect(session.runners.map((r) => r.nick)).toEqual(['p0', 'p1', 'p2']);
    expect(session.runners.map((r) => r.color)).toEqual(session.runners.map((r) => friendPaint(r).mark));

    pc.seat(1, { lost: true });
    pc.seat(2, { away: 'loading' });
    pc.room({}, [1, { ms: 9900 }]);
    pc.drive(1210);
    expect(session.runners.map((r) => [r.ms, r.away])).toEqual([[null, false], [9900, false], [null, true]]);
    expect(session.runners.map((r) => r.gone)).toEqual([undefined, 'lost', undefined]);
    expect(session.order.order).toEqual([1, 2, 0]);
    pc.room({ seats: [] }, [2, { out: true }]);
    pc.drive(1212);
    expect([session.runners[2]!.away, session.runners[2]!.gone]).toEqual([true, 'left']);
  });

  /** 셋 가운데 꼴찌로 20초를 달린 PC(친구가 더 빨리 들어가면 911이 벽에 닿아 나보다 처진다). */
  function third() {
    const pc = new Pc({ you: 2, humans: 3, auto: 0.62, friends: [racer(0.8), racer(0.8)] }), { session } = pc;
    const passed: number[] = [];
    const run = (seconds: number): void => {
      for (const end = session.ticks + seconds * 120; session.ticks < end; ) {
        pc.drive(session.ticks + 4, 4);
        passed.push(...session.order.passed);
      }
    };
    run(20);
    const order = [...session.order.order];
    expect(order[2]).toBe(2);
    passed.length = 0; // 여기까지 오는 동안 앞섰다 뒤처진 것은 진짜로 앞지른 것이다
    return { pc, session, run, passed, order };
  }
  /** 둘이 하는 판에서 앞서던 친구의 소식이 끊긴 채 seconds초를 더 달린 PC. */
  function alone(answers: boolean, seconds: number) {
    const pc = new Pc({ you: 1, auto: 0.9, wait: 300, friends: [racer(0.9)] }), { session } = pc;
    const run = (s: number, news: boolean): void => {
      pc.friends.set(0, news ? racer(0.9) : silent);
      pc.lost = !news && !answers; // 말없이 죽은 소켓에는 내 조작도 닿지 않는다
      pc.drive(session.ticks + s * 120, 4);
    };
    run(10, true);
    pc.answers = answers;
    expect([session.order.rankOf(1), session.offline, pc.pings]).toEqual([2, false, 0]);
    run(seconds, false);
    return { pc, session, run };
  }

  it('부딪히는 방: 소식이 끊겨 옅어졌거나, 그만두고 서 있거나, 아직 불러오는 중인 친구를 지나간 것은 앞지른 것이 아니다. AI는 늘 겨루는 차다', () => {
    const pc = new Pc({ humans: 3, ai: [0], friends: [go, go] }), contends = (): boolean[] => pc.session.near.cars.map((_, i) => pc.session.contends(i));
    pc.drive(120);
    expect(pc.session.near.cars).toEqual([3, 1, 2]);
    expect(contends()).toEqual([true, true, true]);
    pc.friends.set(1, silent);
    pc.seat(2, { away: 'loading' });
    pc.drive(240);
    expect(contends()).toEqual([true, false, false]);
    pc.friends.set(1, go);
    pc.seat(2, { away: null });
    pc.drive(260);
    expect(contends()).toEqual([true, true, true]);
    pc.quit(1);
    pc.drive(270);
    expect(contends()).toEqual([true, false, true]);
  });

  it('둘이 하는 판에서 친구만 조용해졌으면(내 연결은 산 채) 앞지른 것이 순위에 나온다', () => {
    const { pc, session } = alone(true, 13); // 10초까지는 친구도 제 PC에서 계속 달린다고 본다(RoomOrder)
    expect(session.order.rankOf(1)).toBe(1);
    expect(session.offline).toBe(false);
    expect(pc.pings).toBeLessThanOrEqual(1); // 조용해질 때마다 한 번만 묻는다
  });

  it('물어도 답이 없으면 내 쪽이 끊긴 것이다: 순위를 세워 두고, 1초 뒤부터 끊겼다고 보인다', () => {
    const { pc, session, run } = alone(false, 2.5);
    expect([session.order.rankOf(1), session.offline]).toEqual([2, false]); // 답을 기다리는 동안 깜빡이지 않는다
    run(8, false);
    expect([session.order.rankOf(1), session.offline, pc.pings]).toEqual([2, true, 1]);
    pc.heardAt = pc.now; // 무엇이든 오면 풀린다
    run(0.2, false);
    expect(session.offline).toBe(false);
  });

  it('연결이 끊긴 것을 알면 바로 끊긴 것이다', () => {
    const { pc, run, session } = alone(true, 0);
    pc.cut();
    run(0.2, true);
    expect(session.offline).toBe(true);
    pc.back();
    run(0.2, true);
    expect(session.offline).toBe(false);
  });

  it('기다릴 친구가 없으면(완주 · 멈춤 · 끊김 · 나감) 조용해도 내 쪽을 의심하지 않는다', () => {
    const quiet: ((pc: Pc) => void)[] = [
      (pc) => pc.room({}, [0, { ms: 9000 }]), (pc) => pc.quit(0), (pc) => pc.seat(0, { away: 'loading' }), (pc) => pc.seat(0, { lost: true }),
    ];
    for (const change of quiet) {
      const { pc, session, run } = alone(false, 0);
      change(pc);
      run(5, false);
      expect([session.offline, pc.pings]).toEqual([false, 0]);
    }
  });

  it('내 인터넷이 끊기면 순위와 시간 차가 끊기기 직전에 멈춘다: 서 버린 친구들을 앞질러 1위가 되지 않는다', () => {
    for (const how of ['바로 안다', '말없이 죽었다'] as const) {
      const { pc, session, run, passed, order } = third();
      const gaps = [0, 1].map((i) => session.order.apartMs(i));
      if (how === '바로 안다') pc.cut();
      else {
        pc.lost = true;
        for (const r of [0, 1]) pc.friends.set(r, silent);
      }
      pc.answers = false;
      run(15);
      expect(session.order.order).toEqual(order);
      [0, 1].forEach((i) => expect(session.order.apartMs(i)! - gaps[i]!).toBeCloseTo(0, -3));
      expect(passed).toEqual([]);
    }
  });

  it('다시 이어지면 친구들의 소식이 다 닿은 뒤부터 견준다', () => {
    const { pc, session, run, passed, order } = third();
    pc.friends.set(order[0]!, still); // 끊긴 사이에 1등이 서 버렸다
    pc.cut();
    run(12);
    expect(session.order.order).toEqual(order);
    pc.back();
    run(0.2);
    const far = (i: number): number => session.world.progress[i]!.distance;
    expect(session.order.order).toEqual([0, 1, 2].sort((a, b) => far(b) - far(a)));
    expect(session.order.order.indexOf(order[0]!)).toBeGreaterThan(0);
    expect(passed).toEqual([]); // 한참 전에 앞지른 것은 알리지 않는다
  });

  it('끝내 소식이 오지 않는 사람은 1초만 기다린다', () => {
    const { pc, session, run, order } = third();
    pc.friends.set(order[1]!, still);
    pc.friends.set(order[0]!, silent);
    pc.cut();
    run(12);
    pc.back();
    run(0.8);
    expect(session.order.order).toEqual(order);
    run(0.5);
    expect(session.order.order.indexOf(2)).toBeLessThan(session.order.order.indexOf(order[1]!));
  });

  it('방이 다른 판으로 넘어갔으면 보고도 조작도 보내지 않고, 그때까지의 판을 굳힌다', () => {
    const pc = new Pc({ auto: 0.8, friends: [go] });
    pc.drive(240);
    const sent = pc.batches.length;
    pc.room({ race: { ...pc.race, goAt: GO + 60_000 } });
    pc.drive(480);
    pc.session.stop();
    expect([pc.batches.length, pc.sent.length, pc.rewind.closed]).toEqual([sent, 0, true]);
  });

  it('서버 시각을 모르는 동안에는 기다린다', () => {
    const pc = new Pc();
    pc.now = -Infinity;
    expect(pc.session.update(gas)).toMatchObject({ steps: 0, idle: false });
    expect([pc.session.race.lightsOn, pc.session.ticks]).toEqual([0, 0]);
  });

  it('끊긴 동안에도 계속 달리고, 이어지면 못 보낸 조작부터 모두 보낸다', () => {
    const pc = new Pc();
    pc.drive(240, 2, gas);
    const { cov } = pc.sheets.sheets[0]!;
    pc.cut();
    pc.drive(360, 2, gas);
    pc.drive(480, 2, { ...gas, steer: 1 });
    expect(pc.batches.at(-1)!.tick).toBeLessThanOrEqual(240);
    pc.back();
    pc.drive(484, 2, gas);
    expect(pc.session.ticks).toBe(484);
    expect(pc.batches.at(-1)!.batch).toMatchObject({ from: cov, lines: [{ tick: 360, value: KEY.gas | KEY.right }, { tick: 480, value: KEY.gas }] });
  });

  it('버리면 더 받지 않는다', () => {
    const pc = new Pc({ friends: [go] });
    pc.drive(8);
    pc.session.dispose();
    pc.drive(60);
    expect(pc.rewind.book.sheets[1]!.cov).toBeLessThanOrEqual(8);
  });
});
