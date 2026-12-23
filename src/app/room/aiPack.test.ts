import { beforeEach, describe, expect, it } from 'vitest';
import { carById } from '../../data/cars';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import type { AiEntry, AiHit } from '../../online/room/aiEntry';
import { SIM_STEP } from '../../sim/step';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput, FULL_ASSISTS } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { CarPack } from '../carPack';
import { AiPack } from './aiPack';
import { AiRewind } from './aiRewind';
import { aiField, aiState } from './aiTestKit';

/** 내 화면의 AI: 박으면 그 자리에서 밀리고, 밀린 채로 달린다. 되감아 달라진 자리는 짧게 이어 그린다. */

const PARAMS = calibrate(carById('porsche-911-gt3-rs')!);
const CRUISE = 600;

/** AI count대가 5초 달린 곳에 내 차를 함께 둔다. */
class Scene {
  readonly field;
  readonly play: AiRewind;
  readonly pack: AiPack;
  readonly me = new Vehicle(PARAMS);
  readonly wrote: AiEntry[] = [];
  readonly cars = new CarPack();
  private readonly input = emptyInput();

  constructor(count = 1) {
    this.field = aiField(COAST_CIRCUIT, count);
    this.play = new AiRewind(this.field.run, this.field.track, [PARAMS, PARAMS]);
    this.pack = new AiPack(this.play, this.field.track, 0, (e) => this.wrote.push(e));
    this.me.placeAt(this.field.track, 3000, 0);
    this.cars.reset(this.me, this.pack.cars);
    this.run(CRUISE);
  }
  get ai(): Vehicle {
    return this.pack.cars[0]!;
  }
  /** 내 차를 AI에서 along m 앞(음수면 뒤) · side m 옆에 그 빠르기로 세운다. */
  put(along: number, side = 0, speed = this.ai.speed): void {
    this.me.placeAt(this.field.track, this.ai.q.s + along, this.ai.q.lateral + side);
    this.me.setSpeed(speed);
  }
  run(ticks: number, each: () => void = () => {}): void {
    for (let n = 0; n < ticks; n++) {
      this.cars.tick(true, this.input, { track: this.field.track, gripScale: 1, assists: FULL_ASSISTS }, this.pack, () => {});
      this.pack.settle(this.me);
      each();
    }
  }
  get hits(): AiHit[] {
    return this.wrote.filter((e): e is AiHit => e.ai !== null);
  }
}
let s: Scene;
beforeEach(() => void (s = new Scene()));
/** 그려진 AI와 모두의 판에 있는 AI의 거리(m). */
const off = ({ ai, play: { run } }: Scene): number => Math.hypot(ai.x - run.cars[0]!.x, ai.z - run.cars[0]!.z);
/** 아무도 끼어들지 않은 같은 판. */
function untouched(ticks: number): Vehicle {
  const { run } = aiField(COAST_CIRCUIT, 1);
  for (let k = 0; k < ticks; k++) run.tick();
  return run.cars[0]!;
}

describe('AiPack — 들이받기', () => {
  it('박은 그 틱에 둘 다 밀리고 바로 장부에 적는다. 밀린 AI는 제자리로 돌아오지 않는다', () => {
    s.put(-4.9, 0.6, s.ai.speed + 12);
    const [mine, its] = [s.me.speed, s.ai.speed];
    let at = 0;
    s.run(60, () => (at ||= s.hits.length && s.play.tick));
    expect(s.hits[0]!.tick).toBe(at);
    expect(s.me.speed).toBeLessThan(mine - 2);
    expect(s.hits.reduce((v, h) => v + Math.hypot(h.vx, h.vz), 0)).toBeGreaterThan(2);
    expect(s.ai.speed).not.toBeCloseTo(its, 0);
    s.me.placeAt(s.field.track, 3000, 0);
    s.run(360);
    const free = untouched(s.play.tick);
    expect(off(s)).toBe(0);
    expect(Math.hypot(s.ai.x - free.x, s.ai.z - free.z)).toBeGreaterThan(1);
  });

  it('적은 줄만 넣은 다른 PC의 AI와 비트까지 같다', () => {
    const other = new AiRewind(aiField(COAST_CIRCUIT, 1).run, s.field.track, [PARAMS, PARAMS]);
    s.wrote.length = 0;
    const from = s.play.tick;
    for (let k = 0; k < from; k++) other.advance();
    s.put(-4.5, 1.2, s.ai.speed + 6);
    s.run(120);
    expect(s.hits.length).toBeGreaterThan(0);
    for (let k = 0; k < 120; k++) other.advance();
    for (const e of s.wrote) other.add({ ...e, runner: 0 });
    other.settle(Infinity);
    expect(aiState(other.run)).toBe(aiState(s.play.run));
  });

  it('닿은 채 문질러도 한 대에 초당 20줄까지만 적고, 묶어 적는 순간에도 AI가 튀지 않는다', () => {
    let hop = 0, was = { x: 0, z: 0, vx: 0, vz: 0 };
    s.put(0, 2.02);
    s.run(120, () => {
      s.me.x -= Math.cos(s.me.yaw) * 0.02; // AI 쪽으로 민다(왼쪽이 +)
      s.me.z += Math.sin(s.me.yaw) * 0.02;
      const { x, z, vx, vz } = s.ai;
      if (was.vx) hop = Math.max(hop, Math.hypot(x - was.x - ((vx + was.vx) / 2) * SIM_STEP, z - was.z - ((vz + was.vz) / 2) * SIM_STEP));
      was = { x, z, vx, vz };
    });
    expect(s.hits.length).toBeGreaterThan(5);
    expect(s.hits.length).toBeLessThanOrEqual(21);
    expect(hop).toBeLessThan(0.1);
  });

  it('달리지 않는 차(밀린 틱을 따라잡는 중 · 그만둠)는 부딪히지도, 제 자리를 알리지도 않는다', () => {
    s.pack.solid = false;
    s.wrote.length = 0;
    s.put(5, 0, 5);
    s.run(60);
    expect(s.wrote).toEqual([]);
  });
});

