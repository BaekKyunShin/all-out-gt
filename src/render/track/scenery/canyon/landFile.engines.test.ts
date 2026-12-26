import { describe, expect, it } from 'vitest';
import { packHeights, unpackHeights } from '../land/heightCodec';
import { bumpySurface } from '../land/surfaceTestKit';
import { frameOf } from './frame';
import { landParts, packLand, type LandPlace, type Piece } from './landFile';
import { texelOf } from './stamp';

/**
 * 땅과 절벽은 Node가 담고 브라우저가 푼다. 푸는 쪽의 짐작이 끝자리 하나라도 다르면 그 뒤가 모두 깨진다 → 크로미움·WebKit·파이어폭스가 Node와 같은 바이트를 내는지 본다.
 * 담는 식을 바꾸면 아래 지문도 바뀐다: 새 값으로 고치고 협곡을 다시 쓴다(node scripts/assets/canyon.mjs write).
 */
function mark(...parts: ArrayBufferView[]): string {
  let h = 0x811c9dc5;
  for (const p of parts) for (const b of new Uint8Array(p.buffer, p.byteOffset, p.byteLength)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** Node가 낸 값. */
const LAND = { bytes: 15549, mark: 'a526d0a9', parts: 'ff3eb839' };
const HEIGHTS = { mark: 'f44fab81', data: '7bdaa7ed' };

describe('구운 땅 풀기(엔진마다 같은 바이트)', () => {
  it('겉면과 그림 조각', () => {
    const s = bumpySurface(60, 255, { holes: true, patches: 24 });
    const place: LandPlace = { origin: [-880, -200, -976], scale: [1 / 32, 1 / 64, 1 / 32] };
    const pieces = Array.from({ length: 23 }, (_, k): Piece => {
      const axis = [127 - k * 3, k * 4, (k * 41) % 127] as const;
      const f = frameOf(...axis);
      return { axis, stamp: 20 + k, layer: k % 12, px: k * 9, py: 255 - k * 7, u0: Math.floor((f.u[0] * -800) / texelOf(20 + k)), v0: Math.floor((f.v[1] * 300) / texelOf(20 + k)) };
    });
    const file = packLand(s, pieces, place);
    const { wall, soil } = landParts(file, place, 60, 2048);
    expect([file.length, mark(file)]).toEqual([LAND.bytes, LAND.mark]);
    expect(mark(wall.position, wall.face, wall.tile, wall.sky, wall.index, soil.position, soil.normal, soil.sky, soil.index)).toBe(LAND.parts);
  });

  it('높이', () => {
    const [w, h] = [150, 90];
    const data = Float32Array.from({ length: w * h }, (_, k) => ((k % w) * 7) / 16 - (Math.floor(k / w) * 5) / 8 + (k % w > 60 ? 45 : 0) + ((k * 7919) % 13) / 8);
    const { bytes, meta } = packHeights({ w, h, step: 1, x0: 0, z0: 0, data }, 0.5);
    expect(mark(bytes)).toBe(HEIGHTS.mark);
    expect(mark(unpackHeights(bytes, meta).data)).toBe(HEIGHTS.data);
  });
});
