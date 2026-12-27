import { describe, expect, it } from 'vitest';
import { RELIEF, reliefOf } from './relief';
import * as reference from './reliefReference';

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

describe('빠르게 풀어 쓴 셈', () => {
  const N = 96;
  let seed = 3;
  const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  const rock = new Uint8Array(N * N * 4);
  for (let k = 0; k < N * N; k++) for (let c = 0; c < 3; c++) rock[k * 4 + c] = Math.min(255, Math.max(0, 110 + 70 * Math.sin((k % N) * 0.3) * Math.cos(Math.floor(k / N) * 0.11) + 90 * (rand() - 0.5)));

  it('기준 셈과 바이트까지 같다', () => {
    for (const img of [px, rock]) {
      const side = Math.sqrt(img.length / 4);
      const [fast, slow] = [reliefOf(img, side), reference.reliefOf(img, side)];
      expect(fast.x).toEqual(slow.x);
      expect(fast.y).toEqual(slow.y);
    }
  });

  it('띠로 나눠 셈해도(위아래로 reach칸 더 읽으면) 가운데는 통째로 셈한 것과 같다', () => {
    const whole = reliefOf(rock, N);
    for (const [from, rows] of [[0, 32], [32, 32], [64, 32]] as const) {
      const lo = Math.max(0, from - RELIEF.reach);
      const hi = Math.min(N, from + rows + RELIEF.reach);
      const part = reliefOf(rock.subarray(lo * N * 4, hi * N * 4), N, hi - lo);
      const cut = (a: Uint8Array): Uint8Array => a.slice((from - lo) * N, (from - lo + rows) * N);
      // 띠의 처음부터 더해 온 합이라 끝자리가 한 눈금 다를 수 있다.
      for (const c of ['x', 'y'] as const) cut(part[c]).forEach((v, k) => expect(Math.abs(v - whole[c][from * N + k]!)).toBeLessThanOrEqual(1));
    }
  });
});