describe('AiPack — 남이 민 AI', () => {
  const shove = (x: number, ticksAgo: number): void => s.play.add({ tick: s.play.tick - ticksAgo, runner: 1, ai: 0, x, z: 0, yaw: 0.1, vx: 3, vz: 0, yawRate: 0 });

  it('늦게 안 충격은 되감아 넣고, 화면의 차는 0.2초 동안 끊김 없이 새 자리로 간다', () => {
    shove(0.3, 24);
    const before = { ...s.ai };
    s.pack.rewind(240, s.me);
    expect(off(s)).toBeGreaterThan(0.5);
    expect(Math.hypot(s.ai.x - before.x, s.ai.z - before.z)).toBeLessThan(1e-9);
    let hop = 0, { x, z } = s.ai, far = off(s);
    s.run(24, () => {
      const v = s.ai;
      hop = Math.max(hop, Math.hypot(v.x - x - v.vx * SIM_STEP, v.z - z - v.vz * SIM_STEP));
      ({ x, z } = v);
      expect(off(s)).toBeLessThanOrEqual(far + 1e-9);
      far = off(s);
    });
    expect(hop).toBeLessThan(0.1);
    expect(off(s)).toBe(0);
  });

  /** AI를 앞으로 along m 옮긴 충격이 늦게 닿는다. */
  const nudge = (along: number): void => {
    const { tx, tz } = s.ai.q;
    s.play.add({ tick: s.play.tick - 2, runner: 1, ai: 0, x: along * tx, z: along * tz, yaw: 0, vx: 0, vz: 0, yawRate: 0 });
    s.pack.rewind(240, s.me);
  };

  it('가는 길에 내 차가 있으면 튀지 않게 살살 민다', () => {
    s.put(5.5);
    s.run(3, () => s.me.setSpeed(s.ai.speed));
    const { speed } = s.me;
    nudge(3);
    let hop = 0, { x, z } = s.me;
    s.run(60, () => {
      const { me } = s;
      hop = Math.max(hop, Math.hypot(me.x - x - me.vx * SIM_STEP, me.z - z - me.vz * SIM_STEP));
      ({ x, z } = me);
    });
    expect(s.hits.length).toBeGreaterThan(0);
    expect(hop).toBeLessThan(0.15);
    expect(Math.abs(s.me.speed - speed)).toBeLessThan(6);
    expect(((s.me.x - s.ai.x) * s.ai.q.tx + (s.me.z - s.ai.z) * s.ai.q.tz)).toBeGreaterThan(4); // 뚫고 지나가지 않는다
  });

  it('12m 넘게 달라졌으면(오래 끊겼다 돌아왔다) 잇지 않고 바로 옮긴다. 거기 내 차가 있으면 떨어질 때까지 통과하고, 그 뒤로는 다시 부딪힌다', () => {
    s.put(14);
    s.run(3, () => s.me.setSpeed(s.ai.speed));
    nudge(14);
    expect(off(s)).toBe(0);
    s.run(30);
    expect(s.hits).toEqual([]);
    s.put(-12);
    s.run(1);
    s.put(-5.5, 0, s.ai.speed + 12);
    s.run(30);
    expect(s.hits.length).toBeGreaterThan(0);
  });

  it('트랙 복귀로 AI 위에 놓여도 마찬가지다', () => {
    s.put(-60);
    s.run(1);
    s.wrote.length = 0;
    s.put(0.5);
    s.run(20);
    expect(s.hits).toEqual([]);
  });
});

describe('AiPack — 앞의 사람', () => {
  it('뒤따르는 AI가 있을 때만 내 자리를 초당 다섯 번 알린다', () => {
    const sights = (along: number): number => {
      s.wrote.length = 0;
      s.put(along, 6, 0);
      s.run(120, () => s.put(along, 6, 30));
      return s.wrote.filter((e) => e.ai === null).length;
    };
    expect([sights(60), sights(150), sights(-20)]).toEqual([5, 0, 0]);
  });

  it('AI는 앞의 느린 차를 보고 비켜 지나간다. 알리지 않으면 들이받는다', () => {
    const drive = (tell: boolean): { hits: number; past: number } => {
      const one = new Scene();
      one.put(70, 0, 15);
      const { s: s0, lateral } = one.me.q, add = one.play.add.bind(one.play);
      one.play.add = (l) => void ((tell || l.ai !== null) && add(l));
      one.wrote.length = 0;
      let n = 0;
      one.run(600, () => {
        one.me.placeAt(one.field.track, s0 + ++n * 15 * SIM_STEP, lateral);
        one.me.setSpeed(15);
      });
      return { hits: one.hits.length, past: one.ai.q.s - one.me.q.s };
    };
    const told = drive(true);
    expect(told.hits).toBe(0);
    expect(told.past).toBeGreaterThan(10);
    expect(drive(false).hits).toBeGreaterThan(0);
  });
});
