import { describe, expect, it } from 'vitest';
import { Cut } from './cut';

const run = (c: Cut, seconds: number, dt = 1 / 60): number[] => {
  const seen: number[] = [];
  for (let t = 0; t < seconds; t += dt) {
    c.update(dt);
    seen.push(c.level);
  }
  return seen;
};

describe('장면을 어둡게 한 사이에 바꾸기', () => {
  it('다 어두워진 순간에만 바꾸고 다시 밝아진다', () => {
    const c = new Cut(), at: number[] = [];
    expect(c.level).toBe(0);
    c.run(() => at.push(c.level));
    expect(at).toEqual([]);
    expect(c.busy).toBe(true);
    const seen = run(c, 1);
    expect(at).toEqual([1]);
    expect(Math.max(...seen)).toBe(1);
    expect(seen.at(-1)).toBe(0);
    expect(c.busy).toBe(false);
    const steps = seen.slice(1).map((v, i) => Math.abs(v - seen[i]!));
    expect(Math.max(...steps)).toBeLessThan(0.4);
  });

  it('바로 어둡게(sudden): 서서히 어두워지지 않고 다음 장면부터 다 어둡다. 밝아지는 것은 같다', () => {
    const c = new Cut(), at: number[] = [];
    c.run(() => at.push(c.level), null, true);
    c.update(1 / 60);
    expect([at, c.level]).toEqual([[1], 1]);
    const seen = run(c, 1);
    expect(seen[0]).toBeGreaterThan(0.9);
    expect(seen.at(-1)).toBe(0);
  });

  it('어두워지는 사이에 더 온 것은 함께 바꾸고, 밝아지는 중이면 다시 어두워진다', () => {
    const c = new Cut(), order: string[] = [];
    c.run(() => order.push('a'));
    c.update(0.05);
    c.run(() => order.push('b'));
    run(c, 0.2);
    expect(order).toEqual(['a', 'b']);
    const level = c.level;
    expect(level).toBeGreaterThan(0);
    c.run(() => order.push(`c@${c.level}`));
    c.update(1 / 60);
    expect(c.level).toBeGreaterThan(level);
    run(c, 1);
    expect(order).toEqual(['a', 'b', 'c@1']);
  });

  it('기다릴 것이 있으면 어두운 채로 있되 정한 시간을 넘기지 않는다', () => {
    let ready = false;
    const c = new Cut();
    c.run(() => undefined, { until: () => ready, atMost: 1 });
    run(c, 0.7);
    expect(c.level).toBe(1);
    ready = true;
    run(c, 0.6);
    expect(c.level).toBe(0);
    ready = false;
    c.run(() => undefined, { until: () => ready, atMost: 1 });
    run(c, 0.9);
    expect(c.level).toBe(1);
    run(c, 0.9);
    expect(c.level).toBe(0);
  });

  it('now는 어둡게 하지 않고 밀린 것까지 그 자리에서 바꾼다(장면이 보이지 않을 때)', () => {
    const c = new Cut(), order: string[] = [];
    c.run(() => order.push('a'));
    c.now(() => order.push('b'));
    expect(order).toEqual(['a', 'b']);
    expect(c.level).toBe(0);
    expect(c.busy).toBe(false);
  });
});
