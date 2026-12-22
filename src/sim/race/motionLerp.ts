import type { MotionFrame } from './ghostTypes';

const TAU = Math.PI * 2;

export interface GhostPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  nx: number;
  ny: number;
  nz: number;
  bodyPitch: number;
  bodyRoll: number;
  steer: number;
  speed: number;
  brake: boolean;
  reverse: boolean;
}

export function createGhostPose(): GhostPose {
  return { x: 0, y: 0, z: 0, yaw: 0, nx: 0, ny: 1, nz: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, speed: 0, brake: false, reverse: false };
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 움직임 두 프레임 사이 t(0~1)의 자세. 저장된 기록의 재생(GhostPlayback)과 친구 차(LivePoseBuffer)가 같이 쓴다. */
export function motionLerp(a: MotionFrame, b: MotionFrame, t: number, out: GhostPose): GhostPose {
  out.x = lerp(a.x, b.x, t);
  out.y = lerp(a.y, b.y, t);
  out.z = lerp(a.z, b.z, t);
  let dyaw = b.yaw - a.yaw;
  dyaw -= TAU * Math.round(dyaw / TAU);
  out.yaw = a.yaw + dyaw * t;
  out.nx = lerp(a.nx, b.nx, t);
  out.nz = lerp(a.nz, b.nz, t);
  out.ny = Math.sqrt(Math.max(0, 1 - out.nx * out.nx - out.nz * out.nz));
  out.bodyPitch = lerp(a.bodyPitch, b.bodyPitch, t);
  out.bodyRoll = lerp(a.bodyRoll, b.bodyRoll, t);
  out.steer = lerp(a.steer, b.steer, t);
  out.speed = lerp(a.speed, b.speed, t);
  out.brake = t < 0.5 ? a.brake : b.brake;
  out.reverse = t < 0.5 ? a.reverse : b.reverse;
  return out;
}
