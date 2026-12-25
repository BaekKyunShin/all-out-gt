import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkPool } from './workPool';

/** 받은 수를 두 배로 돌려주는 워커(0이면 던진다). */
const SOURCE = `onmessage = ({ data: { id, job } }) => setTimeout(() => postMessage(job.n === 0 ? { id, error: '영' } : { id, out: job.n * 2 + (job.bytes ? job.bytes.byteLength : 0) }), job.wait ?? 0);`;
const make = (): Worker => new Worker(URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' })));
interface Job {
  n: number;
  wait?: number;
  bytes?: ArrayBuffer;
}
const here = (job: Job): Promise<number> => Promise.resolve(job.n * 200);

afterEach(() => vi.unstubAllGlobals());

describe('WorkPool(워커에 일 나눠 주기)', () => {
  it('차례가 뒤섞여 와도 제 답을 받고, 넘긴 자료는 이쪽에서 비워진다', async () => {
    const pool = new WorkPool<Job, number>({ size: 3, make, run: here });
    const bytes = new ArrayBuffer(10);
    const all = Promise.all([pool.run({ n: 1, wait: 40 }), pool.run({ n: 2 }), pool.run({ n: 3, bytes }, [bytes]), pool.run({ n: 4, wait: 10 })]);
    expect(bytes.byteLength).toBe(0);
    expect(await all).toEqual([2, 4, 16, 8]);
    pool.close();
  });

  it('하나가 실패해도 나머지는 받는다', async () => {
    const pool = new WorkPool<Job, number>({ size: 1, make, run: here });
    const [bad, good] = await Promise.allSettled([pool.run({ n: 0 }), pool.run({ n: 5 })]);
    expect(bad.status).toBe('rejected');
    expect(good).toMatchObject({ value: 10 });
    pool.close();
  });

  it('끊으면 기다리던 것이 모두 거절되고, 그 뒤의 일도 받지 않는다', async () => {
    const cut = new AbortController();
    const pool = new WorkPool<Job, number>({ size: 2, make, run: here, signal: cut.signal });
    const slow = pool.run({ n: 1, wait: 5000 });
    cut.abort();
    await expect(slow).rejects.toThrow('닫힘');
    await expect(pool.run({ n: 1 })).rejects.toThrow('닫힘');
  });

  it('워커를 못 쓰는 브라우저에서는 이 스레드에서 한다', async () => {
    vi.stubGlobal('Worker', undefined);
    const pool = new WorkPool<Job, number>({ size: 2, make, run: here });
    expect(await pool.run({ n: 3 })).toBe(600);
  });
});
