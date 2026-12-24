import { describe, expect, it } from 'vitest';
import { BACK, EARLY, emptySheet, extend, GATHER_MS, LATE, LINE, SheetBook, splitAt, type Batch, type Book, type Line, type Sheet, type News } from './sheet';

const GO = 1_000_000;
/** 출발 신호 뒤 tick틱이 지난 서버 시각. */
const at = (tick: number): number => GO + Math.ceil(tick / 0.12);
const keys = (tick: number, value = 4): Line => ({ tick, kind: LINE.keys, value });
const end = (tick: number): Line => ({ tick, kind: LINE.end, value: 0 });
const batch = (from: number, cov: number, ...lines: Line[]): Batch => ({ from, cov, assists: 1, mark: null, lines });
const open = (runners = 2): SheetBook => new SheetBook(GO, runners, GO - 5000);
/** 0번이 to틱까지 제때 달린 장부. */
function ridden(to: number): SheetBook {
  const book = open();
  for (let t = 20; t <= to; t += 20) book.take(0, batch(t - 20, t), at(t));
  return book;
}

describe('SheetBook: 잇기', () => {
  it('이은 조각을 돌려주고 seq가 하나 오른다', () => {
    const book = open();
    expect(book.take(0, batch(0, 10, keys(3)), at(12))).toEqual({ runner: 0, at: 12, from: 0, cov: 10, assists: 1, mark: null, late: false, lines: [keys(3)] });
    expect(book.seq).toBe(1);
    expect(book.sheets[0]).toEqual({ cov: 10, assists: 1, lines: [keys(3)], spans: [] });
  });

  it('겹쳐 온 앞부분은 버리고 뒤만 잇는다: 한 번 적은 틱은 바뀌지 않는다', () => {
    const book = open();
    book.take(0, batch(0, 10, keys(3)), at(12));
    expect(book.take(0, batch(0, 20, keys(3, 63), keys(15)), at(22))).toMatchObject({ from: 10, cov: 20, lines: [keys(15)] });
    expect(book.sheets[0]!.lines).toEqual([keys(3), keys(15)]);
  });

  it('앞이 비었거나 새것이 없으면 받지 않는다', () => {
    const book = open();
    book.take(0, batch(0, 10), at(12));
    expect(book.take(0, batch(11, 20), at(22))).toBeUndefined();
    expect(book.take(0, batch(0, 10), at(22))).toBeUndefined();
    expect(book.seq).toBe(1);
  });

  it('주행 보조 단계는 첫 조각의 것으로 굳는다', () => {
    const book = open();
    book.take(0, batch(0, 10), at(12));
    book.take(0, { ...batch(10, 20), assists: 2 }, at(22));
    expect(book.sheets[0]!.assists).toBe(1);
  });

  it('앞선 조작은 0.5초까지만 받고 나머지는 다음으로 미룬다', () => {
    const book = open();
    expect(book.take(0, batch(0, 100, keys(50), keys(80)), at(10))).toMatchObject({ cov: 10 + EARLY, lines: [keys(50)] });
  });

  it('끝을 적으면 그 뒤로는 아무것도 받지 않는다', () => {
    const book = open();
    expect(book.take(0, batch(0, 11, end(10)), at(12))).toMatchObject({ cov: 11 });
    expect(book.sheets[0]!.cov).toBe(Infinity);
    expect(book.take(0, batch(0, 30, keys(20)), at(32))).toBeUndefined();
  });
});

describe('SheetBook: 늦음', () => {
  it('0.35초까지는 제때, 넘으면 늦은 것이다', () => {
    const one = open(), two = open();
    expect(one.take(0, batch(0, 100), at(LATE))!.late).toBe(false);
    expect(two.take(0, batch(0, 100), at(LATE + 1))!.late).toBe(true);
  });

  it('늦음은 겹쳐 실은 앞부분이 아니라 새로 이은 틱으로 본다', () => {
    const book = ridden(200);
    expect(book.take(0, batch(0, 230), at(240))!.late).toBe(false);
    expect(book.sheets[0]!.spans).toEqual([]);
  });

  it('늦은 구간은 이은 자리부터 도장 뒤 0.25초까지, 잇달아 늦으면 하나로 늘어난다', () => {
    const book = ridden(100);
    book.take(0, batch(100, 160), at(200));
    expect(book.sheets[0]!.spans).toEqual([{ from: 100, to: 200 + BACK }]);
    book.take(0, batch(160, 210), at(250));
    expect(book.sheets[0]!.spans).toEqual([{ from: 100, to: 250 + BACK }]);
  });

  it('서버 시계가 뒤로 가도 도장은 뒤로 가지 않는다', () => {
    const book = open();
    book.take(0, batch(0, 100), at(100));
    expect(book.take(1, batch(0, 60), at(50))!.at).toBe(100);
  });
});

