import { wrapAngle } from '../../core/math';

/**
 * AI의 장부에 적는 한 줄. AI는 모든 PC가 저마다 돌리되, 사람이 끼어든 것(부딪힘 · 앞을 달림)을 이 줄로 방에 알려 모두가 같은 틱에 똑같이 넣는다
 * → 자세를 주고받지 않아도 비트까지 같은 AI가 달린다. 보낸 쪽도 반올림한 값(roundEntry)을 쓴다.
 * 바이트(18): 틱 u24 · 무엇 u8(AI 번호, 사람이 달린 자리면 SIGHT) · 값 14B, 리틀 엔디언. 바꾸면 ROOM_PROTOCOL을 올린다.
 */

/** 그 틱에 그 AI가 사람의 차와 부딪혀 달라진 것: 자리(m) · 방향(rad) · 빠르기(m/s · rad/s). */
export interface AiHit {
  tick: number;
  ai: number;
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  yawRate: number;
}

/** 그 틱에 사람의 차가 있던 자리. AI가 보고 비키거나 뒤에서 기다린다. */
export interface Sight {
  tick: number;
  ai: null;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
}

export type AiEntry = AiHit | Sight;

export const ENTRY_BYTES = 18;
const SIGHT = 0xff;
const TICK_MAX = 0xffffff;
/** i16 한 칸의 크기: 1mm(±32m) · 0.0001rad · 2mm/s(±65m/s) · 0.0005rad/s(±16rad/s). 사람의 자리와 빠르기는 1cm(좌표는 i32, 높이는 ±327m). */
const SPOT = 1000, ANGLE = 10_000, PUSH = 500, SPIN = 2000, CM = 100;

/** 반올림이 π를 넘기면 읽은 쪽이 다시 적을 때 부호가 바뀐다 → 두 번 반올림해도 같은 값이게 그 안에서 멈춘다. */
const TURN = 31_415;

const i16 = (v: number): number => Math.max(-32_768, Math.min(32_767, Math.round(v)));

export function writeEntry(d: DataView, o: number, e: AiEntry): void {
  d.setUint32(o, Math.min(e.tick, TICK_MAX) | 0, true);
  if (e.ai === null) {
    d.setUint8(o + 3, SIGHT);
    d.setInt32(o + 4, Math.round(e.x * CM), true);
    d.setInt32(o + 8, Math.round(e.z * CM), true);
    [e.y * CM, Math.max(-TURN, Math.min(TURN, wrapAngle(e.yaw) * ANGLE)), e.speed * CM].forEach((v, k) => d.setInt16(o + 12 + 2 * k, i16(v), true));
    return;
  }
  d.setUint8(o + 3, e.ai);
  [e.x * SPOT, e.z * SPOT, e.yaw * ANGLE, e.vx * PUSH, e.vz * PUSH, e.yawRate * SPIN].forEach((v, k) => d.setInt16(o + 4 + 2 * k, i16(v), true));
}

export function readEntry(d: DataView, o: number): AiEntry {
  const tick = d.getUint32(o, true) & TICK_MAX, ai = d.getUint8(o + 3), at = (k: number): number => d.getInt16(o + 4 + 2 * k, true);
  if (ai === SIGHT) return { tick, ai: null, x: d.getInt32(o + 4, true) / CM, y: at(4) / CM, z: d.getInt32(o + 8, true) / CM, yaw: at(5) / ANGLE, speed: at(6) / CM };
  return { tick, ai, x: at(0) / SPOT, z: at(1) / SPOT, yaw: at(2) / ANGLE, vx: at(3) / PUSH, vz: at(4) / PUSH, yawRate: at(5) / SPIN };
}

/** 보내는 꼴로 반올림한 줄. */
export function roundEntry<E extends AiEntry>(e: E): E {
  const d = new DataView(new ArrayBuffer(ENTRY_BYTES));
  writeEntry(d, 0, e);
  return readEntry(d, 0) as E;
}
