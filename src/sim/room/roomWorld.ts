import { coolDown } from '../ai/coolDown';
import type { AiDriver } from '../ai/driver';
import { purePursuitSteer } from '../ai/purePursuit';
import { SLIP_DRAG, SLIP_NITRO, stepAi, type AiCar } from '../ai/stepAi';
import { createContact, resolveCarPair, resolveWalls, type Contact } from '../collision/collision';
import { DMath } from '../math/detMath';
import { RaceProgress } from '../race/progress';
import { slipstreamFactor } from '../race/slipstream';
import { SIM_HZ, SIM_STEP } from '../step';
import type { Track } from '../track/track';
import { emptyInput, type Assists } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { copyNumbers, copyState } from './copyState';
import { KEY, press } from './keys';

/** 사람 하나의 한 틱: 조작 장부에서 읽은 것. */
export interface Turn {
  /** 누르고 있는 키(keys.ts). */
  keys: number;
  /** 더할 부스트(1/255). */
  boost: number;
  /** 트랙 복귀. */
  recover: boolean;
  /** 이 틱부터 달리지 않는다(결승 확정 · 포기 · 마감). */
  end: boolean;
  /** 조작이 늦었다: 이 틱에는 남과 부딪히지 않는다. */
  late: boolean;
  /** 조작을 모른다: 누르던 가속만 남기고 길을 따라간다고 짐작한다. */
  lost: boolean;
  assists: Assists;
}

export interface WorldRules {
  track: Track;
  startS: number;
  laps: number;
  gripScale: number;
  /** 사람끼리 부딪히는가. 아니어도 AI와는 부딪힌다. */
  bump: boolean;
}

/** 이 틱에 부딪힌 것(흔들림 · 소리 · 불꽃). contact와 cars(그 틱의 차)는 다음 것이 덮어쓴다. */
export interface WorldEvents {
  pair(a: number, b: number, impulse: number, contact: Contact, tick: number, cars: readonly Vehicle[]): void;
  wall(car: number, impulse: number, contact: Contact): void;
}

/** 복귀한 차가 지나가는 동안(틱, 3초). */
const RECOVERED = 3 * SIM_HZ;
/** 이만큼(틱, 3초) 넘게 이 빠르기(m/s) 아래로 있으면 지나간다. */
const STILL = 3 * SIM_HZ, STILL_SPEED = 3;
/** 역주행하거나 서 있던 차가 풀린 뒤에도 더 지나가는 동안(틱, 0.25초). */
const TAIL = 0.25 * SIM_HZ;
/** 겹쳤던 두 차는 이만큼(m) 떨어져야 다시 부딪힌다. */
export const APART = 0.05;

/**
 * 친구 방의 레이스 하나: 사람과 AI의 차 모두(앞쪽이 사람). 한 틱이 turns와 지금 모습만으로 정해진다 → 조작이 같으면 모든 PC에서 비트까지 같다.
 * 이 PC에만 있는 것(화면 · 프레임 시간)을 하나라도 넣으면 그 순간부터 PC마다 갈린다.
 */
export class RoomWorld {
  tick = 0;
  readonly people: readonly Vehicle[];
  readonly field: readonly AiCar[];
  readonly cars: readonly Vehicle[];
  readonly progress: readonly RaceProgress[];
  /** 결승 기록(ms, 아직이면 null): 틱 안에서 보간한 랩의 합. */
  readonly ms: (number | null)[];
  /** 지금 남과 부딪히지 않는 차. */
  readonly through: boolean[];
  private readonly total: number[];
  private readonly ended: boolean[];
  /** 이 틱까지 지나간다. */
  private readonly hold: number[];
  /** 서 있던 틱. */
  private readonly still: number[];
  /** 겹친 채 풀린 쌍(a × 대수 + b): 떨어질 때까지 지나간다. */
  private readonly stuck: Uint8Array;
  readonly rules: WorldRules;
  private readonly input = emptyInput();
  private readonly contact = createContact();
  private readonly solid: Vehicle[] = [];
  private readonly solidAi: Vehicle[] = [];

