import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { packHeights, unpackHeights, type Heights } from './heightCodec';

const rng = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

/** 완만한 들에 곧은 절벽 하나, 조금 거친 땅. */
function land(w: number, h: number): Heights {
  const r = rng(9);
  const data = Float32Array.from({ length: w * h }, (_, k) => {
    const i = k % w;
    const j = (k - i) / w;
    return 0.04 * i - 0.02 * j + (i > w * 0.4 + ((j >> 3) % 5) && i < w * 0.7 ? 60 : 0) + r() * 0.6;
  });
  return { w, h, step: 1, x0: -10, z0: 5, data };
}

describe('packHeights · unpackHeights(높이 담기)', () => {
  it('풀면 눈금의 절반 안에서 그대로다', () => {
    const h = land(91, 57);
    const { bytes, meta } = packHeights(h, 0.25);
    const back = unpackHeights(bytes, meta);
    expect(back).toMatchObject({ w: 91, h: 57, step: 1, x0: -10, z0: 5 });
    for (let k = 0; k < h.data.length; k++) expect(Math.abs(back.data[k]! - h.data[k]!)).toBeLessThanOrEqual(0.12501);
  });

  it('다시 담으면 바이트까지 같다(풀린 값이 정확히 눈금 위에 있다)', () => {
    const { bytes, meta } = packHeights(land(64, 40), 0.5);
    expect(packHeights(unpackHeights(bytes, meta), 0.5).bytes).toEqual(bytes);
  });

  it('한 줄·한 칸짜리와 큰 낙차도 담는다', () => {
    for (const [w, h] of [[1, 1], [1, 9], [9, 1], [2, 2]] as const) {
      const data = Float32Array.from({ length: w * h }, (_, k) => (k % 2 ? 4000 : -300));
      const { bytes, meta } = packHeights({ w, h, step: 1, x0: 0, z0: 0, data }, 0.5);
      expect(unpackHeights(bytes, meta).data).toEqual(data);
    }
  });

  it('이웃과의 차이를 deflate로 담는 것보다 작다', () => {
    const h = land(300, 300);
    const q = Array.from(h.data, (v) => Math.round(v / 0.5));
    const plain = Int16Array.from(q, (v, k) => v - (k % 300 ? q[k - 1]! : 0));
    expect(packHeights(h, 0.5).bytes.length).toBeLessThan(deflateSync(plain, { level: 9 }).length * 0.8);
  });
});
