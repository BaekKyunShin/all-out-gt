import { DefaultLoadingManager } from 'three';
import { describe, expect, it } from 'vitest';
import { loadsPending, sceneLoad, sceneLoadsDone, sceneLoadsPending } from './pendingLoads';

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