  /** 차는 출발 자리에 세워 둔 것. */
  constructor(people: readonly Vehicle[], field: readonly AiCar[], rules: WorldRules) {
    this.people = people;
    this.field = field.map(({ vehicle, ai, input }) => ({ vehicle, ai, input })); // Rival.vehicle은 화면에 그리는 몸으로 바뀐다
    this.rules = rules;
    this.cars = [...people, ...field.map((f) => f.vehicle)];
    const all = <T>(v: T): T[] => this.cars.map(() => v);
    this.ms = all<number | null>(null);
    this.through = all(false);
    this.total = all(0);
    this.ended = all(false);
    this.hold = all(0);
    this.still = all(0);
    this.stuck = new Uint8Array(this.cars.length * this.cars.length);
    this.progress = this.cars.map((v) => {
      const p = new RaceProgress(rules.track.length, rules.startS);
      p.reset(v.q.s);
      return p;
    });
  }

  /** 달리지 않는 차(결승 · 그만둠). */
  done(i: number): boolean {
    return this.ended[i]! || this.ms[i] !== null;
  }

  step(turns: readonly Turn[], on?: WorldEvents): void {
    const { people, field, solid, contact, rules: { track, gripScale } } = this;
    people.forEach((v, i) => this.begin(v, i, turns[i]!));
    this.setThrough(turns);
    people.forEach((v, i) => this.drive(v, i, turns[i]!));
    stepAi(field, solid, track, gripScale, contact);
    this.collide(on);
    people.forEach((v, i) => {
      const impulse = resolveWalls(v, track, contact);
      on?.wall(i, impulse, contact);
    });
    this.tick++;
    this.count();
  }

  private begin(v: Vehicle, i: number, { recover, boost, end }: Turn): void {
    if (this.done(i)) return;
    if (recover) {
      v.recover(this.rules.track);
      this.hold[i] = this.tick + RECOVERED;
    }
    if (boost > 0) v.nitro = Math.min(1, v.nitro + boost / 255);
    if (end) this.ended[i] = true;
  }

  private setThrough(turns: readonly Turn[]): void {
    const { cars, people, progress, hold, still, through, solid, solidAi, tick } = this;
    solid.length = solidAi.length = 0;
    cars.forEach((v, i) => {
      if (progress[i]!.wrongWay || still[i]! >= STILL) hold[i] = Math.max(hold[i]!, tick + TAIL);
      through[i] = tick < hold[i]! || this.done(i) || (turns[i]?.late ?? false);
      if (through[i]) return;
      solid.push(v);
      if (i >= people.length) solidAi.push(v);
    });
  }

  private drive(v: Vehicle, i: number, { keys, lost, assists }: Turn): void {
    const { input, rules: { track, gripScale, bump } } = this;
    const slip = this.through[i] ? 0 : slipstreamFactor(v, bump ? this.solid : this.solidAi);
    if (this.done(i)) coolDown(v, track, input);
    else if (!lost) press(keys, input);
    else {
      press(keys & KEY.gas, input);
      input.steerMode = 'direct';
      input.steer = purePursuitSteer(v, track, Math.max(10, v.speed * 0.6), 0);
    }
    v.step(SIM_STEP, input, { track, gripScale, assists, dragScale: 1 - SLIP_DRAG * slip });
    v.nitro = Math.min(1, v.nitro + slip * SIM_STEP * SLIP_NITRO);
  }

