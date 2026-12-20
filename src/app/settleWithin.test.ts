import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settleWithin } from './settleWithin';

/**
 * 첫 프레임 전 미리 컴파일(Game.precompile)의 안전장치: 컴파일이 끝나거나 실패하거나, 끝나지 않아도 시한이 지나면 풀린다 —
 * 그리기 고리가 영영 시작되지 않는 일이 없다(KHR_parallel_shader_compile 없음·컨텍스트 손실·드라이버가 멈춤).
 */
describe('settleWithin', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const state = (p: Promise<void>): { done: boolean } => {
    const s = { done: false };
    void p.then(() => (s.done = true));
    return s;
  };

  it('끝나면 곧바로 풀린다', async () => {
    const s = state(settleWithin(() => Promise.resolve(1), 2000));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.done).toBe(true);
  });

  it('실패해도 곧바로 풀린다(던지지 않는다)', async () => {
    const s = state(settleWithin(() => Promise.reject(new Error('link')), 2000));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.done).toBe(true);
  });

  it('곧바로 던져도(컨텍스트 손실 등) 풀린다', async () => {
    const s = state(
      settleWithin(() => {
        throw new Error('lost');
      }, 2000),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(s.done).toBe(true);
  });

  it('끝나지 않으면 시한에 풀린다', async () => {
    const s = state(settleWithin(() => new Promise(() => {}), 2000));
    await vi.advanceTimersByTimeAsync(1999);
    expect(s.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done).toBe(true);
  });
});
