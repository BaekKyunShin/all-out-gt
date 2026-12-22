import { clamp } from '../../core/math';
import type { PoseSample } from '../../online/room/poseCodec';
import { SIM_STEP } from '../../sim/step';

/** 표본 사이의 틱(초당 15개). 보내는 쪽(PoseSender)과 같이 쓴다. */
export const POSE_TICKS = 8;

/** 1ms의 틱. */
const MS = 1 / (SIM_STEP * 1000);
/** 지연의 한계. 짧으면 표본이 비어 떨리고, 길면 친구 차가 실제보다 멀리 보인다(시속 200km에서 0.45초는 25m). */
const MIN = 200 * MS, MAX = 450 * MS;
/**
 * 남은 차이에 비례해 1초에 걸쳐 다가가되, 1초에 30ms까지만 움직인다: 친구 차가 3% 빨라지거나 느려질 뿐이라 눈에 띄지 않는다.
 * 늘 같은 빠르기로 맞추면 1ms만 어긋나도 3%를 켰다 껐다 해, 회선이 좋아도 친구 차가 1분에 100번씩 툭툭 밀린다.
 */
const SLEW = 0.03, EASE = 1 / SIM_STEP;
/** 늦은 정도를 재는 최근 표본 수(약 8.5초)와, 그 가운데 제때 그릴 몫. */
const RECENT = 128, IN_TIME = 0.95;
/** 첫 표본이 오기 전에 어림하는 인터넷의 지연. */
const GUESS = 80 * MS;

/** 친구 한 명의 재생 지연: 방 시계보다 얼마나 지난 틱을 그릴지. 표본이 늦게 오는 만큼 늘고, 빨라지면 줄어든다. */
export class PlayoutDelay {
  private readonly late: Float64Array;
  private readonly sorted = new Float64Array(RECENT);
  private next = 0;
  private want = 0;
  private delay: number;
  private asked: number | null = null;

  /** poseHz = 이 판의 전송 주기(RaceView.poseHz). 묶음의 첫 표본은 그만큼 더 늦는다. */
  constructor(poseHz: number) {
    this.late = new Float64Array(RECENT).fill((1000 / poseHz) * MS + GUESS);
    this.aim();
    this.delay = this.want;
  }

  /** 표본을 받은 때마다 부른다. now = 지금 방 시계의 틱. */
  take(samples: readonly PoseSample[], now: number): void {
    for (const { tick } of samples) {
      this.late[this.next] = now - tick;
      this.next = (this.next + 1) % RECENT;
    }
    this.aim();
  }

  /** 지금 그릴 틱. 프레임마다 부른다. */
  playAt(now: number): number {
    const asked = this.asked ?? now, dt = now > asked ? now - asked : 0; // 시각을 모르는 동안(-Infinity)의 뺄셈은 NaN이다
    this.asked = now;
    this.delay += clamp((this.want - this.delay) * Math.min(1, dt / EASE), -SLEW * dt, SLEW * dt);
    return now - this.delay;
  }

  /** 늦게 온 정도의 95% + 표본 하나: 그리는 틱의 다음 표본까지 있어야 잇는다. */
  private aim(): void {
    this.sorted.set(this.late);
    this.sorted.sort();
    this.want = clamp(this.sorted[Math.floor(RECENT * IN_TIME)]! + POSE_TICKS, MIN, MAX);
  }
}
