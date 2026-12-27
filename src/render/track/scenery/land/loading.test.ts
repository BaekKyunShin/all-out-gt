import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LateLoads } from './loading';

/** 바깥에서 끝내는 약속. */
const later = <T = void>(): { promise: Promise<T>; done: (v: T) => void; fail: (e: Error) => void } => {
  let done!: (v: T) => void;
  let fail!: (e: Error) => void;
  const promise = new Promise<T>((ok, no) => ([done, fail] = [ok, no]));
  return { promise, done, fail };
};

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  warn.mockRestore();
});

describe('LateLoads(늦게 오는 배경 받기)', () => {
  it('붙잡은 일이 모두 끝나야 다 선 것이다: 도는 중에 또 붙잡으면 새 약속이 되고 그것까지 기다린다', async () => {
    const loads = new LateLoads('시험');
    const [a, b] = [later(), later()];
    loads.hold(a.promise);
    const first = loads.ready;
    loads.hold(b.promise);
    expect(loads.ready).not.toBe(first);
    a.done();
    await first;
    expect(loads.loaded).toBe(false);
    b.done();
    await loads.ready;
    expect(loads.loaded).toBe(true);
  });

  it('within: 끝나면 바로, 끝내 오지 않으면 기다리는 상한에서 풀린다', async () => {
    const loads = new LateLoads('시험', 17_000);
    await loads.within(Promise.resolve());
    const settled = vi.fn();
    void loads.within(new Promise(() => {})).then(settled);
    await vi.advanceTimersByTimeAsync(16_900);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(settled).toHaveBeenCalled();
  });

  it('grab: 끊기면 잠시 뒤 한 번 더 묻고, 그래도 안 되면 경고 한 번 남기고 없이 간다', async () => {
    const loads = new LateLoads('시험');
    const get = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('끊김')).mockResolvedValueOnce('왔다');
    const got = loads.grab('땅', get);
    await vi.runAllTimersAsync();
    expect(await got).toBe('왔다');
    expect(warn).not.toHaveBeenCalled();
    const never = vi.fn(() => Promise.reject(new Error('404')));
    const lost = loads.grab('산', never);
    await vi.runAllTimersAsync();
    expect(await lost).toBeUndefined();
    expect(never).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('[시험] 산');
  });

  it('버리면 받던 것을 끊고, 다시 묻지도 경고하지도 않는다', async () => {
    const loads = new LateLoads('시험');
    const get = vi.fn((signal: AbortSignal) => new Promise<never>((_, no) => signal.addEventListener('abort', () => no(new Error('끊음')))));
    const got = loads.grab('땅', () => get(loads.signal));
    loads.stop();
    expect(loads.dead).toBe(true);
    await vi.runAllTimersAsync();
    expect(await got).toBeUndefined();
    expect(get).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});
