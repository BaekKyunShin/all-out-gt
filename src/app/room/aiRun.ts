import type { AiHit } from '../../online/room/aiEntry';
import type { AiDriver } from '../../sim/ai/driver';
import { createContact, resolveCarPair, resolveWalls } from '../../sim/collision/collision';
import { RaceProgress } from '../../sim/race/progress';
import { slipstreamFactor } from '../../sim/race/slipstream';
import { SIM_STEP } from '../../sim/step';
import type { Track } from '../../sim/track/track';
import { emptyInput, FULL_ASSISTS, type DriverInput } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { SLIP_DRAG } from '../carPack';

/** AI 한 대: 차와 운전자(Rivals가 세운 그대로). */
export interface AiCar {
  readonly vehicle: Vehicle;
  readonly ai: AiDriver;
  readonly input: DriverInput;
}

/**
 * AI의 판 하나. 자리에서 자리로 가는 것이 시드와 넣어 준 것(tick의 people · push)만으로 정해진다 → 같은 것을 같은 틱에 넣으면 모든 PC에서 비트까지 같다.
 * 이 PC에만 있는 것(내 차의 지금 자리)을 하나라도 넣으면 그 순간부터 PC마다 갈린다.
 */
export class AiRun {
  readonly field: readonly AiCar[];
  readonly cars: readonly Vehicle[];
  readonly progress: readonly RaceProgress[];
  /** 결승 기록(ms, 아직이면 null). 사람의 공식 기록처럼 틱 안에서 보간한 랩의 합이다. */
  readonly ms: (number | null)[];
  private readonly total: number[];
  private readonly track: Track;
  private readonly startS: number;
  private readonly laps: number;
  private readonly gripScale: number;
  private readonly contact = createContact();
  /** AI가 보는 차 모두(AI, 그 뒤로 people). */
  private readonly all: Vehicle[] = [];

  constructor(field: readonly AiCar[], track: Track, startS: number, laps: number, gripScale: number) {
    this.field = field.map(({ vehicle, ai, input }) => ({ vehicle, ai, input })); // Rival.vehicle은 화면에 그리는 몸으로 바뀐다
    this.cars = field.map((c) => c.vehicle);
    this.track = track;
    this.startS = startS;
    this.laps = laps;
    this.gripScale = gripScale;
    this.ms = field.map(() => null);
    this.total = field.map(() => 0);
    this.progress = field.map(({ vehicle }) => {
      const p = new RaceProgress(track.length, startS);
      p.reset(vehicle.q.s);
      return p;
    });
  }

  /** 한 틱. 차례는 혼자 하는 레이스(Rivals.step → CarPack)와 같다. people = AI가 보고 비킬 사람의 차(부딪히지는 않는다 — 부딪힌 것은 push로 온다). */
  tick(people: readonly Vehicle[] = NOBODY): void {
    const { field, cars, all, track, gripScale, contact } = this;
    all.length = 0;
    all.push(...cars, ...people);
    for (const { vehicle, ai, input } of field) {
      ai.update(SIM_STEP, all, input);
      vehicle.step(SIM_STEP, input, { track, gripScale, assists: FULL_ASSISTS, dragScale: 1 - SLIP_DRAG * slipstreamFactor(vehicle, all) });
      resolveWalls(vehicle, track, contact);
    }
    for (let a = 0; a < cars.length; a++) for (let b = a + 1; b < cars.length; b++) resolveCarPair(cars[a]!, cars[b]!, contact);
    this.progress.forEach((p, i) => {
      p.update(cars[i]!.q.s, SIM_STEP);
      if (!p.lapDone || this.ms[i] !== null) return;
      this.total[i]! += p.lastLapMs!;
      if (p.lapsDone >= this.laps) this.ms[i] = this.total[i]!;
    });
  }

  /** 사람의 차가 그 AI를 밀었다. */
  push({ ai, x, z, yaw, vx, vz, yawRate }: AiHit): void {
    const v = this.cars[ai];
    if (!v) return;
    v.x += x;
    v.z += z;
    v.yaw += yaw;
    v.vx += vx;
    v.vz += vz;
    v.yawRate += yawRate;
    v.refreshSpeed();
  }

  /** 지금 모습 그대로의 사본: 따로 달려도 원본과 같은 길을 간다. */
  copy(): AiRun {
    const run = new AiRun(this.field.map(({ vehicle, ai }) => {
      const twin = new Vehicle(vehicle.params);
      return { vehicle: twin, ai: Object.assign(Object.create(Object.getPrototypeOf(ai) as object) as AiDriver, ai, { vehicle: twin }), input: emptyInput() };
    }), this.track, this.startS, this.laps, this.gripScale);
    run.take(this);
    return run;
  }

  /** 같은 판의 다른 사본에서 모습을 옮겨 온다. */
  take(from: AiRun): void {
    from.field.forEach(({ vehicle, ai }, i) => {
      const to = this.field[i]!;
      copyState(vehicle, to.vehicle);
      copyNumbers(ai, to.ai);
      copyNumbers(from.progress[i]!, this.progress[i]!);
      this.ms[i] = from.ms[i]!;
      this.total[i] = from.total[i]!;
    });
  }
}

const NOBODY: readonly Vehicle[] = [];

/** 값이 든 칸만 옮긴다. 물체가 든 칸은 사본끼리 함께 쓰거나(트랙 · 주행선) 제 것이다(차). 진행의 섹터 기록도 옮기지 않는다 — AI의 섹터는 아무도 읽지 않는다. */
export function copyNumbers(from: object, to: object): void {
  const a = from as Record<string, unknown>, b = to as Record<string, unknown>;
  for (const key in a) if (typeof a[key] !== 'object') b[key] = a[key];
}

/** 같은 꼴의 두 물체에서 from의 값을 to로 옮긴다(안쪽 물체와 배열까지, 함께 쓰는 것은 그대로). */
export function copyState(from: object, to: object): void {
  const a = from as Record<string, unknown>, b = to as Record<string, unknown>;
  for (const key in a) {
    const v = a[key];
    if (v === b[key]) continue;
    if (typeof v !== 'object' || v === null) b[key] = v;
    else if (ArrayBuffer.isView(v)) (b[key] as Float64Array).set(v as Float64Array);
    else if (Array.isArray(v) && typeof v[0] !== 'object') b[key] = v.slice();
    else copyState(v, b[key] as object);
  }
}
