import { Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { carById, CARS } from '../../data/cars';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import type { RoomPoses, RoomSay, RoomState } from '../../online/room/client';
import { emptyLog, follow, Ledger, openLedger, type AiLog } from '../../online/room/ledger';
import { raceCapMs } from '../../online/room/state';
import { decodePoses, POSE_RECOVERED, splitBatch, type PoseSample } from '../../online/room/poseCodec';
import type { RaceView, RoomView, RunnerView } from '../../online/room/protocol';
import { AiDriver } from '../../sim/ai/driver';
import { buildRacingLine, RIVAL_LINE } from '../../sim/ai/racingLine';
import { driftNitro } from '../../sim/race/drift';
import { frameOf } from '../../sim/race/ghostRecorder';
import { SIM_STEP } from '../../sim/step';
import { buildTrack } from '../../sim/track/track';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput, FULL_ASSISTS, type DriverInput } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { Rivals } from '../Rivals';
import type { AiRewind } from './aiRewind';
import { AiRun } from './aiRun';
import { aiState } from './aiTestKit';
import { friendPaint } from './friendPaint';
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

interface Setup { you?: number; laps?: number; ai?: number[]; humans?: number; poseHz?: number; auto?: boolean; pace?: number; seed?: number }

/** 방 하나와 그 방을 보는 한 PC. 시각은 시험이 민다. */
class Pc {
  now = GO - 7000;
  readonly sent: { tick: number; msg: RoomSay }[] = [];
  readonly poses: { tick: number; samples: PoseSample[] }[] = [];
  /** 보낸 차례 그대로(자세는 마지막 틱). */
  readonly wire: string[] = [];
  open = true;
  /** 보냈지만 방에 닿지 않는다(소켓이 말없이 죽어 간다). */
  lost = false;
  /** 서버가 핑에 답한다. 아니면 내 소켓이 말없이 죽었다. */
  answers = true;
  pings = 0;
  heardAt = 0;
  /** 방의 AI 장부와 그것을 받은 것. */
  readonly ledger: Ledger;
  aiLog: AiLog = emptyLog();
  /** 방의 시계가 이만큼(ms) 앞서 가, 보낸 줄이 너무 늦은 것이 된다. */
  tardy = 0;
  state: RoomState;
  readonly race: RaceView;
  readonly car: Vehicle;
  readonly ai = new Rivals(new Scene(), track, line);
  readonly session: RoomSession;
  private hear: (poses: RoomPoses) => void = () => {};

  constructor({ you = 0, laps = 1, ai = [], humans = 2, poseHz = 10, auto = false, pace = 0.97, seed = 5 }: Setup = {}) {
    const runners = PLAYERS.slice(0, humans).map((carId, i): RunnerView => ({ id: 11 + i, nick: `p${i}`, carId, paint: null, laps: 0, ms: null, bestLapMs: null, out: false }));
    this.race = { goAt: GO, seed, poseHz, runners, ai, aiClass: 'S', deadlineMs: null };
    this.ledger = new Ledger(this.race);
    const seats = runners.map(({ id }) => ({ id, away: null, lost: false }));
    const room = { code: '482913', phase: 'race', config: { trackId: 'coast', laps }, seats, race: this.race } as unknown as RoomView;
    this.state = { link: { at: 'on' }, you: 11 + you, room };
    this.car = new Vehicle(calibrate(carById(PLAYERS[you]!)!));
    this.car.nitro = 0.3; // 앞 판에서 쓰던 차
    const driver = new AiDriver(track, line, this.car, { pace, seed: 99, gripScale: 1 });
    const pc = this;
    this.session = new RoomSession(this.race, {
      client: {
        time: { now: () => this.now } as never,
        get aiLog() {
          return pc.aiLog;
        },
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
        sendPoses: (bytes) => {
          if (!this.open) return false;
          if (this.lost) return true;
          const { poses, entries } = splitBatch(bytes)!;
          const { news, refused } = this.ledger.take(you, entries, this.now + this.tardy);
          for (const bytes of [news, refused]) if (bytes) this.aiLog = follow(this.aiLog, openLedger(bytes)!);
          if (!poses) return true;
          const samples = decodePoses(poses)!;
          this.poses.push({ tick: this.session.ticks, samples });
          this.wire.push(`${samples.at(-1)!.tick}`);
          return true;
        },
        onPoses: (fn) => {
          this.hear = fn;
          return () => (this.hear = () => {});
        },
      },
      track, startS, gripScale: 1, assists: FULL_ASSISTS, car: this.car, ai: this.ai,
      ...(auto ? { drive: (cars, input) => driver.update(SIM_STEP, cars, input) } : {}),
    });
  }
  /** from 틱부터 to 틱까지 frame틱마다 그린다. */
  drive(to: number, frame: number | (() => number) = 2, input: DriverInput = emptyInput(), on?: RoomEvents): void {
    let tick = Math.max(0, this.session.ticks);
    while (tick < to) {
      tick = Math.min(to, tick + (typeof frame === 'number' ? frame : frame()));
      this.now = at(tick);
      this.session.update(input, on);
    }
  }
  /** 방이 바뀐다. */
  room(change: Partial<RoomView>, runner?: [index: number, change: Partial<RunnerView>]): void {
    const race = { ...this.state.room!.race!, ...change.race };
    if (runner) race.runners = race.runners.map((r, i) => (i === runner[0] ? { ...r, ...runner[1] } : r));
    this.state = { ...this.state, room: { ...this.state.room!, ...change, race } };
  }
  /** 친구의 자세가 닿는다. */
  receive(runner: number, samples: PoseSample[]): void {
    this.heardAt = this.now;
    this.hear({ runner, samples });
  }
  /** 모두에게 같은 AI 판의 지문. */
  get aiState(): string {
    return aiState((this.session as unknown as { play: AiRewind }).play.run);
  }
  get samples(): PoseSample[] {
    return this.poses.flatMap((p) => p.samples);
  }
  reports(t: RoomSay['t']): { tick: number; msg: RoomSay }[] {
    return this.sent.filter(({ msg }) => msg.t === t);
  }
}

