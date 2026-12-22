import { FRAME_BYTES, readFrame, writeFrame } from '../../sim/race/ghostCodec';
import type { MotionFrame } from '../../sim/race/ghostTypes';
import { ROOM_MAX } from './protocol';

/**
 * 자세 묶음(설계 4-4): 각자 PC가 자기 차의 표본을 묶어 이진 프레임으로 보내고, 방은 풀지 않은 채 앞에 순번 한 바이트만 붙여 나머지에게 넘긴다.
 * 바이트: 종류 u8 · 개수 u8 · 표본 [틱 u32 · 움직임 27B(저장된 기록과 같다) · 달린 거리 f32 · 표시 u8], 리틀 엔디언. 바꾸면 ROOM_PROTOCOL을 올린다.
 * 받는 쪽은 낯선 바이트를 읽으므로 던지지 않고 undefined를 낸다.
 */

/** 한 순간의 내 차. */
export interface PoseSample {
  /** 출발 신호부터 센 물리 틱. */
  tick: number;
  frame: MotionFrame;
  /** 출발선부터 달린 거리(m). 출발선 뒤에서는 음수다. */
  distance: number;
  /** 표시(비트): POSE_RECOVERED. */
  flags: number;
}

/** 표본 사이의 틱(초당 15개 — 10Hz로 보내면 묶음에 한두 개, 5Hz면 세 개가 실린다). 보내는 쪽은 이 배수의 틱만 싣고, 순위도 그 틱끼리 견준다. */
export const POSE_TICKS = 8;
/** 묶음 하나의 표본 수 상한(254바이트 — 방이 받는 이진 프레임 상한 256 안). */
export const POSE_MAX = 7;
/** 앞 표본 뒤로 트랙 복귀를 했다: 두 표본 사이를 잇지 않고 건너뛴다(이으면 차가 코스를 가로질러 미끄러진다). */
export const POSE_RECOVERED = 1;

/** 종류 바이트. 지금은 자세뿐이다. */
const KIND_POSES = 1;
const HEAD = 2;
const FRAME_AT = 4;
const DISTANCE_AT = FRAME_AT + FRAME_BYTES;
const FLAGS_AT = DISTANCE_AT + 4;
const SAMPLE = FLAGS_AT + 1;
/** 좌표와 거리의 한계(m). 어느 트랙보다 훨씬 크고, 넘으면 깨졌거나 지어낸 값이다. */
const FAR = 100_000;

/** NaN · 무한대도 여기서 걸린다. */
const isNear = (v: number): boolean => Math.abs(v) <= FAR;

/** 표본 1~POSE_MAX개를 묶는다. 개수가 틀리면 부르는 쪽의 잘못이라 던진다. 틱은 오름차순이어야 받는 쪽이 읽는다. */
export function encodePoses(samples: readonly PoseSample[]): Uint8Array<ArrayBuffer> {
  if (samples.length === 0 || samples.length > POSE_MAX) throw new Error(`자세 묶음은 1~${POSE_MAX}개다: ${samples.length}개`);
  const out = new Uint8Array(HEAD + samples.length * SAMPLE);
  const d = new DataView(out.buffer);
  d.setUint8(0, KIND_POSES);
  d.setUint8(1, samples.length);
  samples.forEach((s, k) => {
    const o = HEAD + k * SAMPLE;
    d.setUint32(o, s.tick, true);
    writeFrame(d, o + FRAME_AT, s.frame);
    d.setFloat32(o + DISTANCE_AT, s.distance, true);
    d.setUint8(o + FLAGS_AT, s.flags);
  });
  return out;
}

/** 자세 묶음의 꼴인가(종류 · 개수 · 길이만). 방 서버가 풀지 않고 버릴 것을 고르는 값싼 검사다. */
export function isPoseBatch(bytes: Uint8Array): boolean {
  const n = bytes[1];
  return bytes[0] === KIND_POSES && n !== undefined && n >= 1 && n <= POSE_MAX && bytes.length === HEAD + n * SAMPLE;
}

/** 묶음 → 표본(틱 오름차순). 하나라도 틀리면 묶음째 버린다. */
export function decodePoses(bytes: Uint8Array): PoseSample[] | undefined {
  if (!isPoseBatch(bytes)) return undefined;
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples: PoseSample[] = [];
  let last = -1;
  for (let o = HEAD; o < bytes.length; o += SAMPLE) {
    const tick = d.getUint32(o, true);
    const frame = readFrame(d, o + FRAME_AT);
    const distance = d.getFloat32(o + DISTANCE_AT, true);
    if (tick <= last || !isNear(frame.x) || !isNear(frame.y) || !isNear(frame.z) || !isNear(distance)) return undefined;
    samples.push({ tick, frame, distance, flags: d.getUint8(o + FLAGS_AT) });
    last = tick;
  }
  return samples;
}

/** 방이 나머지에게 넘길 프레임: 앞에 보낸 사람의 순번(race.runners의 자리)을 붙인다. 선수 번호는 한 바이트를 넘는다. */
export function relayFrame(runner: number, bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(1 + bytes.length);
  out[0] = runner;
  out.set(bytes, 1);
  return out;
}

/** 방이 넘긴 프레임 → 누구의 표본인가. 이 판의 달리는 사람 수 안인지는 부르는 쪽이 본다(여기서는 방 인원까지만). */
export function openRelay(bytes: Uint8Array): { runner: number; samples: PoseSample[] } | undefined {
  const runner = bytes[0];
  if (runner === undefined || runner >= ROOM_MAX) return undefined;
  const samples = decodePoses(bytes.subarray(1));
  return samples && { runner, samples };
}
