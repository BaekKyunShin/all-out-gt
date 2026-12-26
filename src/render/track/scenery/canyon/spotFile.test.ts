import { describe, expect, it } from 'vitest';
import { packSpots, unpackSpots, type Spot } from './spotFile';

const rng = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const box = { x0: -900, z0: -1000, x1: 1050, z1: 1000 };

function spots(n: number): Spot[] {
  const r = rng(13);
  return Array.from({ length: n }, () => {
    const kind = Math.floor(r() * 7);
    return { x: -300 + r() * 200, z: 100 + r() * 240, h: 0.3 + kind * 0.4 + r() * 0.3, kind };
  });
}

describe('덤불 · 바위 자리 담기', () => {
  it('풀면 자리는 7cm, 크기는 2cm 안에서 같고 하나도 잃지 않는다', () => {
    const list = spots(3000).concat([{ x: -900, z: -1000, h: 0.2, kind: 0 }, { x: 1049.99, z: 999.99, h: 7.5, kind: 6 }]);
    const back = unpackSpots(packSpots(list, box), box);
    expect(back).toHaveLength(list.length);
    const near = new Map<string, Spot[]>();
    for (const p of back) {
      const k = `${Math.round(p.x)},${Math.round(p.z)}`;
      near.set(k, [...(near.get(k) ?? []), p]);
    }
    for (const p of list) {
      const around = [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => near.get(`${Math.round(p.x) + a},${Math.round(p.z) + b}`) ?? []));
      expect(around.some((q) => q.kind === p.kind && Math.abs(q.x - p.x) < 0.07 && Math.abs(q.z - p.z) < 0.07 && Math.abs(q.h - p.h) < 0.02)).toBe(true);
    }
  });

  it('하나에 2.6바이트를 넘지 않는다', () => {
    expect(packSpots(spots(6000), box).length / 6000).toBeLessThan(2.6);
  });

  it('비어 있어도 된다', () => {
    expect(unpackSpots(packSpots([], box), box)).toEqual([]);
  });
});
