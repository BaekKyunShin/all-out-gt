import { LINE, LINES_MAX, type Batch, type Book, type Line, type Mark, type News, type Sheet } from './sheet';

/** 조작 장부의 바이트(모두 작은 끝 먼저). 첫 바이트가 종류다: 방은 묶음과 장부를, 브라우저는 조각과 장부를 받는다. */
const BATCH = 1, NEWS = 2, BOOK = 3;

/** 줄 하나 = 4바이트: 틱 22비트 · 종류 2비트 · 값 8비트. */
const LINE_BYTES = 4, TICK_BITS = 22, KIND_BITS = 2;
const SPAN_BYTES = 8;
/** 끝난 장의 cov. */
const NEVER = 0xffff_ffff;
const KEYS_MAX = 63, ASSISTS_MAX = 2, RUNNERS_MAX = 8, SPANS_MAX = 4000;

class Writer {
  private readonly d: DataView<ArrayBuffer>;
  private o = 0;
  constructor(size: number) {
    this.d = new DataView(new ArrayBuffer(size));
  }
  get bytes(): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.d.buffer);
  }
  u8(v: number): this {
    this.d.setUint8(this.o++, v);
    return this;
  }
  u16(v: number): this {
    this.d.setUint16(this.o, v, true);
    this.o += 2;
    return this;
  }
  u32(v: number): this {
    this.d.setUint32(this.o, v, true);
    this.o += 4;
    return this;
  }
  tick(v: number): this {
    return this.u32(v === Infinity ? NEVER : v);
  }
  lines(lines: readonly Line[]): this {
    for (const { tick, kind, value } of lines) this.u32(tick + kind * 2 ** TICK_BITS + value * 2 ** (TICK_BITS + KIND_BITS));
    return this;
  }
}

/** 넘치게 읽으면 던진다(DataView) → 여는 쪽이 길이를 먼저 보거나 받아 undefined로. */
class Reader {
  private readonly d: DataView;
  private o = 0;
  constructor(bytes: Uint8Array) {
    this.d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get left(): number {
    return this.d.byteLength - this.o;
  }
  u8(): number {
    return this.d.getUint8(this.o++);
  }
  u16(): number {
    this.o += 2;
    return this.d.getUint16(this.o - 2, true);
  }
  u32(): number {
    this.o += 4;
    return this.d.getUint32(this.o - 4, true);
  }
  tick(): number {
    const v = this.u32();
    return v === NEVER ? Infinity : v;
  }
  lines(n: number): Line[] {
    return Array.from({ length: n }, () => {
      const v = this.u32();
      return { tick: v & (2 ** TICK_BITS - 1), kind: ((v >>> TICK_BITS) & 3) as Line['kind'], value: v >>> (TICK_BITS + KIND_BITS) };
    });
  }
}

const HEAD = 1 + 1 + 4 + 4 + 4 + 4, NEWS_HEAD = HEAD + 1 + 1 + 4;

const writeBatch = (w: Writer, { from, cov, assists, mark, lines }: Batch): Uint8Array<ArrayBuffer> =>
  w.u8(assists).u32(from).tick(cov).u32(mark?.tick ?? 0).u32(mark?.hash ?? 0).lines(lines).bytes;

function readBatch(r: Reader): Batch {
  const assists = r.u8(), from = r.u32(), cov = r.tick(), tick = r.u32(), hash = r.u32();
  const mark: Mark | null = tick > 0 ? { tick, hash } : null;
  return { from, cov, assists, mark, lines: r.lines(r.left / LINE_BYTES) };
}

export const encodeBatch = (b: Batch): Uint8Array<ArrayBuffer> => writeBatch(new Writer(HEAD + b.lines.length * LINE_BYTES).u8(BATCH), b);

/** 방이 받은 묶음. 우리 게임이 만들 수 없는 꼴이면 undefined. */
export function openBatch(bytes: Uint8Array): Batch | undefined {
  if (bytes[0] !== BATCH || bytes.length < HEAD || bytes.length > HEAD + LINES_MAX * LINE_BYTES || (bytes.length - HEAD) % LINE_BYTES !== 0) return undefined;
  const r = new Reader(bytes);
  r.u8();
  const b = readBatch(r);
  return b.assists <= ASSISTS_MAX && b.from < b.cov && b.cov < 2 ** TICK_BITS && saneLines(b.lines, b.from, b.cov) ? b : undefined;
}

export const encodeNews = (n: News): Uint8Array<ArrayBuffer> =>
  writeBatch(new Writer(NEWS_HEAD + n.lines.length * LINE_BYTES).u8(NEWS).u8(n.runner).u8(Number(n.late)).u32(n.at), n);

export function openNews(bytes: Uint8Array): News | undefined {
  if (bytes[0] !== NEWS || bytes.length < NEWS_HEAD || (bytes.length - NEWS_HEAD) % LINE_BYTES !== 0) return undefined;
  const r = new Reader(bytes);
  r.u8();
  const runner = r.u8(), late = r.u8() > 0, at = r.u32();
  return { runner, late, at, ...readBatch(r) };
}

export function encodeBook({ seq, at, gathering, sheets }: Book): Uint8Array<ArrayBuffer> {
  const w = new Writer(11 + sheets.reduce((n, s) => n + 9 + s.lines.length * LINE_BYTES + s.spans.length * SPAN_BYTES, 0));
  w.u8(BOOK).u8(sheets.length).u8(Number(gathering)).u32(seq).u32(at);
  for (const { cov, assists, lines, spans } of sheets) {
    w.u8(assists).tick(cov).u16(lines.length).u16(spans.length).lines(lines);
    for (const { from, to } of spans) w.u32(from).u32(to);
  }
  return w.bytes;
}

/** 방과 브라우저가 같이 쓴다. 방은 달리던 PC가 준 것을 읽으므로 꼴을 모두 본다. */
export function openBook(bytes: Uint8Array): Book | undefined {
  if (bytes[0] !== BOOK) return undefined;
  try {
    const r = new Reader(bytes);
    r.u8();
    const n = r.u8(), gathering = r.u8() > 0, seq = r.u32(), at = r.u32();
    if (n > RUNNERS_MAX) return undefined;
    const sheets = Array.from({ length: n }, (): Sheet => {
      const assists = r.u8(), cov = r.tick(), lines = r.u16(), spans = r.u16();
      return { assists, cov, lines: r.lines(lines), spans: Array.from({ length: spans }, () => ({ from: r.u32(), to: r.u32() })) };
    });
    return r.left === 0 && sheets.every(saneSheet) ? { seq, at, gathering, sheets } : undefined;
  } catch {
    return undefined;
  }
}

const saneSheet = ({ cov, assists, lines, spans }: Sheet): boolean =>
  (cov === Infinity || cov < 2 ** TICK_BITS) && assists <= ASSISTS_MAX && lines.length <= LINES_MAX && spans.length <= SPANS_MAX && saneLines(lines, 0, cov) && (cov === Infinity) === (lines.at(-1)?.kind === LINE.end);

/** 틱 차례이고 [from, cov) 안이며, 끝은 맨 뒤에만 있다. */
function saneLines(lines: readonly Line[], from: number, cov: number): boolean {
  let last = from;
  return lines.every(({ tick, kind, value }, i) => {
    const ok = tick >= last && tick < cov && (kind !== LINE.keys || value <= KEYS_MAX) && (kind !== LINE.end || i === lines.length - 1);
    last = tick;
    return ok;
  });
}
