import { DMath } from '../math/detMath';

export interface EngineSpec {
  electric: boolean;
  cylinders: number;
  idleRpm: number;
  redlineRpm: number;
  peakTorqueRpm: number;
  peakPowerRpm: number;
  turbo: boolean;
}

/**
 * 정규화 토크 곡선(최대 토크 = 1).
 * 최대 토크 rpm까지 상승 → (터보는 평탄 구간) → 이차 감소. 감소 계수는 출력이 정확히
 * peakPowerRpm에서 최대가 되도록 정한다: d(T·rpm)/drpm = 0.
 */
export function torqueShape(rpm: number, e: EngineSpec): number {
  if (e.electric) {
    const r = Math.max(rpm, 1);
    return r <= e.peakTorqueRpm ? 1 : e.peakTorqueRpm / r;
  }
  const r = Math.max(rpm, e.idleRpm);
  const rt = e.peakTorqueRpm;
  if (r <= rt) {
    const low = e.turbo ? 0.35 : 0.5;
    const u = (r - e.idleRpm) / Math.max(1, rt - e.idleRpm);
    return low + (1 - low) * (1 - (1 - u) * (1 - u));
  }
  const plateau = e.turbo ? 0.55 : 0;
  const r0 = rt + plateau * (e.peakPowerRpm - rt);
  if (r <= r0) return 1;
  const span = Math.max(1, e.peakPowerRpm - r0);
  const k = 1 / (1 + (2 * e.peakPowerRpm) / span);
  const w = (r - r0) / span;
  return Math.max(0.05, 1 - k * w * w);
}

/** 기어별 레드라인 도달 속도(m/s). 1단 = topSpeed × firstFraction, 이후 등비. */
export function gearRedlineSpeeds(gears: number, topSpeed: number, firstFraction: number): number[] {
  if (gears <= 1) return [topSpeed];
  const first = topSpeed * firstFraction;
  const ratio = topSpeed / first;
  return Array.from({ length: gears }, (_, i) => first * DMath.pow(ratio, i / (gears - 1)));
}

/** 기어 상태. gear: -1 = 후진, 1..n = 전진. */
export class Gearbox {
  gear = 1;
  private shiftTimer = 0;
  private cooldown = 0;
  readonly speeds: readonly number[];
  readonly redline: number;
  readonly idle: number;
  readonly shiftTime: number;

  constructor(speeds: readonly number[], redline: number, idle: number, shiftTime: number) {
    this.speeds = speeds;
    this.redline = redline;
    this.idle = idle;
    this.shiftTime = shiftTime;
  }

  get count(): number {
    return this.speeds.length;
  }

  get shifting(): boolean {
    return this.shiftTimer > 0;
  }

  /** 새 기어박스와 같은 상태로(1단, 변속 중 아님). 차를 다시 놓을 때 쓴다. */
  reset(): void {
    this.gear = 1;
    this.shiftTimer = 0;
    this.cooldown = 0;
  }

  /** 클러치가 붙어 있을 때 바퀴 속도로 정해지는 엔진 rpm. 후진은 1단 비율. */
  rpmAt(speed: number, gear = this.gear): number {
    const g = gear < 1 ? 0 : gear - 1;
    return (Math.abs(speed) / this.speeds[g]!) * this.redline;
  }

  /** 엔진 각속도(rad/s) ÷ 차속(m/s) = 바퀴 구동력 환산 계수(× 토크 = 힘). */
  forcePerTorque(gear = this.gear): number {
    const g = gear < 1 ? 0 : gear - 1;
    return (this.redline * Math.PI) / 30 / this.speeds[g]!;
  }

  /** 변속 진행 시간만 흘려보낸다(수동 변속 모드). */
  tick(dt: number): void {
    if (this.shiftTimer > 0) this.shiftTimer -= dt;
    this.cooldown -= dt;
  }

  updateAuto(speed: number, throttle: number, dt: number): void {
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      return;
    }
    this.cooldown -= dt;
    if (this.gear < 1) return;
    const rpm = this.rpmAt(speed);
    if (rpm >= this.redline * 0.965 && this.gear < this.count) {
      this.shift(1);
      return;
    }
    if (this.gear > 1 && this.cooldown <= 0) {
      const low = throttle > 0.5 ? 0.6 : 0.42;
      if (rpm < this.redline * low && this.rpmAt(speed, this.gear - 1) < this.redline * 0.9) this.shift(-1);
    }
  }

  shiftUp(): void {
    if (this.gear >= 1 && this.gear < this.count) this.shift(1);
  }

  shiftDown(): void {
    if (this.gear > 1) this.shift(-1);
  }

  private shift(dir: number): void {
    this.gear += dir;
    this.shiftTimer = this.shiftTime;
    this.cooldown = 0.5;
  }
}
