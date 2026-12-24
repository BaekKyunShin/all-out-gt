import { CARS } from '../../data/cars';
import { SURFACE_GRIP } from '../../data/challenge';
import { DMath } from '../math/detMath';
import { SIM_STEP } from '../step';
import { createContact, resolveWalls } from '../collision/collision';
import { buildTrack, type Track } from '../track/track';
import { calibrate } from './calibrate';
import { flatTrack } from './testTracks';
import { FULL_ASSISTS, emptyInput, type Assists, type DriverInput } from './types';
import { Vehicle } from './vehicle';

/**
 * 「누르는 동안 드리프트」를 재는 도구(시험과 측정 스크립트 docs/plans/2026-12-24-hold-drift/accept.ts가 같이 쓴다 — 게임은 부르지 않는다).
 * 넓은 평지에서 왼쪽으로 꺾으며 달린다. 미끄럼각은 도, + = 꺾은 쪽으로 돌며 뒤가 바깥으로 밀려난 쪽(드리프트 쪽).
 */
const DT = SIM_STEP;
const DEG = Math.PI / 180;
const LEFT = -1;
/** 꺾기 시작하고 이만큼 뒤에 Space를 누른다(초). */
const LEAD_IN = 0.3;

export interface DriftCase {
  id: string;
  kmh: number;
  /** 노면 접지 배수(기본 마름). */
  grip?: number;
  assists?: Assists;
}

let flat: Track | undefined;
const pad = (): Track => (flat ??= flatTrack());

/** 드리프트 쪽 미끄럼각(도). 왼쪽으로 꺾었을 때 뒤가 오른쪽으로 밀려나면 +. */
export const slideDeg = (v: Vehicle): number => -v.bodySlipAngle / DEG;
export const speedKmh = (v: Vehicle): number => DMath.hypot2(v.vx, v.vz) * 3.6;

/** 평지를 시속 kmh로 곧게 달리는 게임 보정 차. */
export function cruising(c: DriftCase): Vehicle {
  const spec = CARS.find((s) => s.id === c.id);
  if (!spec) throw new Error(`없는 차: ${c.id}`);
  const v = new Vehicle(calibrate(spec));
  v.placeAt(pad(), 0);
  v.setSpeed(c.kmh / 3.6);
  return v;
}

/** 같은 조작으로 seconds초 달린다. 스텝마다 each(지난 시간). */
export function drive(v: Vehicle, c: DriftCase, seconds: number, input: Partial<DriverInput>, each?: (t: number) => void): void {
  const inp = { ...emptyInput(), ...input };
  const env = { track: pad(), gripScale: c.grip ?? SURFACE_GRIP.dry, assists: c.assists ?? FULL_ASSISTS };
  const n = Math.round(seconds / DT);
  for (let i = 1; i <= n; i++) {
    v.step(DT, inp, env);
    each?.(i * DT);
  }
}

const TURN: Partial<DriverInput> = { steer: LEFT, throttle: 1 };
const SLIDE: Partial<DriverInput> = { ...TURN, handbrake: true };

/** 꺾어 들어가다 Space를 hold초 누른 직후의 차(손은 아직 떼지 않았다). */
export function sliding(c: DriftCase, hold: number): Vehicle {
  const v = cruising(c);
  drive(v, c, LEAD_IN, TURN);
  drive(v, c, hold, SLIDE);
  return v;
}

/** 드리프트 없이 그냥 돌 때(↑ + 방향키) 가장 커지는 미끄럼각(도, 0 이상). */
export function gripSlideDeg(c: DriftCase, seconds = 4): number {
  const v = cruising(c);
  let hi = 0;
  drive(v, c, seconds, TURN, (t) => {
    if (t > LEAD_IN) hi = Math.max(hi, slideDeg(v));
  });
  return hi;
}

export interface Release {
  /** 떼는 순간의 미끄럼각. */
  from: number;
  /** 미끄럼각이 limit 아래로 내려와 다시 넘지 않게 된 때(초). 끝까지 넘어 있으면 잰 시간. */
  settle: number;
  /** 뗀 뒤 드리프트 쪽 반대로 넘어간 만큼(도, 0 이상). */
  opposite: number;
  /** 뗀 뒤 드리프트 모드였던 시간(초). */
  modeTime: number;
  /** 뗀 뒤 가장 큰 요 각가속도(rad/s²). */
  yawJolt: number;
  /** 떼는 틱 앞뒤로 요 각가속도가 바뀐 폭(rad/s²). */
  yawStep: number;
  /** 뗀 뒤 가장 큰 미끄럼각(절댓값, 도). */
  peak: number;
}

