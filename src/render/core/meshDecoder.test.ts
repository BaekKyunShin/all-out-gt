import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMeshDecoder, type Meshopt } from './meshDecoder';

/** 가짜 meshopt: 메인에서 풀면 [1], 일꾼이 풀면 [2]. 일꾼의 답은 손으로 준다. */
function bench(probe: () => Promise<boolean>) {
  const asked: { ok: () => void; fail: () => void }[] = [], useWorkers = vi.fn(), onMain = vi.fn((target: Uint8Array) => void target.fill(1));
  const meshopt = {
    ready: Promise.resolve(), supported: true, useWorkers, decodeGltfBuffer: onMain,
    decodeGltfBufferAsync: () => new Promise<Uint8Array>((resolve, reject) => void asked.push({ ok: () => resolve(new Uint8Array([2])), fail: () => reject(new Error('일꾼')) })),
  } as unknown as Meshopt;
  const decoder = createMeshDecoder(meshopt, probe);
  const decode = (): Promise<number> => decoder.decodeGltfBufferAsync(1, 1, new Uint8Array([0]), 'ATTRIBUTES', 'NONE').then((r) => r[0]!);
  return { decoder, decode, asked, useWorkers, onMain };
}
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

describe('압축 풀기', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('일꾼 스레드가 답하면 거기서 푼다. 확인은 한 번만 한다', async () => {
    const probe = vi.fn(() => Promise.resolve(true)), b = bench(probe);
    b.decoder.warm();
    const all = [b.decode(), b.decode()];
    await settle();
    b.asked.forEach((a) => a.ok());
    expect(await Promise.all(all)).toEqual([2, 2]);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(b.useWorkers.mock.calls).toEqual([[1]]);
    expect(b.onMain).not.toHaveBeenCalled();
  });

  it('일꾼 스레드를 쓸 수 없으면 메인에서 푼다', async () => {
    const b = bench(() => Promise.resolve(false));
    expect(await b.decode()).toBe(1);
    expect(b.useWorkers).not.toHaveBeenCalled();
  });

  it('도는 도중에 일꾼이 죽어 답이 없으면 기다리던 것을 모두 메인에서 풀고, 그 뒤로는 묻지 않는다', async () => {
    const b = bench(() => Promise.resolve(true)), all = [b.decode(), b.decode()];
    await settle();
    expect(b.asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await Promise.all(all)).toEqual([1, 1]);
    expect(b.useWorkers.mock.calls).toEqual([[1], [0]]);
    expect(await b.decode()).toBe(1);
    expect(b.asked).toHaveLength(2);
  });

  it('답이 조금씩이라도 오는 동안에는 느린 PC로 보고 기다린다', async () => {
    const b = bench(() => Promise.resolve(true)), all = [b.decode(), b.decode(), b.decode()];
    await settle();
    for (const a of b.asked) {
      await vi.advanceTimersByTimeAsync(3000);
      a.ok();
    }
    expect(await Promise.all(all)).toEqual([2, 2, 2]);
    expect(b.onMain).not.toHaveBeenCalled();
  });

  it('일꾼이 못 풀겠다고 하면 그것만 메인에서 다시 푼다', async () => {
    const b = bench(() => Promise.resolve(true)), one = b.decode();
    await settle();
    b.asked[0]!.fail();
    expect(await one).toBe(1);
    expect(b.useWorkers.mock.calls).toEqual([[1]]);
  });
});
