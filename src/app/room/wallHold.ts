import type { GhostPose } from '../../sim/race/motionLerp';
import { createTrackQuery, type Track } from '../../sim/track/track';
import type { VehicleParams } from '../../sim/vehicle/types';

const Q = createTrackQuery();

/**
 * 그릴 자세를 벽 안에 붙든다: 이어 간 자리(LivePoseBuffer)는 벽을 몰라, 벽에 부딪힌 친구 차가 소식이 닿을 때까지 벽 속으로 들어간다.
 * 가운데가 아니라 코와 꼬리까지 벽 안에 들게(시뮬레이션의 resolveWalls처럼) 옆으로만 옮긴다. hint = 앞 장면에 돌려받은 트랙 index(처음이면 -1).
 */
export function holdInWalls(track: Track, pose: GhostPose, car: Pick<VehicleParams, 'halfLength' | 'halfWidth'>, hint: number): number {
  const q = track.query(pose.x, pose.y, pose.z, Q, hint);
  const h = Math.hypot(q.tx, q.tz) || 1, lx = q.tz / h, lz = -q.tx / h; // 왼쪽
  const sin = Math.sin(pose.yaw), cos = Math.cos(pose.yaw);
  const reach = car.halfLength * Math.abs(sin * lx + cos * lz) + car.halfWidth * Math.abs(cos * lx - sin * lz); // 가운데에서 가장 바깥 모서리까지
  const over = Math.max(0, q.lateral + reach - q.wallLeft) - Math.max(0, reach - q.wallRight - q.lateral);
  pose.x -= lx * over;
  pose.z -= lz * over;
  return q.index;
}
