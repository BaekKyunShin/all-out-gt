import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiEntry } from '../../online/room/aiEntry';
import { emptyLog, type AiLog, type LedgerLine } from '../../online/room/ledger';
import { AiBook } from './aiBook';
import type { AiRewind } from './aiRewind';

/** 내 판의 장부를 방의 장부에 맞춘다. 판(AiRewind)에 무엇을 넣고 빼는지만 본다. */

const hit = (tick: number, ai = 0): AiEntry => ({ tick, ai, x: 0.1, z: 0, yaw: 0, vx: 1, vz: 0, yawRate: 0 });
const by = (runner: number, e: AiEntry): LedgerLine => ({ ...e, runner });
const ME = 1;
let play: { add: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> }, book: AiBook, log: AiLog;
/** 넣은 줄(+)과 뺀 줄(-): 사람.틱. */
let did: string[];
beforeEach(() => {
  did = [];
  const note = (sign: string) => vi.fn((l: LedgerLine) => void did.push(`${sign}${l.runner}.${l.tick}`));
  play = { add: note('+'), remove: note('-') };
  book = new AiBook(play as unknown as AiRewind, ME);
  log = emptyLog();
});
const follow = (tick: number, on = true, closed = false): AiEntry[] | undefined => book.follow(log, tick, on, closed);

describe('AiBook', () => {
  it('남의 줄은 넣고, 내 줄은 이미 넣었으므로 그대로 둔다', () => {
    book.wrote(hit(10));
    log.lines.push(by(0, hit(8)), by(ME, hit(10)));
    follow(20);
    expect(did).toEqual(['+0.8']);
    log.lines.push(by(2, hit(12)));
    follow(22);
    follow(24);
    follow(2000);
    expect(did).toEqual(['+0.8', '+2.12']);
  });

  it('내 줄과 열쇠가 같고 값이 다른 줄이 장부에 오르면 장부의 것으로 바꾼다: 남들은 그것을 쓴다', () => {
    book.wrote(hit(10));
    const other = by(ME, { ...hit(10), vx: 3 } as AiEntry);
    log.lines.push(other);
    follow(20);
    expect(did).toEqual(['-1.10', '+1.10']);
    expect(play.add).toHaveBeenCalledWith(other);
    follow(2000);
    expect(did).toHaveLength(2);
  });

  it('두 번 오른 줄은 첫 줄만 쓴다', () => {
    log.lines.push(by(0, hit(8)), by(0, { ...hit(8), x: 3 } as AiEntry));
    follow(20);
    expect(did).toEqual(['+0.8']);
  });

  it('방이 받지 않은 내 줄은 도로 뺀다. 끊긴 동안에는 알 수 없으므로 두었다가, 다시 잇고 장부를 받은 뒤에 가린다', () => {
    follow(1);
    book.wrote(hit(10));
    follow(10 + 539);
    expect(did).toEqual([]);
    follow(10 + 541);
    expect(did).toEqual(['-1.10']);
    book.wrote(hit(600));
    follow(610, false);
    follow(3000, false);
    follow(3010);
    expect(did).toEqual(['-1.10']);
    follow(3140);
    expect(did).toEqual(['-1.10', '-1.600']);
  });

  it('다시 이으면 방에 닿았는지 모르는 줄을 다시 보낸다. 방이 받아 줄 만큼 새것만', () => {
    expect(follow(1)).toEqual([]);
    book.wrote(hit(100));
    book.wrote(hit(500));
    expect(follow(505)).toBeUndefined();
    expect(follow(510, false)).toBeUndefined();
    expect(follow(600)).toEqual([hit(500)]);
    expect(follow(602)).toBeUndefined();
  });

  it('처음부터 다시 받은 장부에 없는 줄은 뺀다(방 객체가 다시 시작했다)', () => {
    log.lines.push(by(0, hit(8)), by(2, hit(9)));
    follow(20);
    did = [];
    log = { ...emptyLog(1), lines: [by(2, hit(9)), by(0, hit(30))] };
    follow(40);
    expect(did).toEqual(['-0.8', '+0.30']);
  });

  it('다시 받은 장부에 열쇠가 같고 값이 다른 줄이 있으면 새것으로 바꾼다. 거기서도 첫 줄을 쓴다', () => {
    const [old, first] = [1, 2].map((vx) => by(0, { ...hit(8), vx } as AiEntry)) as [LedgerLine, LedgerLine];
    log.lines.push(old, by(2, hit(9)));
    follow(20);
    did = [];
    log = { ...emptyLog(1), lines: [first, old, by(2, hit(9))] };
    follow(22);
    expect(did).toEqual(['-0.8', '+0.8']);
    expect(play.add).toHaveBeenLastCalledWith(first);
  });

  it('방이 받지 않았다고 알리면 그 줄을 바로 뺀다. 다시 보낸 것이라 이미 장부에 있으면 그대로 둔다', () => {
    for (const t of [10, 12, 14]) book.wrote(hit(t));
    log.lines.push(by(ME, hit(10)));
    log.refused.push(by(ME, hit(10)), by(ME, hit(12)));
    follow(20);
    expect(did).toEqual(['-1.12']);
    log.refused.push(by(ME, hit(14)));
    follow(22);
    follow(2000);
    expect(did).toEqual(['-1.12', '-1.14']);
    log = emptyLog(1);
    follow(2002);
    book.wrote(hit(2003));
    log.refused.push(by(ME, hit(2003)));
    follow(2004);
    expect(did.at(-1)).toBe('-1.2003');
  });

  it('판이 닫히면 장부에 오르지 않은 내 줄을 모두 뺀다: 결과는 장부에 있는 것만으로 정한다', () => {
    book.wrote(hit(10));
    book.wrote(hit(12));
    log.lines.push(by(ME, hit(10)));
    follow(14, true, true);
    expect(did).toEqual(['-1.12']);
  });
});
