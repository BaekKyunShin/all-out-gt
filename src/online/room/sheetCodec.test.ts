import { describe, expect, it } from 'vitest';
import { LINE, LINES_MAX, type Batch, type Book, type Line, type News } from './sheet';
import { encodeBatch, encodeBook, encodeNews, openBatch, openBook, openNews } from './sheetCodec';

const batch: Batch = {
  from: 900, cov: 1234, assists: 2, mark: { tick: 600, hash: 0xdead_beef },
  lines: [{ tick: 901, kind: LINE.keys, value: 63 }, { tick: 901, kind: LINE.boost, value: 255 }, { tick: 1000, kind: LINE.recover, value: 0 }, { tick: 1233, kind: LINE.end, value: 0 }],
};
const book: Book = {
  seq: 77, at: 5000, gathering: true,
  sheets: [{ cov: Infinity, assists: 0, lines: batch.lines, spans: [{ from: 10, to: 90 }] }, { cov: 40, assists: 1, lines: [], spans: [] }],
};

describe('조작 장부의 바이트', () => {
  it('묶음 · 조각 · 장부가 그대로 돌아온다', () => {
    const news: News = { ...batch, runner: 3, at: 1300, late: true };
    expect(openBatch(encodeBatch(batch))).toEqual(batch);
    expect(openBatch(encodeBatch({ ...batch, mark: null }))!.mark).toBeNull();
    expect(openNews(encodeNews(news))).toEqual(news);
    expect(openBook(encodeBook(book))).toEqual(book);
  });

  it('보통 묶음은 30바이트가 안 된다', () => {
    expect(encodeBatch({ ...batch, lines: batch.lines.slice(0, 2) }).length).toBeLessThan(30);
  });

  it('다른 종류는 열지 않는다', () => {
    expect(openBatch(encodeBook(book))).toBeUndefined();
    expect(openNews(encodeBatch(batch))).toBeUndefined();
    expect(openBook(encodeBatch(batch))).toBeUndefined();
    for (const open of [openBatch, openNews, openBook]) expect(open(new Uint8Array(0))).toBeUndefined();
  });

  it.each([
    ['거꾸로 선 틱', { lines: [{ tick: 1000, kind: LINE.keys, value: 1 }, { tick: 950, kind: LINE.keys, value: 2 }] }],
    ['구간 밖의 틱', { lines: [{ tick: 1234, kind: LINE.keys, value: 1 }] }],
    ['앞 구간의 틱', { lines: [{ tick: 899, kind: LINE.keys, value: 1 }] }],
    ['여섯 비트를 넘는 키', { lines: [{ tick: 1000, kind: LINE.keys, value: 64 }] }],
    ['끝 뒤에 이어진 줄', { lines: [{ tick: 1000, kind: LINE.end, value: 0 }, { tick: 1001, kind: LINE.keys, value: 1 }] }],
    ['없는 주행 보조 단계', { assists: 3 }],
    ['빈 구간', { from: 1234, lines: [] }],
  ] as [string, Partial<Batch>][])('방은 우리 게임이 만들 수 없는 묶음을 버린다: %s', (_, change) => {
    expect(openBatch(encodeBatch({ ...batch, ...change }))).toBeUndefined();
  });

  it('한 사람의 줄 상한을 넘는 묶음은 풀어 보지 않고 버린다', () => {
    const press = (n: number): Line[] => Array.from({ length: n }, (_, i) => ({ tick: 900 + i, kind: LINE.keys, value: i % 64 }));
    expect(openBatch(encodeBatch({ ...batch, cov: 100_000, lines: press(LINES_MAX) }))!.lines).toHaveLength(LINES_MAX);
    expect(openBatch(encodeBatch({ ...batch, cov: 100_000, lines: press(LINES_MAX + 1) }))).toBeUndefined();
  });

  it('잘린 바이트는 버린다', () => {
    const whole = encodeBook(book);
    for (let n = 1; n < whole.length; n++) expect(openBook(whole.subarray(0, n))).toBeUndefined();
    expect(openBatch(encodeBatch(batch).subarray(0, 21))).toBeUndefined();
    const news = encodeNews({ ...batch, runner: 3, at: 1300, late: true });
    for (let n = 1; n < news.length; n++) if ((news.length - n) % 4 !== 0 || n < 24) expect(openNews(news.subarray(0, n))).toBeUndefined();
  });

  it('틱의 자리를 넘는 데까지 안다는 장부는 버린다', () => {
    const upTo = (cov: number): Book | undefined => openBook(encodeBook({ ...book, sheets: [{ cov, assists: 0, lines: [], spans: [] }] }));
    expect(upTo(2 ** 22 - 1)).toBeDefined();
    expect(upTo(2 ** 22)).toBeUndefined();
  });

  it('끝이 없는데 끝났다고 하는 장부는 버린다', () => {
    expect(openBook(encodeBook({ ...book, sheets: [{ cov: Infinity, assists: 0, lines: [], spans: [] }] }))).toBeUndefined();
  });
});