/** Space를 떼고 after 조작으로 seconds초 달리며 풀리는 모습을 잰다. */
export function release(v: Vehicle, c: DriftCase, limit: number, after: Partial<DriverInput> = TURN, seconds = 4): Release {
  const out: Release = { from: slideDeg(v), settle: 0, opposite: 0, modeTime: 0, yawJolt: 0, yawStep: 0, peak: 0 };
  const before = v.yawRate;
  // 떼기 직전 한 틱(누른 채)의 요 각가속도는 알 수 없으므로 부르는 쪽이 마지막 틱을 남겨 둔다: 여기서 한 틱 더 누르고 뗀다.
  drive(v, c, DT, SLIDE);
  const held = (v.yawRate - before) / DT;
  let prev = v.yawRate;
  drive(v, c, seconds, after, (t) => {
    const s = slideDeg(v);
    const acc = (v.yawRate - prev) / DT;
    prev = v.yawRate;
    if (t < DT * 1.5) out.yawStep = Math.abs(acc - held);
    if (s > limit) out.settle = t;
    out.opposite = Math.max(out.opposite, -s);
    out.peak = Math.max(out.peak, Math.abs(s));
    out.yawJolt = Math.max(out.yawJolt, Math.abs(acc));
    if (v.driftMode) out.modeTime += DT;
  });
  return out;
}

export interface Hold {
  /** 첫 0.5초 뒤 가장 작은·가장 큰 미끄럼각(도). */
  lo: number;
  hi: number;
  /** 드리프트 모드가 이어진 시간(초, 켜진 뒤 끊기지 않은). */
  modeTime: number;
  /** 끝날 때 속도(km/h). */
  kmh: number;
}

/** Space·↑·방향키를 모두 누른 채 seconds초. */
export function holdDrift(c: DriftCase, seconds = 3.5): Hold {
  const v = cruising(c);
  drive(v, c, LEAD_IN, TURN);
  const out: Hold = { lo: Infinity, hi: 0, modeTime: 0, kmh: 0 };
  drive(v, c, seconds, SLIDE, (t) => {
    if (t > 0.5) out.lo = Math.min(out.lo, slideDeg(v));
    out.hi = Math.max(out.hi, slideDeg(v));
    out.modeTime = v.driftMode ? out.modeTime + DT : 0;
  });
  out.kmh = speedKmh(v);
  return out;
}

export interface Ninety {
  /** 진행 방향이 90도 꺾일 때까지 처음 방향으로 나간 거리(m). */
  ahead: number;
  /** 그때 속도(km/h)와 걸린 시간(초). */
  kmh: number;
  seconds: number;
}

/** 진행 방향이 90도 꺾일 때까지 달린다. space면 꺾고 LEAD_IN 뒤부터 Space를 누르고 있는다. */
export function ninety(c: DriftCase, space: boolean): Ninety {
  const v = cruising(c);
  const h0 = DMath.atan2(v.vx, v.vz);
  const { sin, cos } = DMath.sincos(h0, { sin: 0, cos: 0 });
  const { x: x0, z: z0 } = v;
  let prev = h0;
  let turned = 0;
  let seconds = 0;
  let ahead = 0;
  while (Math.abs(turned) < Math.PI / 2 && seconds < 12) {
    drive(v, c, DT, space && seconds >= LEAD_IN ? SLIDE : TURN);
    seconds += DT;
    const h = DMath.atan2(v.vx, v.vz);
    let d = h - prev;
    if (d > Math.PI) d -= 2 * Math.PI;
    else if (d < -Math.PI) d += 2 * Math.PI;
    turned += d;
    prev = h;
    ahead = Math.max(ahead, (v.x - x0) * sin + (v.z - z0) * cos);
  }
  return { ahead, kmh: speedKmh(v), seconds };
}

/** 드리프트 없이 오른쪽 → 왼쪽으로 확 꺾을 때(↑ 밟은 채) 가장 큰 요 각가속도(rad/s²) — 자세 제어가 평소에 내는 세기. */
export function gripYawJolt(c: DriftCase): number {
  const v = cruising(c);
  let jolt = 0;
  let prev = v.yawRate;
  const watch = (): void => {
    jolt = Math.max(jolt, Math.abs(v.yawRate - prev) / DT);
    prev = v.yawRate;
  };
  drive(v, c, 1, { steer: -LEFT, throttle: 1 }, watch);
  drive(v, c, 1, TURN, watch);
  drive(v, c, 0.5, { throttle: 1 }, watch);
  return jolt;
}

