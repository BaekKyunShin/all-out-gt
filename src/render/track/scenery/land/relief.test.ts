import { describe, expect, it } from 'vitest';
import { reliefOf } from './relief';

const S = 64;
/** 회색 바탕에 가로 금 하나(어두운 줄)와 오른쪽으로 갈수록 밝은 큰 얼룩. */
const px = new Uint8ClampedArray(S * S * 4).fill(255);
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  const v = (Math.abs(y - 32) <= 1 ? 70 : 150) + x * 0.4;
  px.set([v, v, v], (y * S + x) * 4);
}

describe('reliefOf(색의 밝기에서 요철 어림하기)', () => {
  const { x, y } = reliefOf(px, S);

  it('어두운 금의 위아래 면은 금 쪽으로 기운다', () => {
    // 그림의 세로는 세계의 위쪽이다: 금보다 낮은 줄(y 작은 쪽)은 위로(+), 높은 줄은 아래로 기운다.
    expect(y[29 * S + 20]!).toBeGreaterThan(140);
    expect(y[35 * S + 20]!).toBeLessThan(116);
  });

  it('평평한 자리와 느린 밝기 차이는 요철이 아니다', () => {
    for (const k of [10 * S + 20, 50 * S + 40, 12 * S + 45]) {
      expect(Math.abs(x[k]! - 128)).toBeLessThanOrEqual(3);
      expect(Math.abs(y[k]! - 128)).toBeLessThanOrEqual(3);
    }
  });
});
