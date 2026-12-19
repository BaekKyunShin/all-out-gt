import { wrapAngle } from '../../core/math';
import { MAX_RECORD_TICKS } from '../step';
import type { DriverInput } from '../vehicle/types';
import type { Vehicle } from '../vehicle/vehicle';
import { MOTION_EVERY, type InputChange, type InputLog, type MotionFrame } from './ghostTypes';
import type { SoloRun, SoloTick } from './soloRun';

export function frameOf(v: Vehicle): MotionFrame {
  return {
    x: v.x,
    y: v.y,
    z: v.z,
    yaw: wrapAngle(v.yaw),
    nx: v.q.nx,
    nz: v.q.nz,
    bodyPitch: v.bodyPitch,
    bodyRoll: v.bodyRoll,
    steer: v.wheels[0]!.steer,
    speed: v.speed,
    brake: v.brake > 0.05,
    reverse: v.gearbox.gear === -1,
  };
}

function same(c: InputChange, i: DriverInput): boolean {
  return c.throttle === i.throttle && c.brake === i.brake && c.steer === i.steer && c.handbrake === i.handbrake && c.nitro === i.nitro && c.steerMode === i.steerMode;
}

/**
 * 움직임 남기기(기록기와 반투명한 차 되살리기가 같이 쓴다): begin(0틱) 자세 하나 + 틱 MOTION_EVERY개마다 그 틱이 끝난 자세(frames[k] = 4k틱 뒤).
 * onTick은 틱마다 SoloRun.tick 바로 뒤에 부른다.
 */
export class MotionRecorder {
  private list: MotionFrame[] = [];

  /** begin마다 새 배열이라 앞 판 배열을 쥔 쪽(재생)은 그대로다. */
  get frames(): readonly MotionFrame[] {
    return this.list;
  }

  begin(run: SoloRun): void {
    this.list = [frameOf(run.vehicle)];
  }

  onTick(run: SoloRun): void {
    if (run.ticks % MOTION_EVERY === 0) this.list.push(frameOf(run.vehicle));
  }
}

/**
 * 기록 도전 한 판의 기록기: 출발 신호 순간 begin(run), 틱마다 SoloRun.tick 바로 뒤에 onTick.
 * 조작은 바뀐 틱만, 움직임은 MotionRecorder 규칙으로 남긴다.
 * 틱 번호·차는 run에서 읽어 어긋날 수 없게 한다.
 */
export class GhostRecorder {
  private readonly moves = new MotionRecorder();
  private changes: InputChange[] = [];
  private recovers: number[] = [];
  private ticks = 0;
  private over = false;

  /** 기록 한도(MAX_RECORD_TICKS, 10분)를 넘겼는지: 넘긴 뒤로는 더 남기지 않는다 — 남은 것은 판의 앞부분뿐이라 그 판은 저장하지 않는다. */
  get overLimit(): boolean {
    return this.over;
  }

  /** 이번 판의 움직임. begin마다 새 배열이라 앞 판 배열을 쥔 재생은 지워지지 않는다. */
  get motion(): readonly MotionFrame[] {
    return this.moves.frames;
  }

  /** 출발 신호 순간(run이 아직 한 틱도 돌지 않았을 때) 부른다. */
  begin(run: SoloRun): void {
    if (run.ticks !== 0) throw new Error('기록은 출발 신호 순간(0틱)에 시작한다');
    this.moves.begin(run);
    this.changes = [];
    this.recovers = [];
    this.ticks = 0;
    this.over = false;
  }

  /** run.tick(input) → r 바로 뒤에 틱마다 한 번 부른다(두 번 알리거나 건너뛰면 멈춘다). 한도를 넘긴 뒤로는 아무것도 하지 않는다. */
  onTick(run: SoloRun, input: DriverInput, r: SoloTick): void {
    if (this.over) return;
    if (run.ticks !== this.ticks + 1) throw new Error('기록기는 틱마다 한 번, tick 바로 뒤에 알린다');
    if (run.ticks > MAX_RECORD_TICKS) {
      this.over = true;
      return;
    }
    const tick = run.ticks - 1;
    const last = this.changes[this.changes.length - 1];
    if (!last || !same(last, input)) {
      this.changes.push({ tick, throttle: input.throttle, brake: input.brake, steer: input.steer, handbrake: input.handbrake, nitro: input.nitro, steerMode: input.steerMode });
    }
    if (r.recovered) this.recovers.push(tick);
    this.ticks = run.ticks;
    this.moves.onTick(run);
  }

  log(): InputLog {
    return { changes: this.changes.slice(), recovers: this.recovers.slice(), ticks: this.ticks };
  }
}
