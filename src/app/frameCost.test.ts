import { describe, expect, it } from 'vitest';
import { COST, frameCost } from './frameCost';

/** 그릴 때마다 costs의 다음 시간이 흐르는 시계(끝나면 마지막 값을 되풀이). */
function clock(costs: number[]): { draw(): void; now(): number; drawn: number } {
  const c = {
    at: 0,
    drawn: 0,
    draw: () => void (c.at += costs[Math.min(c.drawn++, costs.length - 1)]!),
    now: () => c.at,
  };
  return c;
}

describe('frameCost — 장면 한 장을 그리는 데 드는 시간을 그 자리에서 잰다', () => {
  it('첫 장은 버린다: 앞 프레임이 밀려 있거나 갓 온 것을 올리느라 길다', () => {
    const c = clock([300, 12]);
    expect(frameCost(c.draw, c.now)).toBe(12);
    expect(c.drawn).toBe(1 + COST.frames);
  });

  it('가장 짧은 장을 쓴다: 사이에 한 번 멈칫해도 느리다고 하지 않는다', () => {
    const c = clock([30, 12, 90, 13]);
    expect(frameCost(c.draw, c.now)).toBe(12);
  });

  it('느린 PC에서 출발이 오래 멈추지 않게 COST.spendMs를 넘기면 그만 그린다(적어도 한 장은 잰다)', () => {
    const slow = clock([80]);
    expect(frameCost(slow.draw, slow.now)).toBe(80);
    expect(slow.drawn).toBeLessThanOrEqual(1 + Math.ceil(COST.spendMs / 80));
    const crawl = clock([900]);
    expect(frameCost(crawl.draw, crawl.now)).toBe(900);
    expect(crawl.drawn).toBe(2);
  });
});
