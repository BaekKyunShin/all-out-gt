import { DMath } from '../math/detMath';

export interface SlipCar {
  x: number;
  z: number;
  yaw: number;
  /** 전진 속도(m/s). */
  speed: number;
}

const RANGE = 25;
const HALF_ANGLE = 0.21; // 약 12°
/** 원뿔 옆 폭 기울기(뒤로 1m당 옆으로). */
const HALF_SLOPE = DMath.tan(HALF_ANGLE);
const MIN_SPEED = 60 / 3.6;
/** DMath.sincos가 채우는 자리(부른 바로 뒤에 읽는다). */
const SC = { sin: 0, cos: 0 };

/**
 * 슬립스트림 세기(0~1): 앞차 바로 뒤 원뿔(25m, ±12°) 안에 있으면 가까울수록 크다.
 * 호출하는 쪽에서 공기저항을 최대 30%까지 줄이고 니트로를 채우는 데 쓴다.
 */
export function slipstreamFactor(me: SlipCar, others: readonly SlipCar[]): number {
  let best = 0;
  for (const o of others) best = Math.max(best, slipstreamFrom(me, o));
  return best;
}

/** 앞차 한 대(o)가 주는 슬립스트림 세기(0~1). 누구 뒤에 붙었는지 알아야 할 때(슬립스트림 추월) 쓴다. */
export function slipstreamFrom(me: SlipCar, o: SlipCar): number {
  if (o === me || me.speed < MIN_SPEED || o.speed < MIN_SPEED) return 0;
  // 앞차 기준 좌표: 앞차 진행 방향의 반대쪽(뒤)으로 얼마나, 옆으로 얼마나
  const { sin: fx, cos: fz } = DMath.sincos(o.yaw, SC);
  const dx = me.x - o.x;
  const dz = me.z - o.z;
  const behind = -(dx * fx + dz * fz);
  if (behind <= 2 || behind > RANGE) return 0;
  const side = Math.abs(dx * fz - dz * fx);
  if (side > HALF_SLOPE * behind + 0.8) return 0;
  return 1 - (behind - 2) / (RANGE - 2);
}
