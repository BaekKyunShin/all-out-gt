/**
 * 조작 장부: 한 판에서 사람마다 무엇을 언제 눌렀는가. 방 서버와 모든 PC가 같은 것을 든다 → 장부가 같으면 레이스도 비트까지 같다(RoomWorld).
 * 방 서버는 물리를 모른다. 받은 것을 잇고, 너무 늦었는지만 도장(at)으로 정한다.
 */

/** 조작 줄의 종류. end = 이 틱부터 달리지 않는다(결승 확정 · 포기 · 마감). */
export const LINE = { keys: 0, boost: 1, recover: 2, end: 3 } as const;
export interface Line {
  tick: number;
  kind: (typeof LINE)[keyof typeof LINE];
  /** keys = 여섯 비트(sim/room/keys.ts), boost = 1/255. 나머지는 0. */
  value: number;
}

/** 조작이 늦어 남과 부딪히지 않는 틱: [from, to). */
export interface Span { from: number; to: number }

/** 한 사람의 장. cov = 이 틱 앞까지 안다(끝났으면 끝없음). */
export interface Sheet {
  cov: number;
  /** 주행 보조 단계(0~2). 물리의 일부라 모두가 알아야 한다. */
  assists: number;
  /** 틱 차례. */
  lines: Line[];
  spans: Span[];
}

/** 판 전체의 지문: 어긋난 PC를 알아채기만 한다. */
export interface Mark { tick: number; hash: number }

/** 브라우저 → 방: [from, cov)의 조작 모두. */
export interface Batch { from: number; cov: number; assists: number; mark: Mark | null; lines: Line[] }

/** 방 → 모두: 장부에 이은 조각. at = 방에 닿은 틱(도장), from = 이은 자리, late = 늦은 틱이 있다. */
export interface News extends Batch { runner: number; at: number; late: boolean }

/** 장부 한 권. seq = 여태 이은 조각의 수: 같은 판에서는 큰 쪽이 작은 쪽을 품는다. */
export interface Book {
  seq: number;
  at: number;
  /** 방이 다시 시작해, 달리던 PC에게서 장부를 되찾는 중이다. */
  gathering: boolean;
  sheets: Sheet[];
}

/** 물리의 틱(120Hz, sim/step.ts). 방 서버의 묶음에 물리 파일이 들어가지 않게 값으로 적는다. */
const TICKS_PER_MS = 0.12;
/** 이보다(틱, 0.35초) 늦게 닿은 조작은 늦은 것이다. */
export const LATE = 42;
/** 늦은 조작이 닿은 뒤로도 이만큼(틱, 0.25초)은 지나간다: 돌아왔다는 소식이 모두에게 닿을 여유. */
export const BACK = 30;
/** 이보다(틱, 0.5초) 앞선 조작은 다음으로 미룬다(지어낸 조작 · 앞선 시계). */
export const EARLY = 60;
/** 한 사람의 줄 수 상한: 판의 상한 20분 내내 초당 10번. */
export const LINES_MAX = 12_000;
/** 다시 시작한 방이 장부를 되찾는 시간(ms). */
export const GATHER_MS = 3000;

export const emptySheet = (): Sheet => ({ cov: 0, assists: 0, lines: [], spans: [] });

/** 조각을 장에 잇는다(방과 브라우저가 같은 이 코드를 돈다). 새것이 없으면 false. */
export function extend(sheet: Sheet, { at, cov, assists, late, lines }: News): boolean {
  if (cov <= sheet.cov) return false;
  if (sheet.cov === 0) sheet.assists = assists;
  if (late) {
    const last = sheet.spans.at(-1), to = at + BACK;
    if (last && last.to >= sheet.cov) last.to = Math.max(last.to, to);
    else sheet.spans.push({ from: sheet.cov, to });
  }
  sheet.lines.push(...lines);
  sheet.cov = lines.at(-1)?.kind === LINE.end ? Infinity : cov;
  return true;
}