describe('SheetBook: 그만둠', () => {
  it('아는 데까지에서 끝낸다. 벌써 끝났으면 아무 일도 없다', () => {
    const book = open();
    book.take(0, batch(0, 100), at(100));
    expect(book.quit(0, at(400))).toMatchObject({ runner: 0, from: 100, late: false, lines: [end(100)] });
    expect(book.sheets[0]!.cov).toBe(Infinity);
    expect(book.quit(0, at(500))).toBeUndefined();
  });
});

describe('SheetBook: 다시 시작한 방', () => {
  const full = (): SheetBook => {
    const book = open();
    book.take(0, batch(0, 100, keys(5)), at(100));
    book.take(1, batch(0, 100), at(101));
    return book;
  };

  it('장부를 되찾을 때까지 조작을 받지 않는다', () => {
    const book = new SheetBook(GO, 2, at(500));
    expect(book.gathering).toBe(true);
    expect(book.take(0, batch(0, 600), at(500))).toBeUndefined();
  });

  it('가장 긴 장부로 바꾸고, 짧은 것은 받지 않는다', () => {
    const book = new SheetBook(GO, 2, at(500)), long = full(), short = open();
    short.take(0, batch(0, 100, keys(5)), at(100));
    expect(book.restore(short, at(510))).toBe(true);
    expect(book.restore(long, at(520))).toBe(true);
    expect(book.restore(short, at(530))).toBe(false);
    expect(book.sheets).toEqual(long.sheets);
    expect(book.seq).toBe(2);
  });

  it('3초가 지나면 되찾기를 그치고 조작을 받는다. 빈 동안은 늦은 것이 된다', () => {
    const now = at(500), book = new SheetBook(GO, 2, now);
    book.restore(full(), now + 100);
    expect(book.restore({ ...full(), seq: 99 }, now + GATHER_MS)).toBe(false);
    expect(book.take(0, batch(100, 860), now + GATHER_MS)).toMatchObject({ from: 100, late: true });
  });

  it('사람 수가 다른 장부는 받지 않는다', () => {
    expect(new SheetBook(GO, 3, at(500)).restore(full(), at(510))).toBe(false);
  });

  it.each([
    ['도장이 앞선 장부', { at: 2 ** 32 - 1 }],
    ['지금보다 뒤까지 아는 장', { cov: 600 }],
    ['지금보다 뒤에 끝난 장', { cov: Infinity, lines: [end(2000)] }],
    ['판 끝까지 늦은 장', { spans: [{ from: 100, to: 1_000_000 }] }],
    ['거꾸로 선 늦은 구간', { spans: [{ from: 200, to: 260 }, { from: 100, to: 130 }] }],
    ['빈 늦은 구간', { spans: [{ from: 200, to: 200 }] }],
  ] as [string, Partial<Sheet> & { at?: number }][])('방이 적었을 리 없는 장부는 받지 않는다: %s', (_, { at: stamp = 480, ...sheet }) => {
    const theirs = (change: object): Book => ({ seq: 9, at: stamp, gathering: false, sheets: [{ ...emptySheet(), cov: 480, ...change }, { ...emptySheet(), cov: 500 }] });
    expect(new SheetBook(GO, 2, at(500)).restore(theirs(sheet), at(510))).toBe(false);
    expect(new SheetBook(GO, 2, at(500)).restore({ ...theirs({ spans: [{ from: 100, to: 200 }, { from: 300, to: 540 }] }), at: 480 }, at(510))).toBe(true);
  });
});

describe('extend: 방과 브라우저가 같은 장부를 든다', () => {
  it('조각을 차례로 이으면 방의 장과 같다', () => {
    const book = open(), mine = emptySheet(), news: (News | undefined)[] = [
      book.take(0, batch(0, 40, keys(3)), at(41)), book.take(0, batch(20, 90, keys(60)), at(170)), book.take(0, batch(90, 131, keys(100), end(130)), at(180)),
    ];
    for (const n of news) extend(mine, n!);
    expect(mine).toEqual(book.sheets[0]);
  });
});

describe('splitAt', () => {
  const sheet = (cov: number, lines: Line[] = [], spans = [] as { from: number; to: number }[]) => ({ cov, assists: 0, lines, spans });

  it('같으면 끝없음, 한쪽이 짧으면 짧은 쪽의 끝', () => {
    expect(splitAt(sheet(50, [keys(3)]), sheet(50, [keys(3)]))).toBe(Infinity);
    expect(splitAt(sheet(50, [keys(3)]), sheet(80, [keys(3)]))).toBe(50);
  });

  it('줄 · 늦은 구간 · 주행 보조 가운데 가장 먼저 달라진 데', () => {
    expect(splitAt(sheet(80, [keys(3), keys(40)]), sheet(80, [keys(3), keys(40, 9)]))).toBe(40);
    expect(splitAt(sheet(80, [], [{ from: 10, to: 60 }]), sheet(80, [], [{ from: 10, to: 70 }]))).toBe(60);
    expect(splitAt(sheet(80, [], [{ from: 10, to: 60 }]), sheet(80))).toBe(10);
    expect(splitAt(sheet(80), { ...sheet(80), assists: 2 })).toBe(0);
  });
});
