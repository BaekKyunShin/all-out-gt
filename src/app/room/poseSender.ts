import { encodePoses, POSE_MAX, POSE_RECOVERED, POSE_TICKS, type PoseSample } from '../../online/room/poseCodec';
import { frameOf } from '../../sim/race/ghostRecorder';
import { SIM_STEP } from '../../sim/step';
import type { Vehicle } from '../../sim/vehicle/vehicle';

/**
 * 내 차의 자세 보내기(설계 4-4): POSE_TICKS마다 표본 하나를 뜨고, 방이 정한 주기(poseHz)로 묶어 보낸다.
 * 늦은 자세는 쓸모없으므로 보내지 못한 것은 버린다. 다만 트랙 복귀를 했다는 표시는 다음 표본으로 옮긴다 —
 * 잃으면 친구의 화면에서 내 차가 코스를 가로질러 미끄러진다.
 */
export class PoseSender {
  private readonly send: (bytes: Uint8Array<ArrayBuffer>) => boolean;
  /** 묶음 사이의 틱. */
  private readonly every: number;
  private waiting: PoseSample[] = [];
  private sentAt = 0;
  /** 다음 표본에 실을 표시. */
  private flags = 0;

  /** send = RoomClient.sendPoses(끊겼거나 밀렸으면 false). */
  constructor(send: (bytes: Uint8Array<ArrayBuffer>) => boolean, poseHz: number) {
    this.send = send;
    this.every = Math.round(1 / (SIM_STEP * poseHz));
  }

  /** 이번 틱에 트랙 복귀를 했다. */
  recovered(): void {
    this.flags |= POSE_RECOVERED;
  }

  /** 그 틱이 끝난 내 차. 표본을 뜨는 틱이면 그 표본을 돌려준다. */
  take(tick: number, car: Vehicle, distance: number): PoseSample | undefined {
    if (tick % POSE_TICKS !== 0) return undefined;
    // 거리는 f32로 전해지므로 내 것도 f32로: 순위와 간격이 두 화면에서 같게 나온다
    const sample: PoseSample = { tick, frame: frameOf(car), distance: Math.fround(distance), flags: this.flags };
    this.flags = 0;
    this.waiting.push(sample);
    return sample;
  }

  /** 프레임마다 한 번(tick = 지금까지 돈 틱). 보낼 때가 됐으면 모아 둔 것을 보낸다. now면 기다리지 않는다. */
  flush(tick: number, now = false): void {
    const turn = Math.floor(tick / this.every);
    if (this.waiting.length === 0 || (turn === this.sentAt && !now)) return;
    this.sentAt = turn;
    const batch = this.waiting.slice(-POSE_MAX), dropped = this.waiting.slice(0, -POSE_MAX);
    this.waiting = [];
    for (const { flags } of dropped) batch[0]!.flags |= flags;
    if (this.send(encodePoses(batch))) return;
    for (const { flags } of batch) this.flags |= flags;
  }
}
