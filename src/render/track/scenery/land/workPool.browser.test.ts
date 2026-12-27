import { afterEach, describe, expect, it, vi } from 'vitest';
import { hands, WorkPool } from './workPool';

/** 받은 수를 두 배로 돌려주는 워커(0이면 던진다). busy = 이만큼(ms) 쉬지 않고 셈한다. */
const SOURCE = `onmessage = ({ data: { id, job } }) => { const t = performance.now(); while (performance.now() - t < (job.busy ?? 0)); setTimeout(() => postMessage(job.n === 0 ? { id, error: '영' } : { id, out: job.n * 2 + (job.bytes ? job.bytes.byteLength : 0) }), job.wait ?? 0); };`;
const make = (): Worker => new Worker(URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' })));
interface Job {
  n: number;
  wait?: number;
  busy?: number;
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

  it('먼저 끝난 워커가 남은 일을 이어받는다: 오래 걸리는 일 뒤에 줄 서지 않는다', async () => {
    const pool = new WorkPool<Job, number>({ size: 2, make, run: here });
    await Promise.all([pool.run({ n: 1 }), pool.run({ n: 1 })]); // 워커가 뜨는 시간을 뺀다
    const order: number[] = [];
    await Promise.all([{ n: 9, busy: 400 }, { n: 2, busy: 5 }, { n: 3, busy: 5 }, { n: 4, busy: 5 }, { n: 5, busy: 5 }].map((job) => pool.run(job).then(() => order.push(job.n))));
    expect(order).toEqual([2, 3, 4, 5, 9]);
    pool.close();
  });

  it('급한 일은 줄의 맨 앞에 선다', async () => {
    const pool = new WorkPool<Job, number>({ size: 1, make, run: here });
    const order: number[] = [];
    const go = (n: number, first?: boolean): Promise<number> => pool.run({ n, busy: 5 }, [], first).then(() => order.push(n));
    await Promise.all([go(1), go(2), go(3), go(4, true)]);
    expect(order).toEqual([1, 4, 2, 3]);
    pool.close();
  });

  it('워커 수는 화면을 그릴 몫을 남기고, 아무리 많아도 상한을 넘지 않는다', () => {
    for (const [cores, want] of [[2, 3], [4, 3], [8, 6], [14, 8], [undefined, 3]] as const) {
      vi.stubGlobal('navigator', { hardwareConcurrency: cores });
      expect(hands(8), `${cores}`).toBe(want);
    }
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

  it('워커가 죽으면 하던 일까지 나머지가 이어 가고, 모두 죽으면 이 스레드에서 한다(배경 묶음마다 풀을 새로 만드는 알프스는 다시 물어도 같은 워커를 만난다)', async () => {
    /** 뜨지도 못하는 워커(배포 뒤의 옛 탭이 이제 없는 파일을 부를 때). */
    const broken = (): Worker => new Worker('/없는-워커.js', { type: 'module' });
    let made = 0;
    const half = new WorkPool<Job, number>({ size: 2, make: () => (made++ ? make() : broken()), run: here });
    expect(await Promise.all([1, 2, 3, 4].map((n) => half.run({ n })))).toEqual([2, 4, 6, 8]);
    half.close();
    const none = new WorkPool<Job, number>({ size: 2, make: broken, run: here });
    expect(await Promise.all([1, 2, 3, 4].map((n) => none.run({ n })))).toEqual([200, 400, 600, 800]);
    expect(await none.run({ n: 5 })).toBe(1000);
    // 이미 넘긴 자료는 이쪽에 없다 → 그 일만 거절해 부른 쪽이 다시 받게 한다.
    const moved = new WorkPool<Job, number>({ size: 1, make: broken, run: here });
    const bytes = new ArrayBuffer(10);
    const [sent, kept] = await Promise.allSettled([moved.run({ n: 1, bytes }, [bytes]), moved.run({ n: 2 })]);
    expect(sent.status).toBe('rejected');
    expect(kept).toMatchObject({ value: 400 });
  });

  it('닫은 뒤에 온 일은 이 스레드에서라도 하지 않는다', async () => {
    const pool = new WorkPool<Job, number>({ size: 1, make, run: here });
    pool.close();
    await expect(pool.run({ n: 1 })).rejects.toThrow('닫힘');
  });

  it('워커를 못 쓰는 브라우저에서는 이 스레드에서 한다', async () => {
    vi.stubGlobal('Worker', undefined);
    const pool = new WorkPool<Job, number>({ size: 2, make, run: here });
    expect(await pool.run({ n: 3 })).toBe(600);
  });
});
