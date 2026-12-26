import { describe, expect, it } from 'vitest';
import { cacheOrder } from './cacheOrder';
import { bumpySurface } from './surfaceTestKit';

/** 꼭짓점 셈을 size개까지 기억하는 GPU가 삼각형 하나에 새로 셈하는 꼭짓점 수. */
function misses(index: Uint32Array, size: number): number {
  const at = new Map<number, number>();
  let time = 0;
  for (const v of index) {
    const t = at.get(v);
    if (t === undefined || time - t >= size) at.set(v, time++);
  }
  return time / (index.length / 3);
}
const faces = (index: Uint32Array): string[] => Array.from({ length: index.length / 3 }, (_, t) => {
  const c = [...index.subarray(t * 3, t * 3 + 3)];
  const k = c.indexOf(Math.min(...c));
  return [...c.slice(k), ...c.slice(0, k)].join();
}).sort();

describe('cacheOrder(삼각형 차례 다듬기)', () => {
  it('삼각형은 그대로고 앞뒤도 뒤집히지 않는다', () => {
    const s = bumpySurface(40, 127, { holes: true });
    expect(faces(cacheOrder(s.index, s.sky.length))).toEqual(faces(s.index));
  });

  it('한 줄씩 그리는 차례보다 꼭짓점을 훨씬 덜 셈한다', () => {
    const s = bumpySurface(80, 127);
    expect(misses(s.index, 16)).toBeGreaterThan(1);
    expect(misses(cacheOrder(s.index, s.sky.length), 16)).toBeLessThan(0.78);
  });

  it('비어 있어도 된다', () => {
    expect(cacheOrder(new Uint32Array(0), 0)).toHaveLength(0);
  });
});
