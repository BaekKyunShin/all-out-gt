import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askAgain, sharedLoad } from './askAgain';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** 끝났는지까지 볼 수 있는 약속. */
function watch<T>(p: Promise<T>): { value?: T; error?: unknown; over: boolean } {
  const seen: { value?: T; error?: unknown; over: boolean } = { over: false };
  p.then(
    (value) => Object.assign(seen, { value, over: true }),
    (error: unknown) => Object.assign(seen, { error, over: true }),
  );
  return seen;
}

/** 인터넷이 끊긴 브라우저. back()이면 다시 이어진다. */
function offline(): { back: () => void } {
  const net = Object.assign(new EventTarget(), { onLine: false });
  vi.stubGlobal('navigator', net);
  vi.stubGlobal('addEventListener', net.addEventListener.bind(net));
  vi.stubGlobal('removeEventListener', net.removeEventListener.bind(net));
  return {
    back() {
      net.onLine = true;
      net.dispatchEvent(new Event('online'));
    },
  };
}

describe('받지 못한 것을 한 번 더 묻기', () => {
  it('바로 받으면 한 번만 묻는다', async () => {
    const get = vi.fn(async () => '왔다');
    expect(await askAgain(get)).toBe('왔다');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('끊기면 0.8초 뒤 한 번 더 묻는다', async () => {
    const get = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('끊김')).mockResolvedValueOnce('왔다');
    const got = watch(askAgain(get));
    await vi.advanceTimersByTimeAsync(700);
    expect(get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(got).toEqual({ value: '왔다', over: true });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('두 번 다 안 되면 거절한다(없는 파일을 끝없이 묻지 않는다)', async () => {
    const get = vi.fn(() => Promise.reject(new Error('404')));
    const got = watch(askAgain(get));
    await vi.runAllTimersAsync();
    expect(String(got.error)).toContain('404');
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('스스로 끊은 것(버린 장면)은 다시 묻지 않는다 — 기다리는 사이에 끊어도', async () => {
    const cut = new AbortController();
    const get = vi.fn(() => Promise.reject(new Error('끊음')));
    const waiting = watch(askAgain(get, cut.signal));
    await vi.advanceTimersByTimeAsync(100);
    cut.abort();
    const late = watch(askAgain(get, cut.signal));
    await vi.runAllTimersAsync();
    expect([waiting.over, late.over]).toEqual([true, true]);
    expect(get).toHaveBeenCalledTimes(2); // 저마다 한 번씩
  });

  it('인터넷이 아직 끊겨 있으면 다시 이어진 뒤에 묻는다(와이파이가 몇 초 걸려 돌아온다)', async () => {
    const net = offline();
    const get = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('끊김')).mockResolvedValueOnce('왔다');
    const got = watch(askAgain(get));
    await vi.advanceTimersByTimeAsync(5000);
    expect(get).toHaveBeenCalledTimes(1);
    net.back();
    await vi.advanceTimersByTimeAsync(900);
    expect(got).toEqual({ value: '왔다', over: true });
  });

  it('끝내 이어지지 않으면 첫 화면을 여는 상한(20초) 안에 그만둔다. 그 뒤로는 이어질 때까지 기다리지 않는다(차례로 받는 상대 차마다 또 기다리면 출발이 한없이 늦어진다)', async () => {
    const net = offline();
    const lost = (): Promise<never> => Promise.reject(new Error('끊김'));
    const first = watch(askAgain(lost));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(first.over).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(first.over).toBe(true);
    const next = watch(askAgain(lost));
    await vi.advanceTimersByTimeAsync(0);
    expect(next.over).toBe(true);
    // 다시 이어지면 예전처럼 한 번 더 묻는다.
    net.back();
    const get = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('끊김')).mockResolvedValueOnce('왔다');
    const got = watch(askAgain(get));
    await vi.advanceTimersByTimeAsync(900);
    expect(got).toEqual({ value: '왔다', over: true });
  });
});

describe('한 번 받아 나눠 쓰기', () => {
  it('받는 중이거나 받은 것은 같은 약속을 준다', async () => {
    const load = vi.fn(async () => ({}));
    const get = sharedLoad(load);
    const [a, b] = [get(), get()];
    expect(b).toBe(a);
    await a;
    expect(get()).toBe(a);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('받지 못한 것은 담아 두지 않는다 — 다음에 부르면 다시 받는다', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('끊김')).mockResolvedValueOnce('왔다');
    const get = sharedLoad(load);
    await expect(get()).rejects.toThrow('끊김');
    expect(await get()).toBe('왔다');
    expect(await get()).toBe('왔다');
    expect(load).toHaveBeenCalledTimes(2);
  });
});