/** 두 장이 처음 달라지는 틱(같으면 끝없음). */
export function splitAt(a: Sheet, b: Sheet): number {
  if (a.assists !== b.assists) return 0;
  let at = a.cov === b.cov ? Infinity : Math.min(a.cov, b.cov);
  for (let i = 0; i < Math.max(a.lines.length, b.lines.length); i++) {
    const p = a.lines[i], q = b.lines[i];
    if (p && q && p.tick === q.tick && p.kind === q.kind && p.value === q.value) continue;
    at = Math.min(at, p?.tick ?? Infinity, q?.tick ?? Infinity);
    break;
  }
  for (let i = 0; i < Math.max(a.spans.length, b.spans.length); i++) {
    const p = a.spans[i], q = b.spans[i];
    if (p && q && p.from === q.from && p.to === q.to) continue;
    return Math.min(at, p && q && p.from === q.from ? Math.min(p.to, q.to) : Math.min(p?.from ?? Infinity, q?.from ?? Infinity));
  }
  return at;
}

/** 방이 이 틱까지 적었을 수 있는 장인가. 되찾는 장부는 PC가 준 것이라, 앞선 도장이나 끝없는 늦은 구간이 섞이면 판 끝까지 아무도 부딪히지 않는다. */
function plausible({ cov, lines, spans }: Sheet, latest: number): boolean {
  const known = cov === Infinity ? lines.at(-1)!.tick : cov;
  return known <= latest && spans.every(({ from, to }, i) => from > (spans[i - 1]?.to ?? -1) && to > from && to <= latest);
}

/** 방이 드는 한 판의 장부. */
export class SheetBook implements Book {
  readonly goAt: number;
  seq = 0;
  at = 0;
  gathering: boolean;
  sheets: Sheet[];
  private readonly gatherUntil: number;

  /** now가 출발 뒤면 방이 다시 시작한 것이다: 장부를 되찾을 때까지 아무 조작도 받지 않는다. */
  constructor(goAt: number, runners: number, now: number) {
    this.goAt = goAt;
    this.sheets = Array.from({ length: runners }, emptySheet);
    this.gathering = now > goAt;
    this.gatherUntil = now + GATHER_MS;
  }

  /** 달리던 PC가 든 장부. true면 그것으로 바꿨다(모두에게 처음부터 다시 준다). */
  restore(book: Book, now: number): boolean {
    this.settle(now);
    if (!this.gathering || book.seq <= this.seq || book.sheets.length !== this.sheets.length) return false;
    const latest = this.tickAt(now) + EARLY;
    if (book.at > latest || !book.sheets.every((sheet) => plausible(sheet, latest))) return false;
    this.seq = book.seq;
    this.at = Math.max(this.at, book.at);
    this.sheets = book.sheets;
    return true;
  }

  /** 받은 묶음을 장부에 잇는다. 모두에게 알릴 조각을 돌려준다(이을 것이 없으면 없음 — 다음 묶음이 다시 싣는다). */
  take(runner: number, { from, cov, assists, mark, lines }: Batch, now: number): News | undefined {
    this.settle(now);
    const sheet = this.sheets[runner];
    if (!sheet || this.gathering || from > sheet.cov) return undefined;
    this.at = Math.max(this.at, this.tickAt(now));
    const was = sheet.cov, until = Math.min(cov, this.at + EARLY);
    const fresh = lines.filter((l) => l.tick >= was && l.tick < until);
    if (until <= was || sheet.lines.length + fresh.length > LINES_MAX) return undefined;
    return this.add(sheet, { runner, at: this.at, from: was, cov: until, assists, mark, late: Math.min(until, this.at - LATE) > was, lines: fresh });
  }

  /** 방이 그만둔 것으로 친 사람: 아는 데까지에서 끝낸다. 벌써 끝났으면 없음. */
  quit(runner: number, now: number): News | undefined {
    this.settle(now);
    const sheet = this.sheets[runner]!, { cov, assists } = sheet;
    if (this.gathering || cov === Infinity) return undefined;
    this.at = Math.max(this.at, this.tickAt(now));
    return this.add(sheet, { runner, at: this.at, from: cov, cov: cov + 1, assists, mark: null, late: false, lines: [{ tick: cov, kind: LINE.end, value: 0 }] });
  }

  private add(sheet: Sheet, news: News): News {
    extend(sheet, news);
    this.seq++;
    return news;
  }

  private settle(now: number): void {
    if (now >= this.gatherUntil) this.gathering = false;
  }

  private tickAt(now: number): number {
    return Math.max(0, Math.floor((now - this.goAt) * TICKS_PER_MS));
  }
}
