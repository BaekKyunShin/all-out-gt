import { describe, expect, it } from 'vitest';
import { SAVE_KEY, SaveStore, type StorageLike } from '../src/save/store';
import { readLastCar } from './returning';

const store = (items: Record<string, unknown>): StorageLike => {
  const map = new Map(Object.entries(items).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
};

describe('지난번 차(readLastCar — 게임 저장의 last.carId)', () => {
  it('저장이 없거나 깨졌거나 저장소를 못 쓰면 없다', () => {
    expect(readLastCar(store({}))).toBeUndefined();
    expect(readLastCar(store({ [SAVE_KEY]: '{oops' }))).toBeUndefined();
    expect(readLastCar(null)).toBeUndefined();
    expect(
      readLastCar({
        getItem: () => {
          throw new Error('막힘');
        },
      }),
    ).toBeUndefined();
  });

  it('게임이 아는 차만(모르는 차·글자 아닌 값은 없는 것으로)', () => {
    expect(readLastCar(store({ [SAVE_KEY]: { version: 4, last: { carId: 'mclaren-720s' } } }))).toBe('mclaren-720s');
    expect(readLastCar(store({ [SAVE_KEY]: { version: 4, last: { carId: 'nope' } } }))).toBeUndefined();
    expect(readLastCar(store({ [SAVE_KEY]: { version: 4, last: { carId: 7 } } }))).toBeUndefined();
  });

  it('PC 설정이라 저장 버전과 상관없이 읽는다(옛 저장의 기록·통산은 보지 않는다 — 기록은 계정에)', () => {
    for (const version of [undefined, 1, 2, 3, 4]) {
      expect(readLastCar(store({ [SAVE_KEY]: { version, last: { carId: 'bmw-m4-csl' }, records: { coast: { bestLapMs: 1 } } } })), String(version)).toBe('bmw-m4-csl');
    }
  });

  it('게임이 남긴 저장(src/save SaveStore)을 그대로 읽는다', () => {
    const mem = store({});
    new SaveStore(mem).update((d) => {
      d.last.carId = 'porsche-911-gt3-rs';
    });
    expect(readLastCar(mem)).toBe('porsche-911-gt3-rs');
  });
});
