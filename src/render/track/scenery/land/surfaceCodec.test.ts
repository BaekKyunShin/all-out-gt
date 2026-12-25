import { describe, expect, it } from 'vitest';
import { bumpySurface, bytesPerCorner } from './surfaceTestKit';
import { decodeSurface, encodeSurface, type Surface } from './surfaceCodec';

/** 차례와 상관없는 모습: 삼각형마다 세 꼭짓점의 값(가장 작은 것부터 돌려 적는다)과 조각. */
function faces(s: Surface): string[] {
  const corner = (v: number): string => [...s.position.subarray(v * 3, v * 3 + 3), ...s.normal.subarray(v * 3, v * 3 + 3), s.sky[v]].join(',');
  return Array.from({ length: s.index.length / 3 }, (_, t) => {
    const c = [0, 1, 2].map((e) => corner(s.index[t * 3 + e]!));
    const first = c.indexOf([...c].sort()[0]!);
    return [...c.slice(first), ...c.slice(0, first), s.patch ? s.patch[t] : ''].join('|');
  }).sort();
}

describe('구운 겉면 담기', () => {
  it('풀면 삼각형마다 자리·방향·하늘이 그대로다(차례만 바뀐다)', () => {
    const s = bumpySurface(40, 511);
    const back = decodeSurface(encodeSurface(s));
    expect(back.one).toBe(511);
    expect(back.sky).toHaveLength(s.sky.length);
    expect(faces(back)).toEqual(faces(s));
  });

  it('구멍이 뚫리고 여러 덩어리로 갈린 겉면과 그림 조각도 그대로다', () => {
    const s = bumpySurface(48, 127, { holes: true, patches: 9 });
    const back = decodeSurface(encodeSurface(s));
    expect(faces(back)).toEqual(faces(s));
  });

  it('한 변을 셋이 나눠 쓰거나 한 점에서만 만나는 겉면도 잃지 않는다', () => {
    const position = Uint16Array.from([0, 0, 0, 100, 0, 0, 0, 100, 0, 0, 0, 100, 0, 200, 0, 300, 300, 300, 310, 300, 300, 0, 65535, 65535]);
    const n = position.length / 3;
    const s: Surface = { position, normal: Int16Array.from({ length: n * 3 }, (_, k) => (k % 3 === 1 ? 127 : 0)), one: 127, sky: new Uint8Array(n).fill(200), index: Uint32Array.from([0, 1, 2, 1, 0, 3, 0, 1, 4, 0, 5, 6, 7, 5, 0]) };
    expect(faces(decodeSurface(encodeSurface(s)))).toEqual(faces(s));
  });

  it('삼각형이 없어도 된다', () => {
    const back = decodeSurface(encodeSurface({ position: new Uint16Array(0), normal: new Int16Array(0), one: 127, sky: new Uint8Array(0), index: new Uint32Array(0) }));
    expect(back.index).toHaveLength(0);
  });

  it('매끈한 겉면은 꼭짓점 하나에 5바이트가 되지 않는다(자리 6 + 방향 3 + 하늘 1 + 잇기 12바이트를)', () => {
    expect(bytesPerCorner(bumpySurface(60, 127))).toBeLessThan(5);
  });
});
