import { describe, expect, it } from 'vitest';
import { emptySheet, LINE, type Batch, type Line, type Sheet } from '../../online/room/sheet';
import { KeySender } from './keySender';

const keys = (tick: number): Line => ({ tick, kind: LINE.keys, value: 4 });

/** ticks틱 동안 2틱마다(60Hz) 부른다. 돌려주는 것은 보낸 틱과 묶음. */
function drive(ticks: number, { close = false, runners = 2, mine = [] as Line[], sheet = emptySheet(), open = (_t: number): boolean => true, ack = false } = {}): { tick: number; batch: Batch }[] {
  const out: { tick: number; batch: Batch }[] = [];
  let now = 0;
  const sender = new KeySender((batch) => {
    if (!open(now)) return false;
    out.push({ tick: now, batch });
    if (ack) sheet.cov = batch.cov;
    return true;
  }, runners);
  for (now = 2; now <= ticks; now += 2) sender.flush(now, mine.filter((l) => l.tick < now), sheet, null, close);
  return out;
}
const gaps = (sent: { tick: number }[]): number[] => sent.slice(1).map((s, i) => s.tick - sent[i]!.tick);

describe('KeySender: 박자', () => {
  it('떨어져 달리면 0.2초, 가까이 붙으면 0.1초마다', () => {
    expect(new Set(gaps(drive(600)))).toEqual(new Set([24]));
    expect(new Set(gaps(drive(600, { close: true })))).toEqual(new Set([12]));
  });

  it('다섯 명부터는 붙어 있을 때 0.15초마다', () => {
    expect(new Set(gaps(drive(600, { close: true, runners: 5 })))).toEqual(new Set([18]));
  });

  it('키가 바뀌면 바로, 앞의 것과 0.05초는 띄운다', () => {
    const sent = drive(60, { mine: [keys(31), keys(33), keys(35)], ack: true }).map((s) => s.tick);
    expect(sent).toContain(32);
    expect(Math.min(...gaps(sent.map((tick) => ({ tick }))))).toBe(6);
  });
});

describe('KeySender: 다시 싣기', () => {
  it('방이 받은 데부터 모두 싣는다', () => {
    const mine = [keys(3), keys(20), keys(40)], sheet: Sheet = { ...emptySheet(), cov: 10 };
    const last = drive(60, { mine, sheet }).at(-1)!.batch;
    expect(last).toMatchObject({ from: 10, lines: [keys(20), keys(40)] });
    expect(last.cov).toBeGreaterThan(40);
  });

  it('보내지 못한 것은 이어진 뒤 바로 간다', () => {
    const sent = drive(120, { mine: [keys(30)], open: (t) => t < 26 || t > 80 });
    expect(sent.find((s) => s.tick > 26)).toMatchObject({ tick: 82, batch: { from: 0, lines: [keys(30)] } });
  });

  it('아직 돌지 않은 틱의 줄은 다음에 싣는다: 방은 묶음의 구간을 벗어난 줄이 하나라도 있으면 통째로 버린다', () => {
    const out: Batch[] = [], sender = new KeySender((b) => out.push(b) > 0, 2), mine = [keys(3), { tick: 30, kind: LINE.end, value: 0 } as Line];
    sender.flush(30, mine, emptySheet(), null, false);
    sender.flush(36, mine, emptySheet(), null, false);
    expect(out.map(({ cov, lines }) => [cov, lines])).toEqual([[30, [mine[0]]], [36, mine]]);
  });

  it('끝난 것을 방이 받으면 더 보내지 않는다', () => {
    expect(drive(200, { sheet: { ...emptySheet(), cov: Infinity } })).toEqual([]);
  });

  it('지문은 보낼 때까지 들고 있다가 한 번만 싣는다', () => {
    const out: Batch[] = [], sender = new KeySender((b) => out.push(b) > 0, 2), sheet = emptySheet(), mark = { tick: 600, hash: 7 };
    sender.flush(2, [], sheet, null, false);
    sender.flush(4, [], sheet, mark, false);
    sender.flush(26, [], sheet, null, false);
    sender.flush(50, [], sheet, null, false);
    expect(out.map((b) => b.mark)).toEqual([null, mark, null]);
  });
});
