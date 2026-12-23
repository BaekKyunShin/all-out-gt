import { SIM_STEP } from '../step';
import { MOTION_EVERY, type MotionFrame } from './ghostTypes';
import { motionLerp, type GhostPose } from './motionLerp';

export { createGhostPose, type GhostPose } from './motionLerp';

const PERIOD_MS = MOTION_EVERY * SIM_STEP * 1000;
/**
 * 끝 프레임 뒤로 위치를 이어 가는 최대 시간(ms). 움직임은 4틱마다라 마지막 프레임이 결승선 2m쯤 앞일 수 있다 —
 * 그대로 세우면 결승선 앞에서 멈춘 것처럼 보인다.
 */
const EXTRAPOLATE_MS = 1000;

/** 저장된 기록 하나의 재생: 출발 신호 뒤 시각 → 자세(반투명한 차), k번째 10m 표지 → 그 표지를 지난 시각(시간 차). */
export class GhostPlayback {
  readonly lapMs: number;
  private readonly frames: readonly MotionFrame[];
  private readonly marks: ArrayLike<number>;
  /** 마지막 움직임 프레임의 시각(ms). */
  private readonly endMs: number;

  constructor(frames: readonly MotionFrame[], marks: ArrayLike<number>, lapMs: number) {
    if (frames.length === 0) throw new Error('움직임 기록이 비었다');
    this.frames = frames;
    this.marks = marks;
    this.lapMs = lapMs;
    this.endMs = (frames.length - 1) * PERIOD_MS;
  }

  /** 출발 신호 뒤 tMs(ms)의 자세. 0 전이면 첫 자세, 끝 뒤 1초까지는 위치만 이어 가고 그 뒤로는 멈춘다. */
  poseAt(tMs: number, out: GhostPose): GhostPose {
    const last = this.frames.length - 1;
    const k = Math.max(0, Math.min(last, tMs / PERIOD_MS));
    const i = Math.min(last, Math.floor(k));
    const j = Math.min(last, i + 1);
    const t = k - i;
    const a = this.frames[i]!;
    const b = this.frames[j]!;
    motionLerp(a, b, t, out);
    // 끝을 넘으면(위에서 마지막 프레임 그대로) 위치만 마지막 두 프레임의 속도로 잠깐 이어 간다.
    const over = Math.min(tMs - this.endMs, EXTRAPOLATE_MS) / PERIOD_MS;
    if (over > 0 && last > 0) {
      const p = this.frames[last - 1]!;
      out.x += (b.x - p.x) * over;
      out.y += (b.y - p.y) * over;
      out.z += (b.z - p.z) * over;
    }
    return out;
  }

  /**
   * 반투명한 차의 불투명도 배수: 끝 프레임까지 1, 위치를 이어 가는 1초 동안 1 → 0으로 줄고 그 뒤 0.
   * 결승선 너머에 멈춰 선 채로 남지 않고 사라진다. 시각이 NaN이면 0.
   */
  fadeAt(tMs: number): number {
    const f = 1 - (tMs - this.endMs) / EXTRAPOLATE_MS;
    return f >= 1 ? 1 : f > 0 ? f : 0;
  }

  /**
   * 출발선에서 k번째 10m 표지(k × `MARK_M`)를 처음 지난 시각(ms). 없는 표지면 undefined.
   * 시간 차는 같은 SoloRun 코드가 남긴 표지끼리 견준다 — 같은 페이지에서 기록한 주행과 똑같이 달리면 표지마다 정확히 0
   * (저장소에서 푼 표지는 Float32라 2분 안쪽 시각에서 0.004ms 안팎 어긋날 수 있다).
   */
  markAt(k: number): number | undefined {
    return Number.isInteger(k) && k >= 0 && k < this.marks.length ? this.marks[k] : undefined;
  }
}
