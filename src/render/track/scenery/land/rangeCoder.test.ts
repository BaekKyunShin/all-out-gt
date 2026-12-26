import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { codeInt, IntModel, probabilities, RangeReader, RangeWriter, type Coder } from './rangeCoder';

const rng = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

describe('적응하는 산술 부호', () => {
  it('확률이 치우친 비트와 고른 비트를 섞어 적어도 그대로 읽힌다', () => {
    const r = rng(3);
    const bits = Array.from({ length: 20_000 }, (_, k) => [k % 7, r() < (k % 7) / 8 ? 1 : 0] as const);
    const out = new RangeWriter();
    const p = probabilities(7);
    bits.forEach(([ctx, v], k) => {
      out.bit(p, ctx, v);
      if (k % 5 === 0) out.raw(11, k & 2047);
    });
    const io = new RangeReader(out.finish());
    const q = probabilities(7);
    bits.forEach(([ctx, v], k) => {
      expect(io.bit(q, ctx, 0)).toBe(v);
      if (k % 5 === 0) expect(io.raw(11, 0)).toBe(k & 2047);
    });
  });

  it('드문 일은 거의 자리를 쓰지 않는다(늘 같은 비트 1만 개가 20바이트 남짓)', () => {
    const out = new RangeWriter();
    const p = probabilities(1);
    for (let k = 0; k < 10_000; k++) out.bit(p, 0, 1);
    expect(out.finish().length).toBeLessThan(24);
  });

  it('올림이 길게 이어져도 어긋나지 않는다', () => {
    for (const v of [0, 1]) {
      const out = new RangeWriter();
      const p = probabilities(1);
      for (let k = 0; k < 4000; k++) {
        out.bit(p, 0, k % 97 === 0 ? 1 - v : v);
        out.raw(3, 7 * v);
      }
      const io = new RangeReader(out.finish());
      const q = probabilities(1);
      for (let k = 0; k < 4000; k++) {
        expect(io.bit(q, 0, 0)).toBe(k % 97 === 0 ? 1 - v : v);
        expect(io.raw(3, 0)).toBe(7 * v);
      }
    }
  });

  it('부호 있는 정수를 문맥마다 적고 읽는다(0부터 17비트까지)', () => {
    const r = rng(11);
    const list = Array.from({ length: 6000 }, (_, k) => [k % 5, Math.round((r() - 0.5) * 2 ** (1 + (k % 18))) + 0] as const).concat([[0, 0], [1, 65535], [2, -65535], [3, 1], [4, -1]]);
    const run = (io: Coder): number[] => {
      const m = new IntModel(5);
      return list.map(([ctx, v]) => codeInt(io, m, ctx, io instanceof RangeWriter ? v : 0));
    };
    const out = new RangeWriter();
    expect(run(out)).toEqual(list.map(([, v]) => v));
    expect(run(new RangeReader(out.finish()))).toEqual(list.map(([, v]) => v));
  });

  it('온전한 파일은 끝 바이트까지 꼭 맞게 읽고, 어디서 잘렸든 엉터리 값을 이어 주지 않고 알린다(그래야 다시 받는다)', () => {
    const r = rng(17);
    const list = Array.from({ length: 3000 }, () => Math.round((r() - 0.5) * 400) + 0);
    const write = new RangeWriter();
    const m = new IntModel(1);
    for (const v of list) codeInt(write, m, 0, v);
    const file = write.finish();
    const read = (bytes: Uint8Array): number[] => {
      const io = new RangeReader(bytes);
      const n = new IntModel(1);
      return list.map(() => codeInt(io, n, 0, 0));
    };
    expect(read(file)).toEqual(list);
    for (const cut of [0, 3, file.length >> 1, file.length - 40, file.length - 1]) expect(() => read(file.subarray(0, cut)), `${cut}바이트`).toThrow('잘렸다');
  });

  it('0 가까이 몰린 차이는 deflate보다 작게 담긴다', () => {
    const r = rng(5);
    const list = Int8Array.from({ length: 40_000 }, () => Math.round((r() + r() + r() - 1.5) * 6));
    const out = new RangeWriter();
    const m = new IntModel(1);
    for (const v of list) codeInt(out, m, 0, v);
    expect(out.finish().length).toBeLessThan(deflateSync(list, { level: 9 }).length * 0.95);
  });
});