  private collide(on: WorldEvents | undefined): void {
    const { cars, people, through, stuck, contact, rules: { bump } } = this, n = cars.length;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
      if (!bump && b < people.length) continue;
      const pair = a * n + b;
      if (through[a] || through[b]) stuck[pair] = 1;
      else if (stuck[pair] && gapOf(cars[a]!, cars[b]!) > APART) stuck[pair] = 0;
      if (stuck[pair]) continue;
      const impulse = resolveCarPair(cars[a]!, cars[b]!, contact);
      if (impulse > 0) on?.pair(a, b, impulse, contact, this.tick, cars);
    }
  }

  private count(): void {
    const { cars, progress, still, total, ms, rules: { laps } } = this;
    cars.forEach((v, i) => {
      const p = progress[i]!;
      p.update(v.q.s, SIM_STEP);
      still[i] = Math.abs(v.speed) < STILL_SPEED ? still[i]! + 1 : 0;
      if (!p.lapDone || this.done(i)) return;
      total[i]! += p.lastLapMs!;
      if (p.lapsDone >= laps) ms[i] = total[i]!;
    });
  }

  /** 이 둘이 지금 서로 부딪히는가(화면의 모습). */
  touches(a: number, b: number): boolean {
    const { cars, people, through, stuck, rules: { bump } } = this, lo = Math.min(a, b), hi = Math.max(a, b);
    return !through[a] && !through[b] && !stuck[lo * cars.length + hi] && (bump || hi >= people.length);
  }

  /** 지금 모습 그대로의 사본: 따로 달려도 원본과 같은 길을 간다. */
  copy(): RoomWorld {
    const twin = (v: Vehicle): Vehicle => new Vehicle(v.params);
    const world = new RoomWorld(this.people.map(twin), this.field.map(({ vehicle, ai }) => {
      const car = twin(vehicle);
      return { vehicle: car, ai: Object.assign(Object.create(Object.getPrototypeOf(ai) as object) as AiDriver, ai, { vehicle: car }), input: emptyInput() };
    }), this.rules);
    world.take(this);
    return world;
  }

  /** 같은 판의 다른 사본에서 모습을 옮겨 온다. */
  take(from: RoomWorld): void {
    this.tick = from.tick;
    from.cars.forEach((v, i) => {
      copyState(v, this.cars[i]!);
      copyState(from.progress[i]!, this.progress[i]!);
    });
    from.field.forEach(({ ai }, i) => copyNumbers(ai, this.field[i]!.ai));
    for (const key of ['ms', 'through', 'total', 'ended', 'hold', 'still'] as const) Object.assign(this[key], from[key]);
    this.stuck.set(from.stuck);
  }

  /** 이 차가 다시 부딪히는 틱(지금 모습으로 아는 만큼, 끝까지 지나가면 끝없음). 조작이 늦은 것은 넣지 않는다. */
  freeAt(i: number): number {
    return this.done(i) ? Infinity : this.hold[i]!;
  }

  /** 차 한 대의 지문(32비트 FNV-1a). 모두의 조작이 같으면 어느 PC에서나 같다. */
  print(i: number): number {
    const v = this.cars[i]!, p = this.progress[i]!;
    return hash([v.x, v.y, v.z, v.yaw, v.vx, v.vz, v.yawRate, v.nitro, v.rpm, p.distance, p.lapsDone, p.lapTimeMs, this.ms[i] ?? -1, this.hold[i]!, this.still[i]!]);
  }

  /** 판 전체의 지문. */
  printAll(): number {
    return hash([this.tick, ...this.cars.map((_, i) => this.print(i)), ...this.stuck]);
  }
}

function hash(values: readonly number[]): number {
  let h = 0x811c9dc5;
  for (const byte of new Uint8Array(new Float64Array(values).buffer)) h = Math.imul(h ^ byte, 0x01000193);
  return h >>> 0;
}

const SA = { sin: 0, cos: 0 }, SB = { sin: 0, cos: 0 };

/** 두 차 사이의 틈(m, 겹쳐 있으면 0 아래). 상자끼리의 분리축 넷 가운데 가장 넓은 것. */
export function gapOf(a: Vehicle, b: Vehicle): number {
  DMath.sincos(a.yaw, SA);
  DMath.sincos(b.yaw, SB);
  const dx = b.x - a.x, dz = b.z - a.z;
  let gap = -Infinity;
  for (const { sin, cos } of [SA, SB]) for (const [x, z] of [[sin, cos], [cos, -sin]] as const) gap = Math.max(gap, Math.abs(dx * x + dz * z) - reach(a, SA, x, z) - reach(b, SB, x, z));
  return gap;
}

const reach = ({ params: { halfLength, halfWidth } }: Vehicle, { sin, cos }: typeof SA, x: number, z: number): number =>
  Math.abs(halfLength * (sin * x + cos * z)) + Math.abs(halfWidth * (cos * x - sin * z));
