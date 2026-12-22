import { describe, expect, it } from 'vitest';
import { Breather } from './breather';

describe('긴 일을 나눠 하기', () => {
  const setup = (budget: number) => {
    let now = 0, pauses = 0;
    const b = new Breather(budget, { now: () => now, pause: () => Promise.resolve(void (now += 5, pauses++)) });
    return { b, work: (ms: number) => void (now += ms), pauses: () => pauses };
  };

  it('정한 시간을 넘긴 뒤에만 쉬고, 쉬고 나면 다시 잰다', async () => {
    const { b, work, pauses } = setup(8);
    work(7);
    await b.rest();
    expect(pauses()).toBe(0);
    work(2);
    await b.rest();
    expect(pauses()).toBe(1);
    work(7);
    await b.rest();
    expect(pauses()).toBe(1);
  });

  it('얼마나 일했는지 모르는 긴 일 뒤에는 시간과 상관없이 넘긴다', async () => {
    const { b, work, pauses } = setup(8);
    await b.yield();
    expect(pauses()).toBe(1);
    work(7);
    await b.rest();
    expect(pauses()).toBe(1);
  });

  it('화면이 바빠 한 번 쉬는 데 오래 걸리면 그만큼 더 일하고 쉰다: 프레임이 느린 PC에서도 끝나는 데 일의 세 배를 넘지 않는다', () => {
    const finish = async (frame: number, job: number): Promise<number> => {
      let now = 0;
      const b = new Breather(8, { now: () => now, pause: () => Promise.resolve(void (now += frame)) });
      for (let i = 0; i < job; i++) {
        now += 1;
        await b.rest();
      }
      return now;
    };
    return Promise.all([
      expect(finish(200, 600), '한 프레임에 0.2초').resolves.toBeLessThan(600 * 3 + 400),
      expect(finish(1000, 600)).resolves.toBeLessThan(600 * 3 + 2000),
    ]);
  });

  it('프레임이 넉넉하면 정한 시간만 일한다: 화면이 멈칫하지 않는다', async () => {
    let now = 0, since = 0, longest = 0;
    const b = new Breather(6, { now: () => now, pause: () => Promise.resolve(void ((longest = Math.max(longest, now - since)), (now += 11), (since = now))) });
    for (let i = 0; i < 300; i++) {
      now += 1;
      await b.rest();
    }
    expect(longest).toBeLessThanOrEqual(7);
  });

  it('기본 쉬기는 다음 일감으로 넘어간다(그사이 화면이 그려질 수 있다)', async () => {
    const order: string[] = [];
    const b = new Breather(-1);
    const slow = b.rest().then(() => order.push('쉬고 난 뒤'));
    await Promise.resolve();
    order.push('먼저');
    await slow;
    expect(order).toEqual(['먼저', '쉬고 난 뒤']);
  });
});
