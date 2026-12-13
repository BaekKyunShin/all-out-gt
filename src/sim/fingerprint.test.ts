import { createHash, type Hash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Sha256, digest } from './fingerprint';

const sha = (data: string | Uint8Array): string => new Sha256().update(data).hex();

describe('Sha256(어느 엔진에서나 같은 순수 TS SHA-256)', () => {
  it('FIPS 180-4 예시 값', () => {
    expect(sha('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    expect(sha('a'.repeat(1_000_000))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  it('조각내어 넣어도(블록 경계 앞뒤·여러 블록) 한 번에 넣은 것과 같다 — node:crypto와 같다', () => {
    const bytes = new Uint8Array(1000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xff;
    for (const cut of [0, 1, 55, 56, 63, 64, 65, 119, 128, 999, 1000]) {
      const h = new Sha256().update(bytes.subarray(0, cut)).update(bytes.subarray(cut));
      expect(h.hex(), `${cut}에서 자름`).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
    expect(sha('한글 ✓ é')).toBe(createHash('sha256').update('한글 ✓ é').digest('hex'));
  });
});

/** 옮기기 전 simFingerprint.test.ts의 feed(node:crypto) — 지문 값이 그대로인지 견준다. */
const f64 = new DataView(new ArrayBuffer(8));
function feedNode(h: Hash, v: unknown): void {
  if (typeof v === 'number') {
    f64.setFloat64(0, v, true);
    h.update('n').update(new Uint8Array(f64.buffer));
  } else if (typeof v === 'string') h.update(`s${v.length}:${v}`);
  else if (typeof v === 'boolean') h.update(v ? 'T' : 'F');
  else if (v === undefined) h.update('u');
  else if (v === null) h.update('z');
  else if (ArrayBuffer.isView(v)) h.update(`a${v.constructor.name}${v.byteLength}:`).update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  else if (Array.isArray(v)) {
    h.update(`[${v.length}`);
    for (const x of v) feedNode(h, x);
    h.update(']');
  } else if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).sort();
    h.update(`{${keys.length}`);
    for (const k of keys) {
      feedNode(h, k);
      feedNode(h, o[k]);
    }
    h.update('}');
  } else throw new Error(typeof v);
}

describe('digest(값의 해시 — 물리 입력 지문·엔진 간 시험)', () => {
  it('node:crypto로 만들던 지문과 같다(숫자 비트·형식 배열 바이트·배열·객체 키 순서·문자열)', () => {
    const buf = new Float64Array([1.5, -0, 3e-310, 7]);
    const v = {
      z: [1, -0, 0.1 + 0.2, Infinity, -Infinity, 5e-324],
      a: { b: 'Crescent Bay 해안', c: true, d: false, e: undefined, f: null },
      typed: [new Float32Array([0.1, 2]), new Uint8Array([1, 2, 255]), buf.subarray(1, 3)],
      nested: [[[]], {}],
    };
    const h = createHash('sha256');
    feedNode(h, v);
    expect(digest(v)).toBe(h.digest('hex'));
  });

  it('NaN은 비트 모양과 관계없이 같은 값으로 넣는다(엔진마다 NaN 비트가 다를 수 있다)', () => {
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(0, 0xfff80000);
    view.setUint32(4, 1);
    const otherNaN = view.getFloat64(0);
    expect(digest([otherNaN])).toBe(digest([NaN]));
    const h = createHash('sha256');
    feedNode(h, [NaN]);
    expect(digest([NaN])).toBe(h.digest('hex')); // V8의 NaN 비트(0x7ff8…)와 같게 넣는다
  });

  it('함수 같은 넣을 수 없는 값은 예외', () => {
    expect(() => digest({ f: () => 1 })).toThrow();
  });
});