export interface BrakedTurn {
  /** 진행 방향이 90도 꺾일 때까지 처음 방향으로 나간 거리(m). */
  ahead: number;
  /** 90도 꺾은 뒤 곧게 200m를 더 가속한 데까지 걸린 시간(초). */
  seconds: number;
}

/**
 * 시속 c.kmh로 달려와 ↓로 toKmh까지 줄이고(그 뒤 ↑) 90도를 돈다.
 * how: 'turn' = 처음부터 꺾으며 밟는다 · 'straight' = 곧게 밟은 뒤 꺾는다 · 'drift' = 꺾고 밟는 동안 Space도 · 'driftAll' = 다 돌 때까지 Space도.
 */
export function brakedTurn(c: DriftCase, toKmh: number, how: 'turn' | 'straight' | 'drift' | 'driftAll'): BrakedTurn {
  const v = cruising(c);
  const h0 = DMath.atan2(v.vx, v.vz);
  const { sin, cos } = DMath.sincos(h0, { sin: 0, cos: 0 });
  const { x: x0, z: z0 } = v;
  let [prev, turned, seconds, ahead] = [h0, 0, 0, 0];
  let braking = true;
  while (Math.abs(turned) < Math.PI / 2 && seconds < 15) {
    if (speedKmh(v) <= toKmh) braking = false;
    const steer = how === 'straight' && braking ? 0 : LEFT;
    const handbrake = seconds >= 0.1 && (how === 'driftAll' || (how === 'drift' && braking));
    drive(v, c, DT, { steer, handbrake, throttle: braking ? 0 : 1, brake: braking ? 1 : 0 });
    seconds += DT;
    const h = DMath.atan2(v.vx, v.vz);
    let d = h - prev;
    if (d > Math.PI) d -= 2 * Math.PI;
    else if (d < -Math.PI) d += 2 * Math.PI;
    turned += d;
    prev = h;
    ahead = Math.max(ahead, (v.x - x0) * sin + (v.z - z0) * cos);
  }
  for (let run = 0; run < 200 && seconds < 30; run += (speedKmh(v) / 3.6) * DT) {
    drive(v, c, DT, { throttle: 1 });
    seconds += DT;
  }
  return { ahead, seconds };
}

/** 반지름 radius의 왼쪽 굽이(폭 16m, 벽까지 1m). */
export function bend(radius: number): Track {
  const n = Math.max(48, Math.round(radius));
  const points = Array.from({ length: n }, (_, k) => {
    const { sin, cos } = DMath.sincos((k / n) * Math.PI * 2, { sin: 0, cos: 0 });
    return { x: radius * sin, z: radius * cos };
  });
  return buildTrack({ points, defaultWidth: 16, defaultRunoff: 1, defaultRunoffSurface: 'asphalt' });
}

export interface WallHit {
  /** 처음 벽에 닿은 때(초). 닿지 않으면 -1. */
  at: number;
  /** 닿은 뒤 0.5초 동안 물리 한 틱이 바꾼 요 각속도 가운데 가장 큰 값(rad/s) — 충돌 자체가 준 회전은 빼고. */
  jolt: number;
  /** 닿은 뒤 0.1초부터 가장 큰 요 각속도(rad/s). */
  spin: number;
}

/** 굽이를 바깥벽 쪽으로 out(rad)만큼 틀어 들어가며 꺾는다. Space는 [from, to)초 동안 누른다. seconds초 동안 벽과의 충돌까지 돌린다. */
export function hitWall(c: DriftCase, track: Track, lateral: number, out: number, from: number, to: number, seconds = 3): WallHit {
  const v = cruising(c);
  v.placeAt(track, 0, lateral);
  v.yaw -= out;
  v.setSpeed(c.kmh / 3.6);
  const env = { track, gripScale: c.grip ?? SURFACE_GRIP.dry, assists: c.assists ?? FULL_ASSISTS };
  const contact = createContact();
  const res: WallHit = { at: -1, jolt: 0, spin: 0 };
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const t = i * DT;
    const before = v.yawRate;
    v.step(DT, { ...emptyInput(), ...TURN, handbrake: t >= from && t < to }, env);
    if (res.at >= 0 && t - res.at <= 0.5) res.jolt = Math.max(res.jolt, Math.abs(v.yawRate - before));
    if (res.at >= 0 && t - res.at >= 0.1) res.spin = Math.max(res.spin, Math.abs(v.yawRate));
    if (resolveWalls(v, track, contact) > 0 && res.at < 0) res.at = t;
  }
  return res;
}
