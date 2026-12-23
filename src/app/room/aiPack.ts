import { clamp } from '../../core/math';
import { roundEntry, type AiEntry } from '../../online/room/aiEntry';
import { SIM_STEP } from '../../sim/step';
import type { Track } from '../../sim/track/track';
import { Vehicle } from '../../sim/vehicle/vehicle';
import type { PackRivals } from '../carPack';
import { copyState } from './aiRun';
import type { AiRewind } from './aiRewind';

const HZ = 1 / SIM_STEP;
/** 닿은 채 문지르는 동안에는 이만큼(틱, 0.05초)씩 묶어 한 줄로 적는다. */
const HOLD = 0.05 * HZ;
/** 내 자리를 AI에게 알리는 주기(틱, 0.2초)와, 그럴 만한 AI가 있는 곳: 내 뒤(m)부터 바로 앞(m)까지. */
const SIGHT_EVERY = 0.2 * HZ, BEHIND = 120, BESIDE = 10;
/** 되감아 자리가 달라진 AI를 화면에서 새 자리까지 잇는 시간(초). 이보다 멀면(m) 잇지 않고 바로 옮긴다. */
const EASE = 0.2, FAR = 12;
/** 내 차가 한 틱에 달린 것보다 이만큼(m) 더 옮겨졌으면 트랙 복귀다. */
const JUMP = 1.5;

/** 한 축의 어긋남이 남은 시간(초) 동안 매끄럽게 0이 되는 길(3차식). */
class Ease {
  x = 0;
  private v = 0;
  private left = 0;

  add(dx: number): void {
    this.x += dx;
    this.left = EASE;
  }
  clear(): void {
    this.x = this.v = this.left = 0;
  }
  step(t: number): void {
    if (this.left <= t) return this.clear();
    const u = t / this.left, e = this.x, p = this.v * this.left;
    this.x = e * (1 - u * u * (3 - 2 * u)) + p * u * (1 - u) * (1 - u);
    this.v = (6 * e * u * (u - 1) + p * (1 - u) * (1 - 3 * u)) / this.left;
    this.left -= t;
  }
}

const NONE = { x: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0 };

/** AI 한 대의 화면 쪽 사정. */
class Skin {
  /** 되감기 전 자리와의 차이. */
  readonly x = new Ease();
  readonly z = new Ease();
  readonly yaw = new Ease();
  /** 아직 장부에 적지 않은, 나에게 밀린 몫. */
  readonly pend = { ...NONE };
  wroteAt = -Infinity;
  /** 놓은 그대로의 모습. 달라져 있으면 부딪힌 것이다. */
  readonly put = { x: 0, z: 0, vx: 0, vz: 0, yawRate: 0 };
  /** 한 번에 옮겨져 내 차와 겹쳤다: 떨어질 때까지 서로 통과한다. 한 틱에 밀어내면 두 차가 튄다. */
  through = false;
}

/**
 * 내 화면의 AI: 모두에게 같은 판(AiRewind)의 차를 그대로 놓은 몸. 내 차와는 이 몸이 부딪히고, AI가 밀린 만큼은 장부에 적혀 모두의 판에 들어간다.
 * AI끼리의 충돌은 판 안에서 이미 풀었다.
 */
export class AiPack implements PackRivals {
  readonly cars: readonly Vehicle[];
  /** 내 차가 AI와 부딪히는가. 달리지 않으면(밀린 틱을 따라잡는 중 · 그만둠) 서로 통과한다. */
  solid = true;
  private readonly play: AiRewind;
  private readonly track: Track;
  private readonly write: (entry: AiEntry) => void;
  private readonly skins: readonly Skin[];
  private readonly seen = { x: NaN, z: 0 };

  /** write = 내가 적은 줄(이미 판에 넣었다). 방에 알린다. */
  constructor(play: AiRewind, track: Track, me: number, write: (entry: AiEntry) => void) {
    this.play = play;
    this.track = track;
    this.write = (entry) => {
      const line = roundEntry(entry);
      play.add({ ...line, runner: me });
      write(line);
    };
    this.skins = play.run.cars.map(() => new Skin());
    this.cars = play.run.cars.map((v) => new Vehicle(v.params));
    this.place();
  }

  /** CarPack이 내 차를 한 틱 움직인 뒤에 부른다. */
  step(_dt: number, all: readonly Vehicle[]): void {
    this.advance(all[0]);
  }

  advance(me?: Vehicle): void {
    this.play.advance();
    for (const { x, z, yaw, pend } of this.skins) {
      for (const a of [x, z, yaw]) a.step(SIM_STEP);
      pend.x += pend.vx * SIM_STEP;
      pend.z += pend.vz * SIM_STEP;
      pend.yaw += pend.yawRate * SIM_STEP;
    }
    this.place();
    if (me) this.mindOverlap(me);
  }

