import { clamp } from '../core/math';
import { purePursuitSteer } from '../sim/ai/purePursuit';
import type { Track } from '../sim/track/track';
import type { DriverInput } from '../sim/vehicle/types';
import type { Vehicle } from '../sim/vehicle/vehicle';
import { cooldownPedals } from './showtime';

/**
 * 결승 뒤 플레이어 차를 세우는 자동 운전: 왼쪽(피트 벽 쪽, m)으로 비켜 서며 멈춘다(페달은 showtime.ts cooldownPedals).
 * 결승 회전 카메라가 이쪽에서만 돌아 뒤따라오는 차들이 카메라를 가리지 않는다.
 */
const COOLDOWN_LATERAL = 4.5;

/** 결승 뒤 자동 운전: 피트 벽 쪽으로 비켜 서며 부드럽게 세운다(플레이어 입력을 덮어쓴다). */
export function coolDown(v: Vehicle, track: Track, i: DriverInput): void {
  const sp = Math.abs(v.speed);
  const pedals = cooldownPedals(sp);
  i.steerMode = 'direct';
  i.steer = purePursuitSteer(v, track, clamp(8 + sp * 0.45, 10, 36), COOLDOWN_LATERAL);
  i.throttle = pedals.throttle;
  i.brake = pedals.brake;
  i.handbrake = pedals.handbrake;
  i.nitro = false;
}