const bits = (v: Vehicle): number[] => [v.x, v.y, v.z, v.yaw, v.vx, v.vz, v.yawRate, v.rpm, v.nitro, v.speed];
const gas: DriverInput = { ...emptyInput(), throttle: 1 };
/** 그 자리에 서 있거나 달리는 친구의 표본. */
const sample = (tick: number, v: Vehicle, distance: number): PoseSample => ({ tick, frame: frameOf(v), distance, flags: 0 });

/** 바로 뒤에서 빠르게 다가가 두 틱 만에 받는다. 놓자마자 닿으면 떨어질 때까지 통과한다. */
const ram = (pc: Pc): void => {
  const { vehicle } = pc.ai.list[0]!, gap = vehicle.params.halfLength + pc.car.params.halfLength + 0.2;
  pc.car.placeAt(track, vehicle.q.s, 0);
  Object.assign(pc.car, { x: vehicle.x - Math.sin(vehicle.yaw) * gap, z: vehicle.z - Math.cos(vehicle.yaw) * gap, yaw: vehicle.yaw });
  pc.car.setSpeed(vehicle.speed + 15);
  pc.drive(pc.session.ticks + 2);
};

describe('RoomSession — 출발', () => {
  it('신호등은 방 시계가 켜고, 정확히 GO에 꺼진다. 그 순간부터 틱을 세고 경기 시각은 0에서 시작한다', () => {
    const pc = new Pc();
    const { session } = pc;
    const lights = new Set<number>();
    for (pc.now = GO - 7000; pc.now < GO; pc.now += 10) {
      session.update(gas);
      lights.add(session.race.lightsOn);
      expect(session.race.phase).toBe('countdown');
    }
    expect([...lights]).toEqual([0, 1, 2, 3, 4, 5]);
    pc.now = GO - 0.001;
    session.update(gas);
    expect([session.race.lightsOn, session.ticks, pc.car.speed]).toEqual([5, 0, 0]);
    pc.now = at(1);
    session.update(gas);
    expect(session.race).toMatchObject({ phase: 'racing', lightsOn: 0, timeMs: TICK });
    expect(session.race.entrants[0]!.progress.lapTimeMs).toBe(TICK);
    expect(session.ticks).toBe(1);
  });

  it('다섯 개가 켜져 있는 시간은 판마다 다르되 모두의 화면에서 같다', () => {
    const allOnAt = (you: number, seed: number): number => {
      const pc = new Pc({ you, seed });
      for (pc.now = GO - 7000; pc.now < GO; pc.now += 5) {
        pc.session.update(gas);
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

  it('모두가 같은 출발 자리와 같은 AI를 본다: 내 자리는 내 차가, 남의 자리는 받은 것이 없어도 그 사람의 차가 서 있다', () => {
    const [a, b] = [new Pc({ you: 0, ai: [0, 2, 5] }), new Pc({ you: 1, ai: [0, 2, 5] })];
    expect(a.ai.list.map((r) => [r.spec.id, r.driver, r.paint, ...bits(r.vehicle)])).toEqual(b.ai.list.map((r) => [r.spec.id, r.driver, r.paint, ...bits(r.vehicle)]));
    expect(a.ai.list.every((r) => r.spec.carClass === 'S')).toBe(true);
    const out = {} as Parameters<(typeof a.session.runners)[0]['log']['poseAt']>[1];
    a.session.runners[1]!.log.poseAt(0, out);
    expect([out.x, out.z]).toEqual([b.car.x, b.car.z]);
    expect(a.session.runners[1]!.log.distanceAt(0)).toBeCloseTo(-26, 0);
    expect(a.car.nitro).toBe(1);
  });

  it('AI의 달리기는 방의 시드를 따른다', () => {
    const run = (seed: number): number[][] => {
      const pc = new Pc({ ai: [0, 2], seed });
      pc.drive(1800);
      return pc.ai.list.map((r) => bits(r.vehicle));
    };
    expect(run(5)).not.toEqual(run(6));
  });

  it('이 판을 달리지 않는 사람에게는 만들지 않는다', () => {
    expect(() => new Pc({ you: 2, humans: 2 })).toThrow();
  });
});

describe('RoomSession — 틱', () => {
  it('화면을 어떻게 나눠 그리든 같은 틱의 내 차와 AI는 비트까지 같다', () => {
    const run = (frame: number | (() => number)): number[][] => {
      const pc = new Pc({ ai: [0, 1, 2, 3], auto: true });
      pc.drive(1800, frame);
      return [pc.car, ...pc.ai.list.map((r) => r.vehicle)].map(bits);
    };
    let k = 0;
    const smooth = run(2);
    expect(run(1)).toEqual(smooth);
    expect(run(() => [1, 5, 30, 2, 17][k++ % 5]!)).toEqual(smooth);
    expect(smooth[0]![9]).toBeGreaterThan(20);
  }, 30_000);

  it('친구 차와는 부딪히지도, 그 뒤에서 바람을 타지도 않는다', () => {
    const run = (friend: boolean): { me: number[]; slip: number } => {
      const pc = new Pc({ auto: true });
      let slip = 0;
      for (let t = 2; t <= 1200; t += 2) {
        pc.drive(t);
        // 친구가 늘 내 5m 앞에 있다
        const ahead = Object.assign(new Vehicle(pc.car.params), { x: pc.car.x + Math.sin(pc.car.yaw) * 5, y: pc.car.y, z: pc.car.z + Math.cos(pc.car.yaw) * 5, yaw: pc.car.yaw, speed: pc.car.speed });
        if (friend && t % 8 === 0) pc.receive(1, [sample(t, ahead, t)]);
        slip = Math.max(slip, pc.session.pack.slip);
      }
      return { me: bits(pc.car), slip };
    };
    expect(run(true)).toEqual(run(false));
    expect(run(true).slip).toBe(0);
  });

  it('늦게 들어오면 그 순간의 틱부터 달린다: 밀린 동안은 조작이 없던 것으로 하고, AI는 제때 온 PC와 똑같이 가 있다', () => {
    const late = new Pc({ you: 1, ai: [0, 1, 2] }), onTime = new Pc({ ai: [0, 1, 2] }), alone = new Pc({ you: 1 });
    for (const pc of [onTime, alone]) pc.drive(1200);
    expect(onTime.aiLog.lines.length).toBeGreaterThan(0); // 출발선에 서 있어 AI가 비키거나 들이받는다
    late.aiLog = structuredClone(onTime.aiLog);
    late.now = at(1200);
    const events = { tick: vi.fn(), pair: vi.fn(), drift: vi.fn() };
    expect(late.session.update(gas, events)).toMatchObject({ steps: 1200, idle: true });
    expect(bits(late.car)).toEqual(bits(alone.car));
    onTime.drive(1202);
    late.drive(1202);
    expect(late.aiState).toBe(onTime.aiState);
    expect(late.ai.list[0]!.vehicle.speed).toBeGreaterThan(30);
    expect(events.tick).not.toHaveBeenCalled();
    expect(events.pair).not.toHaveBeenCalled();
    expect(late.samples.map((s) => s.tick)).toEqual([1152, 1160, 1168, 1176, 1184, 1192, 1200]);
    late.drive(1322, 2, gas, events);
    expect(late.car.speed).toBeGreaterThan(5);
    expect(events.tick).toHaveBeenCalledTimes(120);
  });

  it('30초 넘게 지난 판에 들어오면 출발하지 않고 멈춘 것이다: 신호등 앞에 선 것과 가를 수 있다', () => {
    const pc = new Pc();
    expect(pc.session.status).toBe('driving');
    pc.now = GO + 40_000;
    pc.session.update(gas);
    expect([pc.session.race.phase, pc.session.status]).toEqual(['countdown', 'stopped']);
  });

  it('0.25초까지 밀린 프레임은 누르던 조작 그대로 돈다', () => {
    const [slow, fast] = [new Pc(), new Pc()];
    slow.drive(600, 30, gas);
    fast.drive(600, 1, gas);
    expect(bits(slow.car)).toEqual(bits(fast.car));
    expect(slow.car.speed).toBeGreaterThan(20);
  });

  it('30초 넘게 밀리면 더 달리지 않고 멈췄다고 한 번 알린다. 친구들의 순위는 계속 낸다', () => {
    const pc = new Pc();
    pc.drive(600, 2, gas);
    pc.receive(1, [sample(600, pc.car, -20)]);
    const { x } = pc.car, { distance } = pc.session.race.entrants[0]!.progress;
    for (let k = 0; k < 5; k++) {
      pc.now = at(600 + 3601 + k * 2);
      expect(pc.session.update(gas).steps).toBe(0);
    }
    expect(pc.car.x).toBe(x);
    expect(pc.session.status).toBe('stopped');
    expect(pc.reports('stop')).toEqual([{ tick: 600, msg: { t: 'stop', distance } }]);
    expect(pc.samples.at(-1)!.tick).toBe(600);
    expect(pc.session.order.order).toEqual([0, 1]);
    pc.now = at(4300);
    pc.receive(1, [sample(4296, pc.car, 2000)]);
    pc.session.update(gas);
    expect(pc.session.order.order).toEqual([1, 0]);
  });

  it('앞 틱의 자리를 남긴다(그림은 그 사이를 잇는다). 친구 차를 그릴 틱도 그 순간이다', () => {
    const pc = new Pc({ ai: [1, 2] }), one = new Pc({ ai: [1, 2] });
    one.drive(599, 1, gas);
    const { x, y, z, yaw } = one.car;
    pc.drive(596, 1, gas);
    pc.now = GO + 600.5 * TICK;
    const frame = pc.session.update(gas);
    expect(frame.steps).toBe(4);
    expect(frame.alpha).toBeCloseTo(0.5, 3);
    expect(pc.session.prev).toEqual({ x, y, z, yaw });
    expect(pc.ai.list.map((r) => r.prev)).toEqual(one.ai.list.map(({ vehicle: v }) => ({ x: v.x, y: v.y, z: v.z, yaw: v.yaw })));
    expect(pc.session.drawTick).toBeCloseTo(599.5, 3);
  });

  it('화면 한 장의 일을 늦게 시작해도 그 화면의 시각에 있을 자리를 낸다. 신호등도 그 시각에 꺼진다', () => {
    const steady = new Pc(), jerky = new Pc();
    for (let k = -30; k < 300; k++) {
      const late = [0, 9, 3, 14][k & 3]!;
      steady.now = at(k * 2 + 0.5);
      jerky.now = steady.now + late;
      const a = { ...steady.session.update(gas) }, b = { ...jerky.session.update(gas, undefined, late) };
      expect(b.steps).toBe(a.steps);
      expect(b.alpha).toBeCloseTo(a.alpha, 5);
      expect(jerky.session.drawTick).toBeCloseTo(steady.session.drawTick, 5);
      expect(jerky.session.race.lightsOn).toBe(steady.session.race.lightsOn);
    }
    expect(bits(jerky.car)).toEqual(bits(steady.car));
  });

  it('트랙 복귀는 다음 틱에 하고 그 뒤의 표본에 표시한다. 출발 전에 누른 것은 듣지 않는다', () => {
    const pc = new Pc();
    const grid = pc.car.q.lateral;
    pc.session.requestRecover();
    pc.drive(2);
    expect(pc.car.q.lateral).toBeCloseTo(grid, 6);
    pc.drive(601, 2, gas);
    pc.session.requestRecover();
    pc.now = at(603);
    const frame = pc.session.update(gas);
    expect(frame.recovered).toBe(true);
    expect(pc.car.speed).toBeLessThan(1);
    const { x, z } = pc.car;
    expect(pc.session.prev).toMatchObject({ x, z });
    pc.now = at(605);
    expect(pc.session.update(gas).recovered).toBe(false);
    pc.drive(700, 2, gas);
    expect(pc.samples.filter((s) => s.flags & POSE_RECOVERED).map((s) => s.tick)).toEqual([608]);
  });

  it('드리프트 점수가 확정되면 부스트가 차고, 그 프레임에 알린다', () => {
    const pc = new Pc(), drift = vi.fn();
    pc.drive(240, 2, gas);
    pc.car.nitro = 0.2;
    const event = { kind: 'bank' } as never;
    vi.spyOn(pc.session.drift, 'update').mockImplementationOnce(() => 0).mockImplementationOnce(() => {
      pc.session.drift.lastEvent = event;
      return 900;
    });
    pc.now = at(242);
    expect(pc.session.update(gas, { tick() {}, pair() {}, drift }).banked).toBe(900);
    expect(pc.car.nitro).toBeCloseTo(0.2 + driftNitro(900), 6);
    expect(drift.mock.calls).toEqual([[event]]);
  });

  it('AI를 민 것이 방에 닿기 전에 끊겼으면, 다시 이은 뒤에 다시 알린다', () => {
    const pc = new Pc({ ai: [0] }), link = (at: 'on' | 'again'): void => void (pc.state = { ...pc.state, link: { at } as RoomState['link'] });
    pc.drive(240);
    const rival = pc.ai.list[0]!.vehicle;
    pc.car.placeAt(track, rival.q.s - 8, rival.q.lateral);
    pc.car.setSpeed(rival.speed + 15);
    pc.lost = true;
    pc.drive(300, 2, gas);
    link('again');
    pc.lost = pc.open = false;
    pc.drive(330);
    expect(pc.ledger.lines.some((l) => l.ai === 0)).toBe(false);
    link('on');
    pc.open = true;
    pc.drive(350);
    expect(pc.ledger.lines.some((l) => l.ai === 0 && l.tick <= 300)).toBe(true);
  });

  it('방이 받지 않은 줄은 알려 주는 대로 도로 뺀다: 밀린 AI가 혼자 다른 길로 가다 몇 초 뒤에 순간 이동하지 않는다', () => {
    const pc = new Pc({ ai: [0] }), free = new Pc({ ai: [0] });
    pc.tardy = free.tardy = 4000;
    for (const p of [pc, free]) p.drive(600);
    ram(pc);
    free.drive(602);
    for (const p of [pc, free]) p.car.placeAt(track, p.ai.list[0]!.vehicle.q.s + 300, 0);
    expect(pc.aiState).not.toBe(free.aiState);
    for (const p of [pc, free]) p.drive(630);
    expect(pc.ledger.lines).toEqual([]);
    expect(pc.aiState).toBe(free.aiState);
  });

  it('판이 닫힐 때 아직 달리던 AI의 기록은 끝까지 달렸을 때의 기록이다', () => {
    const pc = new Pc({ ai: [0, 1] }), real = new Pc({ you: 1, ai: [0, 1] });
    pc.drive(3600);
    expect([pc.session.aiMs(0), pc.session.aiLeftM(0) > 500]).toEqual([null, true]);
    pc.room({ phase: 'results' });
    pc.drive(3602);
    const early = [0, 1].map((i) => pc.session.aiMs(i));
    real.aiLog = pc.aiLog;
    const { play } = real.session as unknown as { play: AiRewind };
    for (const l of pc.aiLog.lines) play.add(l);
    while (play.run.ms.includes(null) && play.tick < 20_000) play.advance();
    expect(early).toEqual([...play.run.ms]);
    expect(early[0]).toBeGreaterThan(40_000);
  });

  describe('AI와 닿은 채 판이 닫히면', () => {
    it('그 뒤로는 AI를 통과하고 아무 줄도 적지 않는다: 결과표의 AI 기록은 그대로이고, 끝까지 미리 달려 보는 것도 한 번뿐이다', () => {
      const pc = new Pc({ ai: [0, 1] });
      pc.drive(3590);
      pc.room({}, [0, { ms: 29_000 }]);
      for (let k = 0; k < 9; k++) ram(pc); // 초당 20줄이라 아직 적지 않은 몫이 남아 있다
      expect(pc.session.status).toBe('finished');
      expect(pc.ledger.lines.some((l) => l.ai === 0)).toBe(true);
      const ms = (): (number | null)[] => [0, 1].map((i) => pc.session.aiMs(i));
      pc.room({ phase: 'results' });
      ram(pc);
      const first = ms(), lines = pc.ledger.lines.length, ran = vi.spyOn(AiRun.prototype, 'tick');
      expect(first.every((t) => t !== null && t > 40_000)).toBe(true);
      const seen = new Set<string>();
      for (let k = 0; k < 40; k++) {
        ram(pc);
        seen.add(JSON.stringify(ms()));
      }
      expect([...seen]).toEqual([JSON.stringify(first)]);
      expect(ran).toHaveBeenCalledTimes(80); // 그사이 흐른 틱뿐이다
      expect(pc.ledger.lines).toHaveLength(lines);
      ran.mockRestore();
      pc.state = { ...pc.state, room: { ...pc.state.room!, phase: 'lobby', race: null } }; // 방이 먼저 대기실로 갔고, 다음 판의 빈 장부가 왔다
      pc.aiLog = emptyLog(pc.aiLog.turn + 1);
      ram(pc);
      expect(ms()).toEqual(first);
    });

    it('멈춘 뒤에도 적지 않는다: 방에 보내지 않을 줄이 내 판에만 남는다', () => {
      const pc = new Pc({ ai: [0] }), add = vi.spyOn((pc.session as unknown as { play: AiRewind }).play, 'add');
      pc.drive(600);
      for (let k = 0; k < 6; k++) ram(pc);
      expect(add).toHaveBeenCalled();
      const { ticks } = pc.session;
      pc.room({ race: { ...pc.race, deadlineMs: (ticks + 1) * TICK } });
      add.mockClear();
      pc.drive(ticks + 24, 24); // 마감은 첫 틱인데 한 화면에 여러 틱을 돈다
      expect(pc.session.status).toBe('stopped');
      expect(add.mock.calls.filter(([l]) => l.tick > ticks + 1)).toEqual([]);
    });
  });

  it('AI와 부딪히면 알린다. 스쳐 앞지른 것은 크게 따라잡는 동안의 것만 버린다', () => {
    const pc = new Pc({ ai: [0] });
    pc.drive(240);
    const rival = pc.ai.list[0]!.vehicle;
    pc.car.placeAt(track, rival.q.s - 8, rival.q.lateral);
    pc.car.setSpeed(rival.speed + 15);
    const pair = vi.fn();
    pc.drive(300, 2, gas, { tick() {}, pair, drift() {} });
    expect(pair).toHaveBeenCalled();
    pc.drive(312); // 다음 자세에 얹혀 방에 닿는다
    expect(pc.ledger.lines.some((l) => l.ai === 0 && l.runner === 0)).toBe(true);
    const event = { index: 0, gap: 1, relSpeed: 5, speed: 40, side: 'left' } as const;
    pc.session.pack.nearMisses.push(event);
    pc.drive(314);
    expect(pc.session.pack.nearMisses).toContain(event);
    pc.drive(414, 100);
    expect(pc.session.pack.nearMisses).toEqual([]);
  });
});

describe('RoomSession — 랩과 결승', () => {
  /** 2랩을 끝까지 달리고, 10초 더 간 뒤의 보내는 차례(24틱마다)까지. */
  const full = (() => {
    const pc = new Pc({ laps: 2, poseHz: 5, auto: true, pace: 0.95 });
    let laps = 0;
    const on: RoomEvents = {
      tick: () => {
        if (pc.session.race.entrants[0]!.progress.lapDone && pc.session.race.phase === 'racing') laps++;
      },
      pair() {}, drift() {},
    };
    while (pc.session.race.phase !== 'finished' && pc.session.ticks < 40_000) pc.drive(pc.session.ticks + 3, 3, gas, on);
    const finishTick = pc.reports('finish')[0]!.tick;
    const end = Math.ceil((finishTick + 1200) / 24) * 24;
    pc.drive(end, 3, gas, on);
    return { pc, finishTick, end, laps };
  })();

  it('마지막 전 랩은 lap으로, 마지막은 finish로 한 번씩 알린다. 기록은 틱 안에서 보간한 값이다', () => {
    const { pc, finishTick, laps } = full;
    expect(pc.sent.map(({ msg }) => msg.t)).toEqual(['lap', 'finish']);
    const [lap, finish] = pc.sent.map(({ msg }) => msg) as [Extract<RoomSay, { t: 'lap' }>, Extract<RoomSay, { t: 'finish' }>];
    expect(lap.laps).toBe(1);
    expect(lap.distance).toBeCloseTo(track.length, -1);
    expect(laps).toBe(1);
    expect(finish.ms).toBeGreaterThan((finishTick - 1) * TICK);
    expect(finish.ms).toBeLessThanOrEqual(finishTick * TICK);
    expect(finish.ms % TICK).not.toBeCloseTo(0, 3);
    expect(finish.bestLapMs).toBeGreaterThan(finish.ms * 0.4);
    expect(finish.bestLapMs).toBeLessThan(finish.ms / 2);
    expect(pc.session.ms).toBe(finish.ms);
    expect(pc.session.race.entrants[0]!.finishedAtMs).toBe(finish.ms);
  });

  it('결승까지의 자세를 모두 보낸 뒤에 기록을 알리고, 결승한 뒤에도 자세를 계속 보내며 천천히 선다', () => {
    const { pc, finishTick, end } = full;
    const k = pc.wire.indexOf('finish');
    expect(finishTick % 24).toBeGreaterThan(8 + 3); // 보낼 차례가 아닐 때 들어온 판이라야 볼 것이 있다
    expect(Number(pc.wire[k - 1])).toBe(Math.floor(finishTick / 8) * 8);
    expect(pc.samples.map((s) => s.tick)).toEqual(Array.from({ length: end / 8 }, (_, i) => (i + 1) * 8));
    expect(Math.abs(pc.car.speed)).toBeLessThan(0.5);
    expect(pc.car.q.lateral).toBeGreaterThan(2);
    expect(pc.session.status).toBe('finished');
  });

  it('결승한 뒤에는 트랙 복귀를 듣지 않는다', () => {
    const { pc } = full;
    pc.session.requestRecover();
    pc.now = at(pc.session.ticks + 2);
    expect(pc.session.update(gas)).toMatchObject({ steps: 2, recovered: false });
  });

  it('방이 다른 기록을 주면 그것을 쓰고, 마감을 넘겼다고 하면 기록이 없다', () => {
    const { pc, finishTick } = full;
    pc.room({}, [0, { ms: 123_456 }]);
    pc.drive(pc.session.ticks + 2);
    expect(pc.session.ms).toBe(123_456);
    pc.room({}, [0, { ms: null, out: true }]);
    pc.drive(pc.session.ticks + 2);
    expect(pc.session.ms).toBeNull();
    expect(pc.session.status).toBe('stopped');
    expect(pc.session.endedMs).toBeCloseTo(finishTick * TICK, -2); // 들어온 때는 그대로다: 카드가 다시 뜨지 않는다
    expect(pc.session.runners[0]!.away).toBe(true);
  });

  it('그만두면 달린 거리를 한 번 알리고 천천히 선다. 그 뒤로는 자세도 결승도 알리지 않는다', () => {
    const pc = new Pc({ auto: true });
    while (pc.session.race.entrants[0]!.progress.distance < track.length - 60) pc.drive(pc.session.ticks + 2);
    pc.session.stop();
    pc.session.stop();
    const { ticks } = pc.session, sent = pc.poses.length;
    const { distance } = pc.session.race.entrants[0]!.progress;
    pc.drive(ticks + 1200);
    expect(pc.sent).toEqual([{ tick: ticks, msg: { t: 'stop', distance } }]);
    expect(pc.poses.length).toBe(sent);
    expect(pc.samples.at(-1)!.tick).toBeGreaterThan(ticks - 8);
    expect([pc.session.race.phase, pc.session.status]).toEqual(['racing', 'stopped']);
    expect(pc.car.q.s).toBeLessThan(track.length / 2);
    expect(Math.abs(pc.car.speed)).toBeLessThan(0.5);
    expect(pc.session.runners[0]!.away).toBe(true);
  });

  describe('마감', () => {
    /** 마지막 100m를 남긴 판. */
    const near = (more: Setup = {}): Pc => {
      const pc = new Pc({ auto: true, ...more });
      while (pc.session.race.entrants[0]!.progress.distance < track.length - 100) pc.drive(pc.session.ticks + 2);
      return pc;
    };

    it('마감이 된 바로 그 틱에 멈추고 한 번 알린다', () => {
      const pc = near(), end = pc.session.ticks + 40;
      pc.room({ race: { deadlineMs: end * TICK - 1 } as RaceView });
      pc.drive(end - 1, 1);
      expect(pc.session.status).toBe('driving');
      pc.drive(end, 1);
      expect(pc.session.status).toBe('stopped');
      expect(pc.session.endedMs).toBeCloseTo(end * TICK, 6);
      const { distance } = pc.session.race.entrants[0]!.progress;
      pc.drive(end + 600);
      expect(pc.sent).toEqual([{ tick: end, msg: { t: 'stop', distance } }]);
    });

    it('아무도 들어오지 못한 채 판의 상한이 되면, 방이 닫기 조금 앞에서 멈추고 달린 거리를 알린다: 방은 마지막 랩 뒤에 앞지른 것을 모른다', () => {
      const pc = new Pc(), end = Math.ceil((raceCapMs(1) - 1000) / TICK);
      pc.drive(end - 1, 120, emptyInput());
      expect([pc.session.status, pc.sent]).toEqual(['driving', []]);
      pc.drive(end, 1, emptyInput());
      expect(pc.sent).toEqual([{ tick: end, msg: { t: 'stop', distance: pc.session.race.entrants[0]!.progress.distance } }]);
      expect(pc.session.status).toBe('stopped');
    });

    it('한 프레임에 여러 틱을 따라잡아도 마감을 넘겨 달리지 않는다: 창을 떠나 있던 동안 넘긴 결승은 없다', () => {
      const pc = near(), end = pc.session.ticks + 40;
      pc.room({ race: { deadlineMs: end * TICK - 1 } as RaceView });
      pc.drive(pc.session.ticks + 1200, 1200, gas);
      expect(pc.sent).toEqual([{ tick: end, msg: { t: 'stop', distance: expect.any(Number) } }]);
      expect(pc.session.status).toBe('stopped');
    });

    it('마감 앞에서 결승선을 지났으면 마감 틱이어도 결승이다', () => {
      const probe = near();
      while (probe.session.status === 'driving') probe.drive(probe.session.ticks + 1, 1);
      const ms = probe.session.ms!, pc = near();
      pc.room({ race: { deadlineMs: ms + 0.001 } as RaceView });
      pc.drive(probe.session.ticks + 5, 1);
      expect(pc.sent.map(({ msg }) => msg)).toEqual([{ t: 'finish', ms, bestLapMs: ms }]);
      expect([pc.session.status, pc.session.endedMs]).toEqual(['finished', ms]);
    });

    it('마감과 결승이 한 틱에 들었는데 결승이 몇 ms 늦었으면 결승이 아니다: 방이 받지 않을 기록을 잠깐이라도 보이지 않는다', () => {
      const probe = near();
      while (probe.session.status === 'driving') probe.drive(probe.session.ticks + 1, 1);
      const ms = probe.session.ms!, end = probe.session.ticks;
      for (const [late, status] of [[0, 'finished'], [0.001, 'stopped']] as const) {
        const pc = near();
        pc.room({ race: { deadlineMs: ms - late } as RaceView });
        pc.drive(end, 1);
        expect(pc.session.status).toBe(status);
        expect(pc.session.ms).toBe(status === 'finished' ? ms : null);
        expect(pc.session.endedMs).toBeCloseTo(end * TICK, -2);
        const { endedMs } = pc.session;
        pc.drive(end + 60);
        expect(pc.sent.map(({ tick, msg }) => [tick, msg.t])).toEqual([[end, status === 'finished' ? 'finish' : 'stop']]);
        expect(pc.session.endedMs).toBe(endedMs);
        expect(pc.session.runners[0]!.away).toBe(status === 'stopped');
      }
    });

    it('달리는 중에 판이 닫혔거나 방이 나를 멈춘 사람으로 알면 멈춘다', () => {
      for (const phase of ['results', 'race'] as const) {
        const pc = new Pc({ auto: true });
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
      const pc = new Pc({ auto: true });
      pc.drive(600);
      pc.room({ phase: 'results' }, [0, { out: true }]);
      pc.now = at(600 + 40 / SIM_STEP);
      expect(pc.session.update(emptyInput()).lost).toBe(false);
      expect(pc.session.status).toBe('stopped');
    });
  });

  it('결승한 뒤의 그만두기는 아무것도 알리지 않는다', () => {
    const { pc } = full;
    const before = pc.sent.length;
    pc.session.stop();
    expect(pc.sent.length).toBe(before);
  });
});

describe('RoomSession — 친구들', () => {
  it('받은 자세로 순위를 내고, 방의 기록과 멈춤을 따른다. 끊긴 사람은 멈춘 것이 아니다', () => {
    const pc = new Pc({ humans: 3 });
    const { session } = pc;
    const friend = (k: number, m: number): void => pc.receive(k, [sample(session.ticks, pc.car, m)]);
    for (let t = 8; t <= 240; t += 8) {
      pc.drive(t);
      friend(1, t / 4);
      friend(2, t / 2);
    }
    pc.receive(0, [sample(248, pc.car, 999)]); // 내 자리의 자세는 내가 안다
    pc.drive(242);
    expect(session.order.order).toEqual([2, 1, 0]);
    expect(session.order.rankOf(session.me)).toBe(3);
    expect(session.runners.map((r) => r.nick)).toEqual(['p0', 'p1', 'p2']);
    expect(session.runners.map((r) => r.color)).toEqual(session.runners.map((r) => friendPaint(r).mark));

    pc.room({ seats: pc.state.room!.seats.map((s, i) => ({ ...s, lost: i === 1, away: i === 2 ? 'loading' as const : null })) }, [1, { ms: 1900 }]);
    pc.drive(250);
    expect(session.runners.map((r) => [r.ms, r.away])).toEqual([[null, false], [1900, false], [null, true]]);
    expect(session.runners.map((r) => r.gone)).toEqual([undefined, 'lost', undefined]);
    expect(session.order.order).toEqual([1, 2, 0]);
    pc.room({ seats: [] }, [2, { out: true }]);
    pc.drive(252);
    expect(session.runners[2]!.away).toBe(true);
    expect(session.runners[2]!.gone).toBe('left');
  });

  /** 셋 가운데 꼴찌로 20초를 달린 PC. friends = 친구들의 소식(나보다 앞선 m)이 지금 틱까지 닿는다. */
  function third() {
    const pc = new Pc({ you: 2, humans: 3, auto: true }), { session } = pc;
    const passed: number[] = [];
    const mine = (): number => session.race.entrants[0]!.progress.distance;
    const friends = (...ahead: (number | null)[]): void => ahead.forEach((m, i) => m !== null && pc.receive(i, [sample(session.ticks, pc.car, mine() + m)]));
    const go = (seconds: number, ...ahead: (number | null)[]): void => {
      for (const end = session.ticks + seconds * 120; session.ticks < end; ) {
        pc.drive(session.ticks + 8, 8);
        passed.push(...session.order.passed);
        friends(...ahead);
      }
    };
    go(20, 40, 80);
    expect(session.order.order).toEqual([1, 0, 2]);
    return { pc, session, go, friends, passed };
  }
  const cut: RoomState['link'] = { at: 'again', tries: 1, nextAt: null };
  /** 둘이 하는 판에서 40m 앞서던 친구의 소식이 끊긴 채 seconds초를 더 달린 PC. */
  function alone(answers: boolean, seconds: number) {
    const pc = new Pc({ auto: true }), { session } = pc;
    const go = (s: number, news: boolean): void => {
      for (const end = session.ticks + s * 120; session.ticks < end; ) {
        pc.drive(session.ticks + 8, 8);
        if (news) pc.receive(1, [sample(session.ticks, pc.car, session.race.entrants[0]!.progress.distance + 40)]);
      }
    };
    go(20, true);
    pc.answers = answers;
    expect([session.order.rankOf(0), session.offline, pc.pings]).toEqual([2, false, 0]);
    go(seconds, false);
    return { pc, session, go };
  }

  it('둘이 하는 판에서 친구만 조용해졌으면(내 연결은 산 채) 앞지른 것이 순위에 나온다', () => {
    const { pc, session } = alone(true, 12); // 10초까지는 친구도 제 PC에서 계속 달린다고 본다(RoomOrder)
    expect(session.order.rankOf(0)).toBe(1);
    expect(session.offline).toBe(false);
    expect(pc.pings).toBe(1); // 조용해질 때마다 한 번만 묻는다
  });

  it('물어도 답이 없으면 내 쪽이 끊긴 것이다: 순위를 세워 두고, 1초 뒤부터 끊겼다고 보인다', () => {
    const { pc, session, go } = alone(false, 2.5);
    expect([session.order.rankOf(0), session.offline]).toEqual([2, false]); // 답을 기다리는 동안 깜빡이지 않는다
    go(8, false);
    expect([session.order.rankOf(0), session.offline, pc.pings]).toEqual([2, true, 1]);
    // 무엇이든 오면 풀린다
    pc.heardAt = pc.now;
    go(2, false);
    expect([session.order.rankOf(0), session.offline]).toEqual([1, false]);
    // 친구가 돌아왔다 다시 조용해지면 새로 묻는다
    go(1, true);
    go(3, false);
    expect(pc.pings).toBe(2);
  });

  it('연결이 끊긴 것을 알면 친구의 소식과 상관없이 바로 끊긴 것이다', () => {
    const { pc, session, go } = alone(true, 0);
    pc.state = { ...pc.state, link: cut };
    go(0.2, true);
    expect(session.offline).toBe(true);
    pc.state = { ...pc.state, link: { at: 'on' } };
    go(0.2, true);
    expect(session.offline).toBe(false);
  });

  it('기다릴 친구가 없으면(완주 · 멈춤 · 끊김 · 나감) 조용해도 내 쪽을 의심하지 않는다', () => {
    const quiet: ((pc: Pc) => void)[] = [
      (pc) => pc.room({}, [1, { ms: 19_000 }]),
      (pc) => pc.room({}, [1, { out: true }]),
      (pc) => pc.room({ seats: pc.state.room!.seats.map((s, i) => ({ ...s, away: i === 1 ? 'loading' as const : null })) }),
      (pc) => pc.room({ seats: pc.state.room!.seats.map((s, i) => ({ ...s, lost: i === 1 })) }),
    ];
    for (const change of quiet) {
      const { pc, session, go } = alone(false, 0);
      change(pc);
      go(5, false);
      expect([session.offline, pc.pings]).toEqual([false, 0]);
    }
  });

  it('내 인터넷이 끊기면 순위와 시간 차가 끊기기 직전에 멈춘다: 서 버린 친구들을 앞질러 1위가 되지 않는다', () => {
    // 끊김을 바로 알았을 때와, 소켓이 말없이 죽어 아직 모를 때
    for (const link of [cut, { at: 'on' } as const]) {
      const { pc, session, go, passed } = third();
      const gaps = [0, 1].map((i) => session.order.apartMs(i));
      pc.state = { ...pc.state, link };
      pc.answers = false;
      go(15, null, null);
      expect(session.order.order).toEqual([1, 0, 2]);
      expect(session.order.rankOf(2)).toBe(3);
      [0, 1].forEach((i) => expect(session.order.apartMs(i)).toBeCloseTo(gaps[i]!, -2));
      expect(passed).toEqual([]);
    }
  });

  it('다시 이어지면 친구들의 소식이 다 닿은 뒤부터 견준다. 끝내 오지 않는 사람은 1초만 기다린다', () => {
    const { pc, session, go, friends, passed } = third();
    pc.state = { ...pc.state, link: cut };
    go(15, null, null);
    pc.state = { ...pc.state, link: { at: 'on' } };
    go(0.2, null, null);
    expect(session.order.order).toEqual([1, 0, 2]);
    go(0.4, null, 90); // 한 사람의 소식만 먼저
    expect(session.order.order).toEqual([1, 0, 2]);
    friends(95, 90);
    go(0.2, 95, 90);
    expect(session.order.order).toEqual([0, 1, 2]);
    expect(passed).toEqual([]);

    const late = third();
    late.pc.state = { ...late.pc.state, link: cut };
    late.go(15, null, null);
    late.pc.state = { ...late.pc.state, link: { at: 'on' } };
    late.go(2, null, 90);
    expect(late.session.order.order).toEqual([1, 2, 0]);
  });

  it('끊긴 것이 친구라고 방이 알리면 세우지 않는다', () => {
    const { pc, session, go } = third();
    pc.room({ seats: pc.state.room!.seats.map((s, i) => ({ ...s, lost: i < 2 })) });
    go(15, null, null);
    expect(session.order.order[0]).toBe(2);
  });

  it('방이 다른 판으로 넘어갔으면 보고도 자세도 보내지 않고, 그 판의 자세를 받지 않는다', () => {
    const pc = new Pc({ auto: true });
    pc.drive(240);
    const poses = pc.poses.length, { lastTick } = pc.session.runners[1]!.log;
    pc.room({ race: { ...pc.race, goAt: GO + 60_000 } });
    pc.receive(1, [sample(240, pc.car, 60)]);
    pc.drive(480);
    pc.session.stop();
    expect([pc.poses.length, pc.sent.length, pc.session.runners[1]!.log.lastTick]).toEqual([poses, 0, lastTick]);
  });

  it('서버 시각을 모르는 동안에는 자세를 받지 않고 기다린다', () => {
    const pc = new Pc();
    pc.now = -Infinity;
    pc.receive(1, [sample(8, pc.car, 1)]);
    expect(pc.session.update(gas)).toMatchObject({ steps: 0, idle: false });
    expect([pc.session.race.lightsOn, pc.session.drawTick, pc.session.runners[1]!.log.lastTick]).toEqual([0, 0, 0]);
  });

  it('끊긴 동안에도 계속 달리고, 이어지면 그때부터 자세를 보낸다', () => {
    const pc = new Pc();
    pc.drive(240, 2, gas);
    pc.open = false;
    pc.drive(480, 2, gas);
    pc.open = true;
    pc.drive(600, 2, gas);
    expect(pc.session.ticks).toBe(600);
    const ticks = pc.samples.map((s) => s.tick);
    expect(ticks.filter((t) => t > 240 && t <= 472)).toEqual([]);
    expect(ticks.filter((t) => t > 480).length).toBe(15);
  });

  it('버리면 더 받지 않는다', () => {
    const pc = new Pc();
    pc.drive(8);
    pc.session.dispose();
    pc.receive(1, [sample(8, pc.car, 1)]);
    expect(pc.session.runners[1]!.log.lastTick).toBe(0);
  });
});
