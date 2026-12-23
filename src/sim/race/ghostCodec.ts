import { wrapAngle } from '../../core/math';
import type { SteerMode } from '../vehicle/types';
import type { InputLog, MotionFrame } from './ghostTypes';

/** 움직임 한 프레임 바이트 수: f32 ×3 + i16 ×7 + u8. */
export const FRAME_BYTES = 12 + 14 + 1;
/** 각도 i16 배율(0.0001rad 단위). 방향은 −π~π로 접어 넣으므로 ±31416 안이다. */
const ANGLE = 10000;
const NORMAL = 32767;
/** 속도 i16 배율(0.01m/s 단위): ±327m/s에서 잘린다(어느 차보다 훨씬 빠르다). */
const SPEED = 100;
const MODES: readonly SteerMode[] = ['keyboard', 'analog', 'direct'];

function i16(v: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(v)));
}

function need(view: DataView, end: number): void {
  if (end > view.byteLength) throw new Error('기록 데이터가 잘렸다');
}

/** 움직임 한 프레임을 o부터 FRAME_BYTES만큼 쓴다. 친구 방의 자세 묶음도 같은 바이트를 쓴다 — 바꾸면 저장된 기록을 읽지 못한다. */
export function writeFrame(d: DataView, o: number, f: MotionFrame): void {
  d.setFloat32(o, f.x, true);
  d.setFloat32(o + 4, f.y, true);
  d.setFloat32(o + 8, f.z, true);
  d.setInt16(o + 12, i16(wrapAngle(f.yaw) * ANGLE), true);
  d.setInt16(o + 14, i16(f.nx * NORMAL), true);
  d.setInt16(o + 16, i16(f.nz * NORMAL), true);
  d.setInt16(o + 18, i16(f.bodyPitch * ANGLE), true);
  d.setInt16(o + 20, i16(f.bodyRoll * ANGLE), true);
  d.setInt16(o + 22, i16(f.steer * ANGLE), true);
  d.setInt16(o + 24, i16(f.speed * SPEED), true);
  d.setUint8(o + 26, (f.brake ? 1 : 0) | (f.reverse ? 2 : 0));
}

/** writeFrame이 쓴 한 프레임을 읽는다. 길이는 부르는 쪽이 먼저 본다. */
export function readFrame(d: DataView, o: number): MotionFrame {
  const flags = d.getUint8(o + 26);
  return {
    x: d.getFloat32(o, true),
    y: d.getFloat32(o + 4, true),
    z: d.getFloat32(o + 8, true),
    yaw: d.getInt16(o + 12, true) / ANGLE,
    nx: d.getInt16(o + 14, true) / NORMAL,
    nz: d.getInt16(o + 16, true) / NORMAL,
    bodyPitch: d.getInt16(o + 18, true) / ANGLE,
    bodyRoll: d.getInt16(o + 20, true) / ANGLE,
    steer: d.getInt16(o + 22, true) / ANGLE,
    speed: d.getInt16(o + 24, true) / SPEED,
    brake: (flags & 1) !== 0,
    reverse: (flags & 2) !== 0,
  };
}

export function encodeMotion(frames: readonly MotionFrame[]): Uint8Array {
  const out = new Uint8Array(4 + frames.length * FRAME_BYTES);
  const d = new DataView(out.buffer);
  d.setUint32(0, frames.length, true);
  frames.forEach((f, k) => writeFrame(d, 4 + k * FRAME_BYTES, f));
  return out;
}

export function decodeMotion(bytes: Uint8Array): MotionFrame[] {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  need(d, 4);
  const n = d.getUint32(0, true);
  need(d, 4 + n * FRAME_BYTES);
  const frames: MotionFrame[] = [];
  for (let k = 0; k < n; k++) frames.push(readFrame(d, 4 + k * FRAME_BYTES));
  return frames;
}

/** 조작 한 변화: u32 틱 + f64 ×3 + u8 플래그. */
const CHANGE = 4 + 24 + 1;

/** encodeInputs가 내는 바이트 수(틱 수·변화 수 + 변화 + 복귀 수 + 복귀). 서버는 받은 바이트가 이 길이와 다르면 거른다(뒤에 붙은 군더더기). */
export const inputsByteLength = (log: InputLog): number => 8 + log.changes.length * CHANGE + 4 + log.recovers.length * 4;

export function encodeInputs(log: InputLog): Uint8Array {
  const out = new Uint8Array(inputsByteLength(log));
  const d = new DataView(out.buffer);
  d.setUint32(0, log.ticks, true);
  d.setUint32(4, log.changes.length, true);
  let o = 8;
  for (const c of log.changes) {
    d.setUint32(o, c.tick, true);
    d.setFloat64(o + 4, c.throttle, true);
    d.setFloat64(o + 12, c.brake, true);
    d.setFloat64(o + 20, c.steer, true);
    d.setUint8(o + 28, (c.handbrake ? 1 : 0) | (c.nitro ? 2 : 0) | (MODES.indexOf(c.steerMode) << 2));
    o += CHANGE;
  }
  d.setUint32(o, log.recovers.length, true);
  o += 4;
  for (const t of log.recovers) {
    d.setUint32(o, t, true);
    o += 4;
  }
  return out;
}

export function decodeInputs(bytes: Uint8Array): InputLog {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  need(d, 8);
  const ticks = d.getUint32(0, true);
  const n = d.getUint32(4, true);
  need(d, 8 + n * CHANGE + 4);
  const changes: InputLog['changes'] = [];
  let o = 8;
  for (let k = 0; k < n; k++) {
    const flags = d.getUint8(o + 28);
    const steerMode = MODES[flags >> 2];
    if (!steerMode) throw new Error('알 수 없는 조향 방식');
    changes.push({
      tick: d.getUint32(o, true),
      throttle: d.getFloat64(o + 4, true),
      brake: d.getFloat64(o + 12, true),
      steer: d.getFloat64(o + 20, true),
      handbrake: (flags & 1) !== 0,
      nitro: (flags & 2) !== 0,
      steerMode,
    });
    o += CHANGE;
  }
  const r = d.getUint32(o, true);
  o += 4;
  need(d, o + r * 4);
  const recovers: number[] = [];
  for (let k = 0; k < r; k++) recovers.push(d.getUint32(o + k * 4, true));
  return { changes, recovers, ticks };
}

export function encodeMarks(marks: readonly number[]): Uint8Array {
  const out = new Uint8Array(marks.length * 4);
  const d = new DataView(out.buffer);
  marks.forEach((m, k) => d.setFloat32(k * 4, m, true));
  return out;
}

export function decodeMarks(bytes: Uint8Array): number[] {
  if (bytes.byteLength % 4 !== 0) throw new Error('표지 데이터가 잘렸다');
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: bytes.byteLength / 4 }, (_, k) => d.getFloat32(k * 4, true));
}
