import { ENTRY_BYTES, readEntry, writeEntry, type AiEntry } from './aiEntry';

/**
 * AI의 장부: 이 판에서 사람이 AI에게 끼어든 것 모두(aiEntry). AI는 브라우저마다 돌지만 장부가 같으면 비트까지 같다 → 무엇이 언제 일어난 것으로 칠지는 방이 정한다.
 * 방은 받은 줄을 검사해 차례로 쌓고, 적은 사람까지 모두에게 알리고, 다시 이은 사람에게는 처음부터 준다. 메모리에만 둔다(줄마다 저장하면 하루 저장 한도를 태운다):
 * 그래서 AI가 달리는 판 동안은 방이 쉬지 않는다(roomHost의 stayUp). 방 객체가 다시 시작하면 연결도 모두 끊겨, 다시 이은 모두가 같은 빈 장부에서 이어 간다.
 */

/** 장부의 한 줄: runner = 적은 사람의 순번(race.runners의 자리). */
export type LedgerLine<E extends AiEntry = AiEntry> = E & { runner: number };

/** 브라우저가 든 방의 장부. turn = 처음부터 다시 받은 횟수(달라지면 앞서 읽은 줄을 버린다), refused = 그 뒤로 방이 받지 않았다고 알린 내 줄. */
export interface AiLog {
  readonly turn: number;
  readonly lines: LedgerLine[];
  readonly refused: LedgerLine[];
}
export const emptyLog = (turn = 0): AiLog => ({ turn, lines: [], refused: [] });

/** 방 → 브라우저의 첫 바이트. 자세의 순번 자리라 방 인원보다 큰 값을 쓴다. */
const LEDGER = 0xf0;
/** 장부의 자리 대신 적으면, 실은 줄은 장부에 오르지 못한 것이다. */
const NOWHERE = 0xffff_ffff;
const HEAD = 5;
const LINE = 1 + ENTRY_BYTES;
/** 한 프레임에 싣는 줄의 수(약 76KB). 긴 판의 장부는 나눠 보낸다. */
const FRAME_LINES = 4000;

/** 이보다 늦게 닿은 줄은 받지 않는다(ms): 받으면 남의 화면에서 AI가 그만큼 옛일로 튄다. 시계 차이로 조금 이른 것은 받는다. */
export const LATE_MS = 3000;
const EARLY_MS = 500;
/** 물리의 틱(120Hz, sim/step.ts). 방 서버의 묶음에 물리 파일이 들어가지 않게 값으로 적는다. */
const TICKS_PER_MS = 0.12;
/** 한 판의 줄 수 상한: 여덟 명이 5Hz로 제 자리를 20분 알려도(판의 상한) 들어간다. */
const LINES_MAX = 60_000;
/**
 * 부딪혀 옮겨질 수 있는 가장 먼 거리(m, 0.05초 동안 — 가장 세게 박아도 2m다). 방향 · 빠르기 · 회전은 따로 막지 않는다: 정면으로 세게 박으면
 * 줄에 담기는 끝(i16)까지 가는데, 그런 줄을 버리면 박은 사람의 AI만 밀렸다가 순간 이동한다.
 */
const SHOVE = 5;
/** 사람의 자리: 좌표 m · 빠르기 m/s. */
const FAR = 100_000, FAST = 200;

const within = (max: number, ...values: number[]): boolean => values.every((v) => Math.abs(v) <= max);

function sane(e: AiEntry, ai: number): boolean {
  if (e.ai === null) return within(FAR, e.x, e.y, e.z) && within(FAST, e.speed);
  return e.ai < ai && within(SHOVE, e.x, e.z);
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

  /**
   * 받을 만한 줄만 쌓는다. fits = 적은 사람의 한도(줄마다 한 번 묻는다). news = 모두에게 알릴 프레임, refused = 받지 않은 줄을 적은 사람에게 알릴 프레임
   * — 그 사람은 제 판에 이미 넣었으므로, 늦게 알수록 저 혼자 다르게 달린 AI가 멀리 옮겨진다.
   */
  take(runner: number, entries: readonly AiEntry[], now: number, fits = (): boolean => true): { news: Uint8Array<ArrayBuffer> | undefined; refused: Uint8Array<ArrayBuffer> | undefined } {
    const tick = (now - this.goAt) * TICKS_PER_MS, at = this.lines.length, no: LedgerLine[] = [];
    const inTime = (e: AiEntry): boolean => e.tick >= Math.max(0, tick - LATE_MS * TICKS_PER_MS) && e.tick <= tick + EARLY_MS * TICKS_PER_MS;
    for (const e of entries) (fits() && inTime(e) && this.lines.length < LINES_MAX && sane(e, this.ai) ? this.lines : no).push({ ...e, runner });
    return { news: this.lines.length > at ? encodeLedger(at, this.lines.slice(at)) : undefined, refused: no.length > 0 ? encodeLedger(NOWHERE, no) : undefined };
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

/** 받은 프레임을 장부에 잇는다. 받지 않은 줄은 따로 적어 둔다. 이어지지 않는 것(그 앞을 놓쳤다)은 버린다 — 다시 이으면 처음부터 받는다. */
export function follow(log: AiLog, { at, lines }: { at: number; lines: LedgerLine[] }): AiLog {
  if (at === 0) return { ...emptyLog(log.turn + 1), lines };
  if (at === NOWHERE) log.refused.push(...lines);
  else if (at === log.lines.length) log.lines.push(...lines);
  return log;
}
