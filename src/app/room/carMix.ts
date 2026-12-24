import type { GhostPose } from '../../sim/race/motionLerp';
import { frameOf } from '../../sim/race/ghostRecorder';
import type { Vehicle } from '../../sim/vehicle/vehicle';
import type { Prev } from './roomBodies';

/** 그 사람의 차가 화면에서 어떤가. */
export interface RivalLook {
  /** 앞 틱과 지금 사이(alpha)의 자세. */
  poseAt(alpha: number, out: GhostPose): GhostPose;
  /** 소식이 끊긴 만큼 옅게(1 = 이어짐, 0 = 사라짐). */
  fade(): number;
  /** 나와 서로 지나간다(반투명하다). */
  passing(): boolean;
  /** 이번 프레임에 잇지 않고 멀리 옮겨졌다. */
  moved(): boolean;
  /** 화면의 몸과 앞 틱의 자리. 단단한 차는 이것으로 바퀴 · 등 · 기울기까지 그린다. */
  readonly vehicle: Vehicle;
  readonly prev: Prev;
}

/** 단단한 차와 반투명한 차가 맞바뀌는 시간(초). */
const SWAP_S = 0.15;
/** 멀리 옮겨진 차가 떠오르는 시간(초). */
const RISE_S = 0.2;

/** 차 한 대의 두 몸(단단한 차 · 반투명한 차)을 얼마씩 보일까. */
export class CarMix {
  /** 0 = 단단하다, 1 = 반투명하다. */
  ghost: number;
  /** 떠오른 만큼(1 = 다 보인다). */
  rise = 1;

  constructor(passing: boolean) {
    this.ghost = Number(passing);
  }

  /** moved = 이번 프레임에 잇지 않고 옮겨졌다: 새 자리에서, 맞바꾸지 않고 바로 그 몸으로 떠오른다. */
  update(passing: boolean, dt: number, moved = false): void {
    const step = moved ? 1 : dt / SWAP_S;
    this.ghost = passing ? Math.min(1, this.ghost + step) : Math.max(0, this.ghost - step);
    this.rise = moved ? 0 : Math.min(1, this.rise + dt / RISE_S);
  }
}

/** 화면의 몸을 앞 틱과 지금 사이(alpha)의 자세로. */
export function poseBetween(prev: Prev, body: Vehicle, alpha: number, out: GhostPose): GhostPose {
  const f = frameOf(body), { x, y, z, yaw } = prev, turn = f.yaw - yaw;
  Object.assign(out, f, {
    x: x + (f.x - x) * alpha, y: y + (f.y - y) * alpha, z: z + (f.z - z) * alpha,
    yaw: yaw + (turn - Math.PI * 2 * Math.round(turn / (Math.PI * 2))) * alpha,
    ny: Math.sqrt(Math.max(0, 1 - f.nx * f.nx - f.nz * f.nz)),
  });
  return out;
}