  touches(a: number, b: number): boolean {
    return a === 0 && this.solid && !this.skins[b - 1]!.through;
  }

  /** 틱의 끝(충돌을 다 푼 뒤): 내가 민 것을 장부에 적고, 뒤따르는 AI가 있으면 내 자리도 적는다. */
  settle(me: Vehicle): void {
    const { tick } = this.play;
    this.cars.forEach((body, ai) => {
      const s = this.skins[ai]!, { put, pend } = s;
      pend.x += body.x - put.x;
      pend.z += body.z - put.z;
      pend.vx += body.vx - put.vx;
      pend.vz += body.vz - put.vz;
      pend.yawRate += body.yawRate - put.yawRate;
      if (tick - s.wroteAt < HOLD || !Object.values(pend).some((v) => v !== 0)) return;
      this.write({ tick, ai, ...pend });
      Object.assign(pend, NONE);
      s.wroteAt = tick;
    });
    if (this.solid && tick % SIGHT_EVERY === 0 && this.followed(me)) this.write({ tick, ai: null, x: me.x, y: me.y, z: me.z, yaw: me.yaw, speed: me.speed });
    this.place();
  }

  /** 내 차를 AI에게서 뗀다(판이 닫혔거나 그만두었다): 더 적을 곳이 없으니 서로 통과하고, 아직 적지 않은 몫은 버린다. */
  letGo(): void {
    this.solid = false;
    for (const { pend } of this.skins) Object.assign(pend, NONE);
  }

  /** 되감기: 장부가 바뀐 뒤 프레임마다 한 번. 화면의 몸은 새 자리로 짧게 이어 가고, 가는 길에 내 차가 있으면 여느 때처럼 부딪힌다. */
  rewind(budget: number, me: Vehicle): void {
    const before = this.play.run.cars.map(({ x, z, yaw }) => ({ x, z, yaw }));
    if (!this.play.settle(budget)) return;
    this.play.run.cars.forEach((v, i) => {
      const b = before[i]!, s = this.skins[i]!, dx = b.x - v.x, dz = b.z - v.z, dyaw = b.yaw - v.yaw;
      if (dx === 0 && dz === 0 && dyaw === 0) return;
      if (Math.hypot(s.x.x + dx, s.z.x + dz) > FAR) {
        for (const a of [s.x, s.z, s.yaw]) a.clear();
        if (overlap(me, v) > 0) s.through = true;
      } else {
        s.x.add(dx);
        s.z.add(dz);
        s.yaw.add(dyaw);
      }
    });
    this.place();
  }

  private place(): void {
    this.play.run.cars.forEach((v, i) => {
      const body = this.cars[i]!, { x, z, yaw, pend, put } = this.skins[i]!;
      copyState(v, body);
      body.x += x.x + pend.x;
      body.z += z.x + pend.z;
      body.yaw += yaw.x + pend.yaw;
      body.vx += pend.vx;
      body.vz += pend.vz;
      body.yawRate += pend.yawRate;
      Object.assign(put, { x: body.x, z: body.z, vx: body.vx, vz: body.vz, yawRate: body.yawRate });
    });
  }

  private mindOverlap(me: Vehicle): void {
    const { seen } = this, jumped = Math.hypot(me.x - seen.x, me.z - seen.z) > JUMP + Math.hypot(me.vx, me.vz) * SIM_STEP;
    Object.assign(seen, { x: me.x, z: me.z });
    this.cars.forEach((body, i) => {
      const s = this.skins[i]!;
      if (jumped && overlap(me, body) > 0) s.through = true;
      else if (s.through && overlap(me, body) <= 0) s.through = false;
    });
  }

  private followed(me: Vehicle): boolean {
    const L = this.track.length;
    return this.cars.some(({ q }) => {
      const d = ((me.q.s - q.s + 1.5 * L) % L) - L / 2;
      return d > -BESIDE && d < BEHIND;
    });
  }
}

/** 두 차가 겹친 깊이(m, 떨어져 있으면 0 이하). b의 방향으로 잰 어림이다. */
function overlap(a: Vehicle, b: Vehicle): number {
  const sin = Math.sin(b.yaw), cos = Math.cos(b.yaw), dx = a.x - b.x, dz = a.z - b.z, t = a.yaw - b.yaw, s = Math.abs(Math.sin(t)), c = Math.abs(Math.cos(t));
  const p = a.params, q = b.params;
  const along = p.halfLength * c + p.halfWidth * s + q.halfLength - Math.abs(dx * sin + dz * cos);
  const side = p.halfLength * s + p.halfWidth * c + q.halfWidth - Math.abs(dx * cos - dz * sin);
  return clamp(Math.min(along, side), -1, 10);
}
