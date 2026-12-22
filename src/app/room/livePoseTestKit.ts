import { fromBase64 } from '../../core/base64';
import { createRng } from '../../core/rng';
import { decodePoses, encodePoses, POSE_RECOVERED, POSE_TICKS, type PoseSample } from '../../online/room/poseCodec';
import { decodeInputs } from '../../sim/race/ghostCodec';
import { createGhostPose, type GhostPose } from '../../sim/race/ghostPlayback';
import { frameOf } from '../../sim/race/ghostRecorder';
import type { InputLog, MotionFrame } from '../../sim/race/ghostTypes';
import fixture from '../../sim/race/lapFixture.json';
import { LogPlayer } from '../../sim/race/soloReplay';
import { soloStart, startSoloRun, type SoloKey } from '../../sim/race/soloStart';
import { SIM_STEP } from '../../sim/step';
import { LivePoseBuffer } from './livePoseBuffer';
import { PlayoutDelay } from './playoutDelay';

/** 받은 자세의 재생을 재는 도구: 실제로 달린 한 바퀴를 흉내 낸 인터넷에 흘려 60fps로 그려 보고, 그 틱의 참값과 견준다. */

/** 1ms의 틱. */
export const MS = 1 / (SIM_STEP * 1000);

/** 한 대의 주행: 틱마다의 참값과, 보내는 표본(전송을 거친 값). */
export interface Drive {
  frames: MotionFrame[];
  distance: number[];
  samples: PoseSample[];
}

/** 키보드 한 바퀴(해안, 74.8초)를 다시 달린다. recoverAt = 트랙 복귀를 누른 틱(그 뒤는 다른 주행이 된다). */
export function fixtureLap(recoverAt: number[] = []): Drive {
  const log: InputLog = { ...decodeInputs(fromBase64(fixture.inputs)), recovers: recoverAt };
  const run = startSoloRun(soloStart(fixture as SoloKey));
  const drive: Drive = { frames: [], distance: [], samples: [] };
  let sent = -1;
  const note = (): void => {
    const tick = run.ticks, frame = frameOf(run.vehicle), { distance } = run.progress;
    drive.frames.push(frame);
    drive.distance.push(distance);
    if (tick % POSE_TICKS !== 0) return;
    const flags = recoverAt.some((t) => t >= sent && t < tick) ? POSE_RECOVERED : 0;
    drive.samples.push(...decodePoses(encodePoses([{ tick, frame, distance, flags }]))!);
    sent = tick;
  };
  note();
  new LogPlayer(run, log, note).step(Infinity);
  return drive;
}

/** 한 방향의 인터넷: 묶음은 보낸 차례대로 닿는다. stalls = 멎은 동안(ms). 그사이 보낸 것은 풀리는 순간 한꺼번에 닿는다. */
export interface Net { hz: number; lag: number; jitter: number; stalls?: [from: number, to: number][] }

export function deliver({ samples }: Drive, { hz, lag, jitter, stalls = [] }: Net, seed = 1): { at: number; samples: PoseSample[] }[] {
  const rng = createRng(seed);
  const out: { at: number; samples: PoseSample[] }[] = [];
  let next = 0, last = 0;
  for (let t = 0; next < samples.length; t += 1000 / hz) {
    const from = next;
    while (next < samples.length && samples[next]!.tick / MS <= t) next++;
    if (next === from) continue;
    const free = stalls.find(([a, b]) => t >= a && t < b)?.[1] ?? t;
    last = Math.max(last, free + lag + rng.range(-jitter, jitter));
    out.push({ at: last, samples: samples.slice(from, next) });
  }
  return out;
}

/** 그린 한 장면. */
export interface Shot { tick: number; pose: GhostPose; fade: number; late: boolean }

/** 받는 대로 넣으며 [from, to](ms)를 fps로 그린다. late = 그 틱의 표본이 아직 오지 않아 이어 간 장면. */
export function watch(drive: Drive, net: Net, { seed = 1, from = 0, to = drive.frames.length / MS, fps = 60 } = {}): Shot[] {
  const mail = deliver(drive, net, seed);
  const buffer = new LivePoseBuffer(), delay = new PlayoutDelay(net.hz);
  const shots: Shot[] = [];
  let k = 0;
  for (let t = 0; t < to; t += 1000 / fps) {
    for (; k < mail.length && mail[k]!.at <= t; k++) {
      const now = mail[k]!.at * MS;
      delay.take(mail[k]!.samples, now);
      buffer.push(mail[k]!.samples, now);
    }
    const tick = delay.playAt(t * MS);
    const pose = buffer.poseAt(tick, createGhostPose()), fade = buffer.fadeAt(tick);
    if (t >= from) shots.push({ tick, pose, fade, late: tick > buffer.lastTick });
  }
  return shots;
}

/** 틱 사이까지 낸 참값. */
export function truthAt({ frames }: Drive, tick: number): { x: number; z: number; yaw: number } {
  const t = Math.min(Math.max(0, tick), frames.length - 1), i = Math.min(frames.length - 2, Math.floor(t));
  const a = frames[i]!, b = frames[i + 1]!, u = t - i;
  return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, yaw: a.yaw + turn(a.yaw, b.yaw) * u };
}

const turn = (a: number, b: number): number => {
  const d = b - a;
  return d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
};

/** 이보다 옅은 장면은 어디로 옮겨 앉든 눈에 띄지 않는다. */
const SEEN = 0.3;

/** 보이는 장면마다 참값과의 차이: off = 자리(m), slip = 한 장면에 참값보다 더 움직인 거리(m), spin = 한 장면에 참값보다 더 돈 각(rad). */
export function errors(drive: Drive, shots: readonly Shot[]): { off: number[]; slip: number[]; spin: number[] } {
  const out = { off: [] as number[], slip: [] as number[], spin: [] as number[] };
  let before: { x: number; z: number; yaw: number } | undefined;
  for (const { tick, pose, fade } of shots) {
    const q = truthAt(drive, tick);
    const gap = { x: pose.x - q.x, z: pose.z - q.z, yaw: turn(q.yaw, pose.yaw) };
    if (fade >= SEEN) out.off.push(Math.hypot(gap.x, gap.z));
    if (fade >= SEEN && before) {
      out.slip.push(Math.hypot(gap.x - before.x, gap.z - before.z));
      out.spin.push(Math.abs(turn(before.yaw, gap.yaw)));
    }
    before = fade >= SEEN ? gap : undefined;
  }
  return out;
}

/** 보이는 동안 한 장면의 걸음이 앞 장면의 걸음과 달라진 만큼(m, 높이까지): 툭 튀거나 꺾이면 크다. 참값은 99%가 0.011, 벽에 부딪히면 0.28이다. */
export function jolts(shots: readonly Shot[]): number[] {
  return shots.slice(2).flatMap((c, i) => {
    const a = shots[i]!, b = shots[i + 1]!;
    return Math.min(a.fade, b.fade, c.fade) < SEEN ? [] : [Math.hypot(...(['x', 'y', 'z'] as const).map((key) => c.pose[key] - 2 * b.pose[key] + a.pose[key]))];
  });
}

export function quantile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
}
