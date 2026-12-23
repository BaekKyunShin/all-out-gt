import { describe, expect, it } from 'vitest';
import type { MotionFrame } from './ghostTypes';
import { createGhostPose, motionLerp } from './motionLerp';

const at = (x: number, more: Partial<MotionFrame> = {}): MotionFrame =>
  ({ x, y: 0, z: 0, yaw: 0, nx: 0, nz: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, speed: 0, brake: false, reverse: false, ...more });

describe('motionLerp', () => {
  it('두 자세 사이를 잇고, 받은 객체에 적어 그대로 돌려준다', () => {
    const out = createGhostPose();
    const a = at(0, { y: 1, z: -4, bodyPitch: 0.1, bodyRoll: 0, steer: -0.2, speed: 10 });
    const b = at(8, { y: 2, z: 4, bodyPitch: 0.3, bodyRoll: 0.4, steer: 0.2, speed: 30 });
    expect(motionLerp(a, b, 0.25, out)).toBe(out);
    expect([out.x, out.y, out.z, out.speed]).toEqual([2, 1.25, -2, 15]);
    expect(out.bodyPitch).toBeCloseTo(0.15, 12);
    expect(out.bodyRoll).toBeCloseTo(0.1, 12);
    expect(out.steer).toBeCloseTo(-0.1, 12);
  });

  it('방향은 ±π를 넘어 가까운 쪽으로 돈다', () => {
    const { yaw } = motionLerp(at(0, { yaw: 3 }), at(0, { yaw: -3 }), 0.5, createGhostPose());
    expect(Math.cos(yaw)).toBeCloseTo(-1, 9);
  });

  it('노면 법선의 y를 되살리고, 브레이크와 후진은 가까운 쪽 것을 쓴다', () => {
    const a = at(0, { nx: 0.6, brake: true }), b = at(0, { nx: 0.6, reverse: true });
    const out = motionLerp(a, b, 0.4, createGhostPose());
    expect(out.ny).toBeCloseTo(0.8, 12);
    expect([out.brake, out.reverse]).toEqual([true, false]);
    motionLerp(a, b, 0.5, out);
    expect([out.brake, out.reverse]).toEqual([false, true]);
  });
});
