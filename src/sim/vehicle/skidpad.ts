import { purePursuitSteer } from '../ai/purePursuit';
import { DMath } from '../math/detMath';
import { SIM_STEP } from '../step';
import { buildTrack, type Track } from '../track/track';
import { SKIDPAD_RADIUS } from './calibrate';
import { emptyInput, type Assists, type VehicleParams } from './types';
import { Vehicle } from './vehicle';

/**
 * 동적 스키드패드: 반지름 SKIDPAD_RADIUS 원을 AI 조향(purePursuit)으로 돌며 버티는 최고 속도로 게임 안 선회 한계 G를 잰다.
 * 시험과 핸들링 스탯 생성(`src/data/handlingMeta.json`)에만 쓴다(게임 실행 중에는 재지 않는다). 결정론적이다.
 */
const DT = SIM_STEP;
/** 안정성·트랙션 보조는 켜고 드리프트 보조는 끈다. */
export const SKIDPAD_ASSISTS: Assists = { stability: true, traction: true, abs: true, drift: false, autoGear: true };

let pad: Track | undefined;
function skidpad(): Track {
  pad ??= buildTrack({
    points: Array.from({ length: 96 }, (_, k) => {
      const a = (k / 96) * Math.PI * 2;
      return { x: SKIDPAD_RADIUS * DMath.sin(a), z: SKIDPAD_RADIUS * DMath.cos(a) };
    }),
    defaultWidth: 16,
    defaultRunoff: 40,
    defaultRunoffSurface: 'asphalt',
  });
  return pad;
}

/** 목표 속도로 원을 6초간 돌며 중심선에서 1.5m 이내로 버티는지. */
export function holdsSkidpad(params: VehicleParams, speed: number): boolean {
  const track = skidpad();
  const v = new Vehicle(params);
  v.placeAt(track, 0);
  v.setSpeed(speed);
  v.yawRate = speed / SKIDPAD_RADIUS;
  for (let t = 0; t < 8; t += DT) {
    const input = {
      ...emptyInput(),
      steerMode: 'direct' as const,
      steer: purePursuitSteer(v, track, 9, 0),
      throttle: Math.max(0, Math.min(1, (speed - v.speed) * 0.8)),
      brake: Math.max(0, Math.min(1, (v.speed - speed - 0.5) * 0.3)),
    };
    v.step(DT, input, { track, gripScale: 1, assists: SKIDPAD_ASSISTS });
    if (t > 2 && Math.abs(v.q.lateral) > 1.5) return false;
  }
  return Math.abs(v.speed - speed) < 1.5;
}

/** 버티는 최고 속도(시속 36~198km 사이 12번 이분)에서의 횡G = v² / (R · 9.81). */
export function skidpadLimitG(params: VehicleParams): number {
  let lo = 10;
  let hi = 55;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (holdsSkidpad(params, mid)) lo = mid;
    else hi = mid;
  }
  return (lo * lo) / SKIDPAD_RADIUS / 9.81;
}
