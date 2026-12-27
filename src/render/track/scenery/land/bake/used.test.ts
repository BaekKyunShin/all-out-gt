import { describe, expect, it } from 'vitest';
import { usedTexels } from './used';

/** 꼭짓점(16바이트: u16 x·y·z·층, u16 u·v, …) 만들기. */
const vertices = (list: readonly [u: number, v: number, layer: number][], side: number): Uint8Array => {
  const out = new Uint8Array(list.length * 16);
  const view = new DataView(out.buffer);
  list.forEach(([u, v, layer], k) => {
    view.setUint16(k * 16 + 6, layer, true);
    view.setUint16(k * 16 + 8, Math.round((u / side) * 65535), true);
    view.setUint16(k * 16 + 10, Math.round((v / side) * 65535), true);
  });
  return out;
};

describe('산 그림에서 실제로 읽는 칸', () => {
  const side = 64;
  const mesh = { vertices: vertices([[10, 10, 1], [30, 10, 1], [10, 30, 1]], side), index: new Uint32Array([0, 1, 2]) };
  const at = (m: Uint8Array, x: number, y: number, l: number): number => m[(l * side + y) * side + x]!;

  it('삼각형이 덮는 칸과 둘레 pad칸만 1이다(그 층에서만)', () => {
    const m = usedTexels([mesh], side, 2, 4);
    expect(at(m, 12, 12, 1)).toBe(1);
    expect(at(m, 7, 15, 1)).toBe(1);
    expect(at(m, 22, 22, 1)).toBe(1);
    expect(at(m, 3, 15, 1)).toBe(0);
    expect(at(m, 28, 28, 1)).toBe(0);
    expect(at(m, 12, 12, 0)).toBe(0);
  });

  it('감긴 방향이 반대여도, 한 줄로 눌린 삼각형이어도 둘레를 남긴다', () => {
    const back = usedTexels([{ ...mesh, index: new Uint32Array([0, 2, 1]) }], side, 2, 4);
    expect(back).toEqual(usedTexels([mesh], side, 2, 4));
    const line = usedTexels([{ vertices: vertices([[10, 20, 0], [30, 20, 0], [20, 20, 0]], side), index: new Uint32Array([0, 1, 2]) }], side, 1, 3);
    expect(at(line, 20, 20, 0)).toBe(1);
    expect(at(line, 20, 40, 0)).toBe(0);
  });

  it('여러 메시를 합친다(품질마다 메시가 다르다)', () => {
    const other = { vertices: vertices([[40, 40, 0], [50, 40, 0], [40, 50, 0]], side), index: new Uint32Array([0, 1, 2]) };
    const m = usedTexels([mesh, other], side, 2, 2);
    expect(at(m, 12, 12, 1)).toBe(1);
    expect(at(m, 42, 42, 0)).toBe(1);
  });
});
