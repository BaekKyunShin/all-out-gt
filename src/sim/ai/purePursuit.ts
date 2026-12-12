import { clamp } from '../../core/math';
import { DMath } from '../math/detMath';
import type { Track } from '../track/track';
import type { Vehicle } from '../vehicle/vehicle';

/** DMath.sincos가 채우는 자리(부른 바로 뒤에 읽는다). */
const SC = { sin: 0, cos: 0 };

/**
 * 트랙 중심선에서 lateral만큼 옆으로 옮긴 선 위, lookahead 앞 지점을 향하는 조향 입력.
 * 반환값은 steerMode 'direct'용(+1 = 오른쪽 최대 조향).
 */
export function purePursuitSteer(v: Vehicle, track: Track, lookahead: number, lateral: number): number {
  const base = v.q.index >= 0 ? v.q.index : 0;
  const i = (base + Math.round(lookahead / track.spacing)) % track.count;
  const tx = track.tx[i]!;
  const tz = track.tz[i]!;
  const h = DMath.hypot2(tx, tz) || 1;
  const dx = track.px[i]! + (tz / h) * lateral - v.x;
  const dz = track.pz[i]! + (-tx / h) * lateral - v.z;
  const { sin: sinY, cos: cosY } = DMath.sincos(v.yaw, SC);
  const ahead = dx * sinY + dz * cosY;
  const side = dx * cosY - dz * sinY;
  // 목표가 뒤에 있으면(돌아간 차) 그쪽으로 최대로 꺾어 돌아선다. 곡률 공식은 바로 뒤를 직진으로 읽는다.
  if (ahead < 0) return side >= 0 ? -1 : 1;
  const curvature = (2 * side) / Math.max(ahead * ahead + side * side, 1);
  const delta = DMath.atan((v.params.cgToFront + v.params.cgToRear) * curvature);
  return clamp(-delta / v.params.maxSteer, -1, 1);
}
