import { describe, expect, it } from 'vitest';
import { carById } from '../../data/cars';
import { trackById } from '../../data/tracks';
import { createGhostPose, type GhostPose } from '../../sim/race/motionLerp';
import { buildTrack, createTrackQuery } from '../../sim/track/track';
import { deriveParams } from '../../sim/vehicle/params';
import { fixtureLap, jolts, quantile, watch, type Shot } from './livePoseTestKit';
import { holdInWalls } from './wallHold';

const track = buildTrack(trackById('coast')!.layout);
const car = deriveParams(carById('porsche-911-gt3-rs')!);
const q = createTrackQuery();

/** 코스의 index번째 자리에서 왼쪽으로 lateral, 길에서 왼쪽으로 turn만큼 튼 차. */
function placed(index: number, lateral: number, turn = 0): GhostPose {
  const yaw = Math.atan2(track.tx[index]!, track.tz[index]!);
  return { ...createGhostPose(), x: track.px[index]! + Math.cos(yaw) * lateral, y: track.py[index]!, z: track.pz[index]! - Math.sin(yaw) * lateral, yaw: yaw + turn };
}

/** 네 모서리 가운데 벽 속으로 가장 깊이 든 만큼(m, 벽 안이면 음수). */
function depth(pose: GhostPose): number {
  const s = Math.sin(pose.yaw), c = Math.cos(pose.yaw);
  return Math.max(...[1, -1].flatMap((front) => [1, -1].map((side) => {
    const x = pose.x + s * car.halfLength * front + c * car.halfWidth * side, z = pose.z + c * car.halfLength * front - s * car.halfWidth * side;
    track.query(x, pose.y, z, q);
    return Math.max(q.lateral - q.wallLeft, -q.wallRight - q.lateral);
  })));
}

describe('벽 안에 붙들기', () => {
  it('벽 안에 있는 차는 건드리지 않는다', () => {
    for (const lateral of [0, 3, -3]) {
      const pose = placed(400, lateral, 0.3), before = { ...pose };
      expect(holdInWalls(track, pose, car, -1)).toBeGreaterThanOrEqual(0);
      expect(pose).toEqual(before);
    }
  });

  it.each([[20, 0], [-20, 0], [20, 0.6], [-20, -0.6], [20, Math.PI / 2], [-20, 2.5]])('벽을 넘은 차(왼쪽으로 %dm, %d rad 틀어짐)는 코도 꼬리도 벽 안에 들게 옆으로만 옮긴다', (lateral, turn) => {
    const pose = placed(400, lateral, turn), before = { ...pose };
    holdInWalls(track, pose, car, -1);
    expect(depth(pose)).toBeLessThan(0.05);
    expect(depth(pose)).toBeGreaterThan(-0.05); // 벽에 닿아 있다
    const along = (pose.x - before.x) * track.tx[400]! + (pose.z - before.z) * track.tz[400]!;
    expect(Math.abs(along)).toBeLessThan(0.3);
    expect(pose).toEqual({ ...before, x: pose.x, z: pose.z });
  });

  it('실제 주행: 벽에 부딪힌 차가 벽 속을 달리지 않고, 붙들어도 더 튀지 않는다', () => {
    const lap = fixtureLap();
    for (const net of [{ hz: 10, lag: 80, jitter: 30 }, { hz: 5, lag: 200, jitter: 80 }]) {
      const free = watch(lap, net, { from: 5000 });
      let index = -1;
      const held: Shot[] = free.map((s) => {
        const pose = { ...s.pose };
        index = holdInWalls(track, pose, car, index);
        return { ...s, pose };
      });
      expect(Math.max(...free.map((s) => depth(s.pose)))).toBeGreaterThan(0.5);
      expect(Math.max(...held.map((s) => depth(s.pose)))).toBeLessThan(0.3); // 실제 주행도 벽이 꺾이는 곳에서는 0.29까지 든다(시뮬레이션도 가운데 자리의 벽으로 잰다)
      expect(quantile(jolts(held), 0.99)).toBeLessThan(quantile(jolts(free), 0.99) + 0.002);
      expect(Math.max(...jolts(held))).toBeLessThan(0.3); // 벽에 막히는 순간. 실제로 부딪힐 때도 0.28이다
    }
  });
});
