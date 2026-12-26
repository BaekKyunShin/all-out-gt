import { describe, expect, it, vi } from 'vitest';
import { ReadyPreview } from './readyPreview';

const DT = 0.05;
const flush = () => new Promise<void>((next) => setTimeout(next));

/** delay 0.1초, 기다리는 상한 1초. 받기는 시험이 끝낸다. */
function setup() {
  const done = new Map<string, () => void>();
  const prepare = vi.fn((v: string) => new Promise<void>((next) => done.set(v, next)));
  const p = new ReadyPreview<string>({ delay: 0.1, maxWait: 1 }, prepare);
  return { p, prepare, finish: async (v: string) => (done.get(v)!(), flush()) };
}

describe('받아 둔 뒤에 한 번에 바꾸는 미리보기', () => {
  it('고르면 곧바로 받기 시작하고, 고르기가 멈추고 다 받은 뒤에 한 번만 내보낸다', async () => {
    const { p, prepare, finish } = setup();
    p.push('눈');
    expect(prepare).toHaveBeenCalledExactlyOnceWith('눈');
    for (let k = 0; k < 5; k++) expect(p.update(DT)).toBeUndefined();
    expect(p.pending).toBe(true);
    await finish('눈');
    expect(p.update(DT)).toBe('눈');
    expect(p.pending).toBe(false);
    expect(p.update(DT)).toBeUndefined();
  });

  it('이미 받아 둔 것이어도 고르기가 멈출 때까지(delay)는 기다린다', async () => {
    const { p, finish } = setup();
    p.push('밤');
    await finish('밤');
    expect(p.update(DT)).toBeUndefined();
    expect(p.update(DT)).toBe('밤');
  });

  it('죽 넘기면 마지막 것만: 앞에 고른 것이 먼저 도착해도 내보내지 않는다', async () => {
    const { p, finish } = setup();
    p.push('노을');
    p.push('밤');
    await finish('노을');
    for (let k = 0; k < 4; k++) expect(p.update(DT)).toBeUndefined();
    await finish('밤');
    expect(p.update(DT)).toBe('밤');
  });

  it('오래 안 오면(maxWait) 있는 것으로 바꾸고, 받지 못해도(거부) 바꾼다', async () => {
    const { p } = setup();
    p.push('눈');
    let at = 0;
    while (p.update(DT) === undefined) at += DT;
    expect(at).toBeGreaterThan(0.85);
    expect(at).toBeLessThan(1.1);
    const failing = new ReadyPreview<string>({ delay: 0, maxWait: 9 }, () => Promise.reject(new Error('끊김')));
    failing.push('비');
    await flush();
    expect(failing.update(DT)).toBe('비');
  });

  it('take: 기다리던 것을 꺼내 가면(다른 일이 함께 바꾼다) 뒤늦게 내보내지 않는다. cancel은 버린다', async () => {
    const { p, finish } = setup();
    p.push('눈');
    expect(p.take()).toBe('눈');
    expect([p.pending, p.take()]).toEqual([false, undefined]);
    await finish('눈');
    expect(p.update(1)).toBeUndefined();
    p.push('비');
    p.cancel();
    expect(p.update(1)).toBeUndefined();
  });
});
