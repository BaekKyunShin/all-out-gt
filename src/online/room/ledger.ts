import { ENTRY_BYTES, readEntry, writeEntry, type AiEntry } from './aiEntry';

/**
 * AI의 장부: 이 판에서 사람이 AI에게 끼어든 것 모두(aiEntry). AI는 브라우저마다 돌지만 장부가 같으면 비트까지 같다 → 무엇이 언제 일어난 것으로 칠지는 방이 정한다.
 * 방은 받은 줄을 검사해 차례로 쌓고, 적은 사람까지 모두에게 알리고, 다시 이은 사람에게는 처음부터 준다. 메모리에만 둔다(줄마다 저장하면 하루 저장 한도를 태운다):
 * 방 객체가 판 도중에 다시 시작하면 장부는 빈 채로 이어지고, 모두가 그 빈 장부를 따르므로 그래도 같다.
 */

/** 장부의 한 줄: runner = 적은 사람의 순번(race.runners의 자리). */
export type LedgerLine<E extends AiEntry = AiEntry> = E & { runner: number };

/** 브라우저가 든 방의 장부. turn = 처음부터 다시 받은 횟수(달라지면 앞서 읽은 줄을 버린다). */
export interface AiLog {
  readonly turn: number;
  readonly lines: LedgerLine[];
}

/** 방 → 브라우저의 첫 바이트. 자세의 순번 자리라 방 인원보다 큰 값을 쓴다. */
const LEDGER = 0xf0;
const HEAD = 5;
const LINE = 1 + ENTRY_BYTES;
/** 한 프레임에 싣는 줄의 수(약 76KB). 긴 판의 장부는 나눠 보낸다. */
const FRAME_LINES = 4000;

/** 이보다 늦게 닿은 줄은 받지 않는다(ms): 받으면 남의 화면에서 AI가 그만큼 옛일로 튄다. 시계 차이로 조금 이른 것은 받는다. */
export const LATE_MS = 3000;
const EARLY_MS = 500;
const TICKS_PER_MS = 0.12;
/** 한 판의 줄 수 상한: 여덟 명이 5Hz로 제 자리를 20분 알려도(판의 상한) 들어간다. */
const LINES_MAX = 60_000;
/** 부딪혀 달라질 수 있는 가장 큰 값(0.05초 동안): 자리 m · 방향 rad · 빠르기 m/s · 회전 rad/s. 사람의 자리는 좌표 m · 빠르기 m/s. */
const SHOVE = 5, TWIST = 1, PUSH = 60, SPIN = 10, FAR = 100_000, FAST = 200;

const within = (max: number, ...values: number[]): boolean => values.every((v) => Math.abs(v) <= max);

function sane(e: AiEntry, ai: number): boolean {
  if (e.ai === null) return within(FAR, e.x, e.y, e.z) && within(FAST, e.speed);
  return e.ai < ai && within(SHOVE, e.x, e.z) && within(TWIST, e.yaw) && within(PUSH, e.vx, e.vz) && within(SPIN, e.yawRate);
}

/** 방이 드는 한 판의 장부. */
export class Ledger {
  readonly goAt: number;
  readonly lines: LedgerLine[] = [];
  private readonly ai: number;

  constructor({ goAt, ai }: { goAt: number; ai: readonly number[] }) {
    this.goAt = goAt;
    this.ai = ai.length;
  }

  /** 받을 만한 줄만 쌓고, 모두에게 알릴 프레임을 낸다(하나도 없으면 undefined). */
  take(runner: number, entries: readonly AiEntry[], now: number): Uint8Array<ArrayBuffer> | undefined {
    const tick = (now - this.goAt) * TICKS_PER_MS, at = this.lines.length;
    for (const e of entries) {
      if (e.tick < Math.max(0, tick - LATE_MS * TICKS_PER_MS) || e.tick > tick + EARLY_MS * TICKS_PER_MS) continue;
      if (this.lines.length < LINES_MAX && sane(e, this.ai)) this.lines.push({ ...e, runner });
    }
    return this.lines.length > at ? encodeLedger(at, this.lines.slice(at)) : undefined;
  }

  /** 처음부터 모두. 빈 장부도 알린다 — 끊긴 사이 제 화면에만 넣어 둔 줄을 버릴 때를 안다. */
  all(): Uint8Array<ArrayBuffer>[] {
    const frames = [encodeLedger(0, this.lines.slice(0, FRAME_LINES))];
    for (let at = FRAME_LINES; at < this.lines.length; at += FRAME_LINES) frames.push(encodeLedger(at, this.lines.slice(at, at + FRAME_LINES)));
    return frames;
  }
}

/** at = 첫 줄이 장부의 몇 번째인가(0이면 처음부터 다시). */
export function encodeLedger(at: number, lines: readonly LedgerLine[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(HEAD + lines.length * LINE), d = new DataView(out.buffer);
  d.setUint8(0, LEDGER);
  d.setUint32(1, at, true);
  lines.forEach((line, k) => {
    d.setUint8(HEAD + k * LINE, line.runner);
    writeEntry(d, HEAD + k * LINE + 1, line);
  });
  return out;
}

export function openLedger(bytes: Uint8Array): { at: number; lines: LedgerLine[] } | undefined {
  const n = (bytes.length - HEAD) / LINE;
  if (bytes[0] !== LEDGER || n < 0 || !Number.isInteger(n)) return undefined;
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { at: d.getUint32(1, true), lines: Array.from({ length: n }, (_, k) => ({ ...readEntry(d, HEAD + k * LINE + 1), runner: d.getUint8(HEAD + k * LINE) })) };
}

/** 받은 프레임을 장부에 잇는다. 이어지지 않는 것(그 앞을 놓쳤다)은 버린다 — 다시 이으면 처음부터 받는다. */
export function follow(log: AiLog, { at, lines }: { at: number; lines: LedgerLine[] }): AiLog {
  if (at === 0) return { turn: log.turn + 1, lines };
  if (at === log.lines.length) log.lines.push(...lines);
  return log;
}
