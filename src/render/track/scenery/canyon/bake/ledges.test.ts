import { describe, expect, it } from 'vitest';
import { ledge, wallSetback } from './ledges';

describe('ledge(층마다 튀어나오고 들어간 정도)', () => {
  it('−1~1 사이이고, 층의 경계에서 패인다', () => {
    const v = Array.from({ length: 4000 }, (_, k) => ledge(40 + (k % 7) * 3, -20 + k * 0.005));
    for (const q of v) expect(Math.abs(q)).toBeLessThanOrEqual(1);
    expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(1);
  });

  it('같은 층이라도 벽을 따라 바뀐다: 한 줄로 이어진 띠가 아니다', () => {
    const along = Array.from({ length: 400 }, (_, k) => ledge(k * 0.5, -6.2));
    const mean = along.reduce((a, b) => a + b, 0) / along.length;
    const spread = Math.sqrt(along.reduce((a, b) => a + (b - mean) ** 2, 0) / along.length);
    expect(spread).toBeGreaterThan(0.15);
  });
});

describe('wallSetback(벽 앞면을 안팎으로 미는 거리)', () => {
  it('바닥은 밀지 않고, 얇은 층의 벽을 가장 크게, 큰 절벽은 조금만 민다', () => {
    const most = (up: number, rel: number, cut: number): number => Math.max(...Array.from({ length: 300 }, (_, k) => Math.abs(wallSetback(up, k * 0.7, rel + (k % 10) * 0.1, cut))));
    expect(most(0.95, -8, 0)).toBe(0);
    expect(most(0.1, -8, 0)).toBeGreaterThan(0.35);
    expect(most(0.1, -8, 0)).toBeLessThan(1.3);
    expect(most(0.1, 40, 0)).toBeLessThan(most(0.1, -8, 0) * 0.45);
  });

  it('길을 내며 깎은 벽은 어느 높이에서나 층이 드러난다', () => {
    const most = (cut: number): number => Math.max(...Array.from({ length: 300 }, (_, k) => Math.abs(wallSetback(0.1, k * 0.7, 25 + (k % 10) * 0.1, cut))));
    expect(most(1)).toBeGreaterThan(most(0) * 1.8);
  });
});
