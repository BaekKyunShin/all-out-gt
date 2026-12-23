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
export interface Shot { tick: number; pose: GhostPose; fade: number }

/** 게임처럼 출발 자리를 먼저 넣고, 받는 대로 넣으며 [from, to](ms)를 fps로 「지금 틱」에 그린다. */
export function watch(drive: Drive, net: Net, { seed = 1, from = 0, to = drive.frames.length / MS, fps = 60 } = {}): Shot[] {
  const mail = deliver(drive, net, seed);
  const buffer = new LivePoseBuffer();
  buffer.push([{ ...drive.samples[0]!, flags: 0 }], 0);
  const shots: Shot[] = [];
  let k = 0;
  for (let t = 0; t < to; t += 1000 / fps) {
    const tick = t * MS;
    for (; k < mail.length && mail[k]!.at <= t; k++) buffer.push(mail[k]!.samples, tick);
    const pose = buffer.poseAt(tick, createGhostPose()), fade = buffer.fadeAt(tick);
    if (t >= from) shots.push({ tick, pose, fade });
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

/** 보이는 장면마다 그 틱의 참값과의 차이(m): off = 자리, lead = 그 가운데 가던 쪽으로 앞(+) · 뒤(-). */
export function errors(drive: Drive, shots: readonly Shot[]): { off: number[]; lead: number[] } {
  const seen = shots.filter((s) => s.fade >= SEEN).map(({ tick, pose }) => {
    const q = truthAt(drive, tick), a = truthAt(drive, tick - 1), b = truthAt(drive, tick + 1), dx = pose.x - q.x, dz = pose.z - q.z;
    return { off: Math.hypot(dx, dz), lead: (dx * (b.x - a.x) + dz * (b.z - a.z)) / (Math.hypot(b.x - a.x, b.z - a.z) || 1) };
  });
  return { off: seen.map((e) => e.off), lead: seen.map((e) => e.lead) };
}

/** 보이는 채로 이어지는 세 장면마다. */
const triples = <T>(shots: readonly Shot[], of: (a: GhostPose, b: GhostPose, c: GhostPose) => T): T[] => shots.slice(2).flatMap((c, i) => {
  const a = shots[i]!, b = shots[i + 1]!;
  return Math.min(a.fade, b.fade, c.fade) < SEEN ? [] : [of(a.pose, b.pose, c.pose)];
});

/** 한 장면의 걸음이 앞 장면의 걸음과 달라진 만큼(m, 높이까지): 툭 튀거나 꺾이면 크다. 참값은 99%가 0.011, 벽에 부딪히면 0.28이다. */
export const jolts = (shots: readonly Shot[]): number[] => triples(shots, (a, b, c) => Math.hypot(...(['x', 'y', 'z'] as const).map((key) => c[key] - 2 * b[key] + a[key])));

/** 한 장면에 돈 각이 앞 장면과 달라진 만큼(rad). 참값은 99%가 0.003, 벽에 부딪히면 0.16이다. */
export const twists = (shots: readonly Shot[]): number[] => triples(shots, (a, b, c) => Math.abs(turn(b.yaw, c.yaw) - turn(a.yaw, b.yaw)));

export function quantile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
}
