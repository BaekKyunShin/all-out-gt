import type { AiEntry } from '../../online/room/aiEntry';
import { encodePoses, ENTRY_MAX, POSE_MAX, POSE_RECOVERED, POSE_TICKS, type PoseSample } from '../../online/room/poseCodec';
import { frameOf } from '../../sim/race/ghostRecorder';
import { SIM_STEP } from '../../sim/step';
import type { Vehicle } from '../../sim/vehicle/vehicle';

/**
 * 내 차의 자세 보내기(설계 4-4): POSE_TICKS마다 표본 하나를 뜨고, 방이 정한 주기(poseHz)로 묶어 보낸다.
 * 늦은 자세는 쓸모없으므로 보내지 못한 것은 버린다. 다만 트랙 복귀를 했다는 표시는 다음 표본으로 옮긴다 —
 * 잃으면 친구의 화면에서 내 차가 코스를 가로질러 미끄러진다.
 * AI의 장부에 적을 줄은 같은 묶음에 싣고(방의 하루 한도는 메시지 수로 센다), 보내지 못했으면 버리지 않고 다음에 싣는다.
 * AI를 민 것은 보낼 때를 기다리지 않는다 — 친구의 화면에서 그만큼 늦게 밀린다. 그 뒤로는 거기서부터 주기를 세어, 계속 문질러도 메시지가 늘지 않는다.
 */
export class PoseSender {
  private readonly send: (bytes: Uint8Array<ArrayBuffer>) => boolean;
  /** 묶음 사이의 틱. */
  private readonly every: number;
  private waiting: PoseSample[] = [];
  private sentAt = 0;
  /** 보낼 때를 기다리지 않고 보낸 마지막 틱. 그때부터 주기를 센다. */
  private rushedAt?: number;
  private entries: AiEntry[] = [];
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

  /** 장부에 적을 줄. */
  write(entry: AiEntry): void {
    this.entries.push(entry);
  }

  /** 다시 이었다: 방에 닿았는지 모르는 줄까지 처음부터 다시 보낸다. */
  rewrite(entries: AiEntry[]): void {
    this.entries = entries;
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
    const { rushedAt = 0, every } = this, turn = Math.floor((tick - rushedAt) / every);
    const rush = (this.rushedAt === undefined || turn > 0) && this.entries.some((e) => e.ai !== null);
    if ((this.waiting.length === 0 && this.entries.length === 0) || (turn === this.sentAt && !now && !rush)) return;
    if (rush) this.rushedAt = tick;
    this.sentAt = rush ? 0 : turn;
    const batch = this.waiting.slice(-POSE_MAX), dropped = this.waiting.slice(0, -POSE_MAX);
    this.waiting = [];
    for (const { flags } of dropped) batch[0]!.flags |= flags;
    if (this.send(encodePoses(batch, this.entries.slice(0, ENTRY_MAX)))) return void this.entries.splice(0, ENTRY_MAX);
    for (const { flags } of batch) this.flags |= flags;
  }
}
