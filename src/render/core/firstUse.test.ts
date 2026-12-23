import { describe, expect, it, vi } from 'vitest';
import { FirstUse } from './firstUse';

const program = (ready = true) => ({ ready, getUniforms: vi.fn(), isReady() { return this.ready; } });

describe('FirstUse — 셰이더를 처음 쓰는 기다림을 고른 때에 치른다', () => {
  it('다 지어진 것을 한 번씩만 써 둔다', () => {
    const first = new FirstUse(), a = program(), b = program();
    expect(first.waiting([a, b])).toBe(true);
    first.run([a, b]);
    first.run([a, b]);
    expect([a.getUniforms, b.getUniforms].map((f) => f.mock.calls.length)).toEqual([1, 1]);
    expect(first.waiting([a, b])).toBe(false);
  });

  it('아직 짓는 중인 것은 기다리지 않고 남겨 둔다: 물으면 다 지어질 때까지 멈춘다', () => {
    const first = new FirstUse(), a = program(), slow = program(false);
    first.run([a, slow]);
    expect(slow.getUniforms).not.toHaveBeenCalled();
    expect(first.waiting([a, slow])).toBe(true);
    slow.ready = true;
    first.run([a, slow]);
    expect(slow.getUniforms).toHaveBeenCalledOnce();
    expect(first.waiting([a, slow])).toBe(false);
  });
});
