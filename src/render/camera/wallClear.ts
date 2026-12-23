import { clamp } from '../../core/math';
import { createTrackQuery, type Track } from '../../sim/track/track';
import type { V3 } from './cinematic';

/** 카메라와 벽 사이에 남기는 거리(m). */
export const WALL_CLEAR = 0.5;

const q = createTrackQuery();

/** 카메라 자리가 벽 너머면 벽 안쪽까지만 당긴다. index = 가까운 트랙 점(차가 선 곳). */
export function keepInside(p: V3, track: Track, index: number): void {
  track.query(p.x, p.y, p.z, q, index);
  const over = q.lateral - clamp(q.lateral, WALL_CLEAR - q.wallRight, q.wallLeft - WALL_CLEAR);
  if (over === 0) return;
  const flat = Math.hypot(q.tx, q.tz) || 1;
  p.x -= (over * q.tz) / flat;
  p.z += (over * q.tx) / flat;
}
