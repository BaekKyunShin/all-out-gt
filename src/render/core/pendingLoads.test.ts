import { DefaultLoadingManager } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadsPending, refill, sceneLoad, sceneLoadsDone, sceneLoadsPending, sceneTexture } from './pendingLoads';

function held<T>(): { promise: Promise<T>; resolve(v: T): void; reject(e: Error): void } {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('받는 중인 그림·모델', () => {
  it('하나라도 받는 중이면 참, 못 받은 것까지 모두 끝나면 거짓', () => {
    expect(loadsPending()).toBe(false);
    DefaultLoadingManager.itemStart('a');
    DefaultLoadingManager.itemStart('b');
    DefaultLoadingManager.itemEnd('a');
    expect(loadsPending()).toBe(true);
    DefaultLoadingManager.itemError('b');
    DefaultLoadingManager.itemEnd('b');
    expect(loadsPending()).toBe(false);
    DefaultLoadingManager.itemStart('c');
    expect(loadsPending()).toBe(true);
    DefaultLoadingManager.itemEnd('c');
    expect(loadsPending()).toBe(false);
  });
});

describe('장면에 늦게 붙는 것 세기', () => {
  it('받는 것이 없으면 바로 끝난다', async () => {
    expect(sceneLoadsPending()).toBe(false);
    await sceneLoadsDone();
  });

  it('맡긴 것이 모두 끝나야 끝난다. 기다리는 사이 새로 맡긴 것까지 기다리고, 실패한 것도 끝난 것으로 친다', async () => {
    const [a, b, c] = [held<number>(), held<number>(), held<number>()];
    const kept = sceneLoad(a.promise);
    sceneLoad(b.promise).catch(() => undefined);
    let done = false;
    const all = sceneLoadsDone().then(() => (done = true));
    a.resolve(3);
    expect(await kept).toBe(3);
    expect([sceneLoadsPending(), done]).toEqual([true, false]);
    void sceneLoad(c.promise);
    b.reject(new Error('끊김'));
    await new Promise((next) => setTimeout(next));
    expect([sceneLoadsPending(), done]).toEqual([true, false]);
    c.resolve(1);
    await all;
    expect(sceneLoadsPending()).toBe(false);
  });
});

describe('사진(sceneTexture)', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** <img>를 흉내 낸다: 물은 주소를 적고, fail에 든 차례(1부터)의 물음은 받지 못한다. */
  function pictures(fail: readonly number[]): string[] {
    const asked: string[] = [];
    vi.stubGlobal('document', {
      createElementNS: () =>
        Object.defineProperty(new EventTarget(), 'src', {
          set(this: EventTarget, url: string) {
            const missed = fail.includes(asked.push(url));
            queueMicrotask(() => this.dispatchEvent(new Event(missed ? 'error' : 'load')));
          },
        }),
    });
    return asked;
  }

  it('끊기면 잠시 뒤 같은 텍스처에 다시 받는다 — 길이 새까맣게 남지 않는다. 그때까지는 장면이 다 선 것이 아니다', async () => {
    const asked = pictures([1]);
    const t = sceneTexture('/road.jpg');
    await vi.advanceTimersByTimeAsync(500);
    expect([sceneLoadsPending(), Boolean(t.image)]).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(400);
    expect([sceneLoadsPending(), Boolean(t.image), t.version]).toEqual([false, true, 1]);
    expect(asked).toEqual(['/road.jpg', '/road.jpg']);
  });

  it('끝내 받지 못한 사진은 다음에 쓸 때(refill) 같은 텍스처에 다시 받는다. 받은 사진은 다시 묻지 않는다', async () => {
    const asked = pictures([1, 2]);
    const t = sceneTexture('/road.jpg');
    await vi.advanceTimersByTimeAsync(1000);
    expect([sceneLoadsPending(), Boolean(t.image)]).toEqual([false, false]);
    expect(refill(t)).toBe(t);
    expect(refill(t)).toBe(t); // 이미 다시 받는 중이다
    await vi.advanceTimersByTimeAsync(0);
    expect([Boolean(t.image), asked.length]).toEqual([true, 3]);
    refill(t);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(3);
  });
});
