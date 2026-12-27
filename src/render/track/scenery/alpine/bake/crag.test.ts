import { describe, expect, it } from 'vitest';
import { carve, type RoadPoint } from '../../land/bake/carve';
import { crag, reliefOf } from './crag';
import { makeRaster, sample } from '../../land/bake/raster';

const road: RoadPoint[] = Array.from({ length: 201 }, (_, s) => ({ x: 0, y: 10, z: s, lx: 1, lz: 0, slope: 0, half: 9, left: 12, right: 12 }));
const N = 401;
const land = (y: number) => {
  const r = makeRaster(N, 201, 1, -200, 0);
  r.data.fill(y);
  return r;
};
/** 한 변 64칸짜리 바위 요철(0~1): 가로로 이어진다. */
const scan = { n: 64, data: Float32Array.from({ length: 64 * 64 }, (_, k) => 0.5 + 0.5 * Math.sin((k % 64) * 0.39) * Math.cos(Math.floor(k / 64) * 0.59)) };

describe('crag(깎은 벽을 바위 스캔의 요철로 깨뜨리기)', () => {
  const plain = carve(land(40), road);
  const rough = carve(land(40), road);
  crag(rough, reliefOf(scan));

  it('벽 안과 벽에서 4m까지는 그대로다(차와 가드레일이 닿는 곳)', () => {
    for (let x = -16; x <= 16; x += 1) for (let z = 20; z < 180; z += 13) expect(sample(rough.height, x, z)).toBe(sample(plain.height, x, z));
  });

  it('깎은 벽은 1m 넘게 들쭉날쭉해지고, 원래 땅보다 높아지지 않는다', () => {
    let most = 0;
    for (let k = 0; k < N * 201; k++) {
      most = Math.max(most, Math.abs(rough.height.data[k]! - plain.height.data[k]!));
      expect(rough.height.data[k]!).toBeLessThanOrEqual(40 + 1e-4);
      expect(rough.height.data[k]! + rough.cut.data[k]!).toBeCloseTo(40, 3);
    }
    expect(most).toBeGreaterThan(1);
  });

  it('깎지 않은 땅(돋운 비탈)은 건드리지 않는다', () => {
    const a = carve(land(-20), road);
    const before = Float32Array.from(a.height.data);
    crag(a, reliefOf(scan));
    expect(a.height.data).toEqual(before);
  });
});
