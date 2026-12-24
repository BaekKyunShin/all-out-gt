import { DefaultLoadingManager } from 'three';
import { describe, expect, it } from 'vitest';
import { loadsPending } from './pendingLoads';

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
