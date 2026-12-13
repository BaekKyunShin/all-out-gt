import { approach, clamp, lerp, smoothstep } from '../core/math';
import { DMath } from '../sim/math/detMath';

export interface SteeringConfig {
  /** 저속에서 꺾어 들어가는 속도(초당 입력 단위). */
  rateIn: number;
  /** 고속에서 꺾어 들어가는 속도. */
  rateInFast: number;
  /** 중앙으로 돌아오는 속도. */
  rateOut: number;
  speedLow: number;
  speedHigh: number;
  /** 고속에서 쓸 수 있는 최소 조향 비율. */
  minLockFraction: number;
  /** 조향 범위가 절반쯤으로 줄어드는 속도(m/s). 클수록 고속에서 더 많이 꺾인다. */
  lockSpeed: number;
  /**
   * 고속 점진 조향 지수: 출력 = 부호 × |내부 값|^지수(내부 값은 위 속도대로 선형으로 차오른다).
   * 1이면 선형. 2면 시속 200km에서 0.1초 톡(내부 0.55)이 0.31만 들어가고, 꾹 누르면 같은 시간에 끝까지 꺾인다.
   */
  easeInPower: number;
  /** 이 속도(m/s)까지는 선형(저속 코너의 빠른 반응 그대로). */
  easeInSpeedLow: number;
  /** 이 속도(m/s)부터 지수를 다 쓴다. */
  easeInSpeedHigh: number;
  /** 미끄러짐(드리프트)이 끝난 뒤 선형에서 점진 조향으로 되돌아가는 시간(초). 키를 누르고 있어도 출력이 뒤로 튀지 않게. */
  easeInResume: number;
}

/**
 * 상용 레이싱 게임처럼 빠르게 꺾이고(저속 0.13초, 고속 0.18초) 더 빨리 돌아온다(0.09초).
 * 고속(시속 80→150km)에서는 누르기 시작한 직후 천천히, 누를수록 빠르게 꺾여(점진 조향) 직선에서 톡 친 휘청임이 절반쯤이다.
 */
export const DEFAULT_STEERING: SteeringConfig = {
  rateIn: 8,
  rateInFast: 5.5,
  rateOut: 11,
  speedLow: 8,
  speedHigh: 60,
  minLockFraction: 0.3,
  lockSpeed: 30,
  easeInPower: 2,
  easeInSpeedLow: 80 / 3.6,
  easeInSpeedHigh: 150 / 3.6,
  easeInResume: 0.3,
};

/**
 * 키보드의 0/1 조향을 사람 손처럼 점진적으로 바꾼다. -1(왼쪽)~+1(오른쪽).
 * value: 선형으로 차오르는 내부 값, output: 고속 점진 조향 모양을 입힌 실제 조향(update가 돌려준다).
 */
export class SteeringFilter {
  value = 0;
  output = 0;
  /** 점진 조향을 얼마나 쓰는지(0 = 선형, 1 = 다). 미끄러지는 동안 0, 끝나면 easeInResume에 걸쳐 1로. */
  private ease = 1;
  private readonly cfg: SteeringConfig;

  constructor(cfg: SteeringConfig) {
    this.cfg = cfg;
  }

  /** progressive: false면(드리프트·미끄러짐 중) 카운터스티어가 늦지 않게 선형으로 낸다. */
  update(target: number, speed: number, dt: number, analog = false, progressive = true): number {
    const goal = clamp(target, -1, 1);
    if (analog) {
      this.value = goal;
      this.output = goal;
      return goal;
    }
    const cfg = this.cfg;
    const rateIn = lerp(cfg.rateIn, cfg.rateInFast, smoothstep(cfg.speedLow, cfg.speedHigh, Math.abs(speed)));
    const v = this.value;
    let rate = rateIn;
    if (v !== 0 && goal !== 0 && Math.sign(goal) !== Math.sign(v)) rate = cfg.rateOut + rateIn;
    else if (Math.abs(goal) < Math.abs(v)) rate = cfg.rateOut;
    this.value = approach(v, goal, rate * dt);
    this.ease = progressive ? Math.min(1, this.ease + dt / cfg.easeInResume) : 0;
    const power = 1 + (cfg.easeInPower - 1) * this.ease * smoothstep(cfg.easeInSpeedLow, cfg.easeInSpeedHigh, Math.abs(speed));
    this.output = Math.sign(this.value) * DMath.pow(Math.abs(this.value), power);
    return this.output;
  }

  reset(): void {
    this.value = 0;
    this.output = 0;
    this.ease = 1;
  }
}

/** 속도에 따라 쓸 수 있는 조향각 비율(1 = 최대 조향). */
export function steerLockFraction(speed: number, cfg: SteeringConfig): number {
  const v = Math.abs(speed) / cfg.lockSpeed;
  return Math.max(cfg.minLockFraction, 1 / (1 + v * Math.sqrt(v))); // v^1.5(v ≥ 0)
}
