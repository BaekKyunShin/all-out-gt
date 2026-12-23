import { describe, expect, it } from 'vitest';
import { TRACKS } from '../../data/tracks';
import { buildTrack, createTrackQuery } from '../../sim/track/track';
import { finishPose, newPose, type CarPose } from './cinematic';
import { keepInside, WALL_CLEAR } from './wallClear';

/** 트랙의 k번째 점에서 왼쪽으로 lateral만큼 비켜 선 차. */
const parked = (t: ReturnType<typeof buildTrack>, k: number, lateral: number): CarPose =>
  ({ x: t.px[k]! + t.lx[k]! * lateral, y: t.py[k]!, z: t.pz[k]! + t.lz[k]! * lateral, yaw: Math.atan2(t.tx[k]!, t.tz[k]!) });

describe('keepInside — 결승 회전 카메라가 벽 너머로 나가지 않는다', () => {
  it.each(TRACKS.map((d) => [d.id, d] as const))('%s: 어디에서 멈춰 서든(시간이 다 되면 결승선이 아니다) 도는 내내 두 벽 사이다', (_, def) => {
    const t = buildTrack(def.layout), p = newPose(), q = createTrackQuery();
    let worst = Infinity;
    for (let k = 0; k < t.count; k += 3) {
      for (const lateral of [4.5, 0, -4.5]) {
        for (const time of [0, 1, 2.6, 5, 9]) {
          finishPose(time, parked(t, k, lateral), p);
          keepInside(p.position, t, k);
          t.query(p.position.x, p.position.y, p.position.z, q, k);
          worst = Math.min(worst, q.wallLeft - q.lateral, q.wallRight + q.lateral);
        }
      }
    }
    expect(worst).toBeGreaterThan(WALL_CLEAR - 0.05);
  });

  it('벽 안쪽이면 그대로 둔다', () => {
    const t = buildTrack(TRACKS[0]!.layout), at = parked(t, 40, 3), p = { x: at.x, y: 1, z: at.z };
    keepInside(p, t, 40);
    expect(p).toEqual({ x: at.x, y: 1, z: at.z });
  });
});
