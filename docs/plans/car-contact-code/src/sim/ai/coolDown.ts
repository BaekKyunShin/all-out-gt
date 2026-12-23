import { clamp } from '../../core/math';
import type { Track } from '../track/track';
import type { DriverInput } from '../vehicle/types';
import type { Vehicle } from '../vehicle/vehicle';
import { purePursuitSteer } from './purePursuit';

/**
 * 결승 뒤 플레이어 차를 세우는 자동 운전: 왼쪽(피트 벽 쪽, m)으로 비켜 서며 멈춘다.
 * 결승 회전 카메라가 이쪽에서만 돌아 뒤따라오는 차들이 카메라를 가리지 않는다.
 */
const COOLDOWN_LATERAL = 4.5;

export const COOLDOWN_PEDALS = {
  brake: 0.62,
  /** 이 속도(m/s) 아래면 손브레이크로 바꾼다. */
  holdBelow: 4,
  /** 붙잡을 때 브레이크(0.5 이상으로 서 있으면 차가 후진 기어로 바뀐다). */
  holdBrake: 0.4,
} as const;

export function cooldownPedals(speed: number): { throttle: number; brake: number; handbrake: boolean } {
  const hold = Math.abs(speed) < COOLDOWN_PEDALS.holdBelow;
  return { throttle: 0, brake: hold ? COOLDOWN_PEDALS.holdBrake : COOLDOWN_PEDALS.brake, handbrake: hold };
}

/** 결승 뒤 자동 운전: 피트 벽 쪽으로 비켜 서며 부드럽게 세운다(플레이어 입력을 덮어쓴다). */
export function coolDown(v: Vehicle, track: Track, i: DriverInput): void {
  const sp = Math.abs(v.speed);
  i.steerMode = 'direct';
  i.steer = purePursuitSteer(v, track, clamp(8 + sp * 0.45, 10, 36), COOLDOWN_LATERAL);
  Object.assign(i, cooldownPedals(sp));
  i.nitro = false;
}
