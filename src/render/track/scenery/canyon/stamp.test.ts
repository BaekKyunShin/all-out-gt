import { describe, expect, it } from 'vitest';
import { STAMPS, stampOf, texelGlsl, texelOf } from './stamp';

describe('그림 한 칸의 크기 눈금', () => {
  it('필요한 크기보다 성기지 않고, 3%보다 더 촘촘하지도 않다', () => {
    for (const t of [0.05, 0.09, 0.1234, 0.5, 3.3, 17]) {
      const got = texelOf(stampOf(t));
      expect(got).toBeLessThanOrEqual(t * 1.0001);
      expect(got).toBeGreaterThan(t / 1.031);
    }
  });

  it('눈금 위의 값은 제 눈금으로 돌아오고, 셰이더의 식과 같다', () => {
    const [, base, per] = /\(([\d.]+) \* exp2\(c \* ([\d.]+)\)\)/.exec(texelGlsl('c'))!;
    for (let k = 0; k < STAMPS; k += 5) {
      expect(stampOf(texelOf(k))).toBe(k);
      expect(Number(base) * 2 ** ((k / 255) * Number(per))).toBeCloseTo(texelOf(k), 3);
    }
  });
});
