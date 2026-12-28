import { describe, expect, it } from 'vitest';
import { LampWatch, lampGain } from './startVoice';

describe('등이 켜지는 순간 찾기', () => {
  it('등이 하나 켜질 때마다 한 번씩, 그 등의 번호를 준다', () => {
    const w = new LampWatch();
    expect([0, 0, 1, 1, 2, 3, 3, 4, 5, 5].map((n) => w.next(n))).toEqual([0, 0, 1, 0, 2, 3, 0, 4, 5, 0]);
  });

  it('꺼질 때(출발 · 다시 시작)는 울리지 않고, 다시 켜지면 첫 등부터 센다', () => {
    const w = new LampWatch();
    expect([5, 0, 0, 1].map((n) => w.next(n))).toEqual([5, 0, 0, 1]);
  });

  it('한 프레임에 여러 등이 켜지면 한 번만 울린다', () => {
    const w = new LampWatch();
    expect([1, 4, 4].map((n) => w.next(n))).toEqual([1, 4, 0]);
  });

  it('창을 떠나 있다 돌아온 프레임(친구 방)은 지나간 등을 울리지 않고, 그다음 등부터 울린다', () => {
    const w = new LampWatch();
    expect(w.next(1)).toBe(1);
    expect(w.next(3, true)).toBe(0);
    expect(w.next(3)).toBe(0);
    expect(w.next(4)).toBe(4);
  });
});

describe('등마다 크기', () => {
  it('첫 등에서 마지막 등까지 조금씩 커지되 차이는 1dB 안이다(첫 등부터 또렷해야 다섯을 셀 수 있다)', () => {
    const g = [1, 2, 3, 4, 5].map(lampGain);
    for (let i = 1; i < 5; i++) expect(g[i]!).toBeGreaterThan(g[i - 1]!);
    expect(g[4]!).toBe(1);
    expect(20 * Math.log10(g[4]! / g[0]!)).toBeLessThan(1);
  });
});
