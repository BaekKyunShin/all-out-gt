import { describe, expect, it } from 'vitest';
import { bumpySurface } from '../land/surfaceTestKit';
import { packRocks, unpackRocks } from './rockFile';

const box = { x0: -100, z0: -100, x1: 100, z1: 100 };

describe('바위 파일', () => {
  it('모양 넷과 자리를 한 파일에 담고 그대로 꺼낸다', () => {
    const shapes = [5, 9, 6, 7].map((n, k) => ({ tall: 0.3 + k * 0.1, surface: bumpySurface(n, 255) }));
    const spots = Array.from({ length: 500 }, (_, k) => ({ x: ((k * 37) % 190) - 95, z: ((k * 91) % 190) - 95, h: 0.2 + (k % 30) * 0.1, kind: k % 4 }));
    const back = unpackRocks(packRocks(shapes, spots, box), box);
    expect(back.shapes.map((s) => s.surface.index.length)).toEqual(shapes.map((s) => s.surface.index.length));
    back.shapes.forEach((s, k) => expect(s.tall).toBeCloseTo(shapes[k]!.tall, 3));
    expect(back.spots).toHaveLength(500);
    expect(new Set(back.spots.map((s) => s.kind))).toEqual(new Set([0, 1, 2, 3]));
  });
});
