import { describe, expect, it } from 'vitest';
import { findBoulders, packBoulders, unpackBoulders } from './boulders';
import { carve, type RoadPoint } from '../../land/bake/carve';
import { makeRaster, sample } from '../../land/bake/raster';

const road: RoadPoint[] = Array.from({ length: 401 }, (_, s) => ({ x: 0, y: 10, z: s, lx: 1, lz: 0, slope: 0, half: 9, left: 12, right: 12 }));
// 동쪽(왼쪽)은 25m 높은 땅을 깎은 벽, 서쪽은 길과 같은 높이의 풀밭.
const land = makeRaster(401, 401, 1, -200, 0);
for (let j = 0; j < 401; j++) for (let i = 0; i < 401; i++) land.data[j * 401 + i] = i > 200 ? 35 : 10;
const carved = carve(land, road);
const list = findBoulders(carved);

describe('findBoulders(벽 밑에 굴러 떨어진 바위와 풀밭의 바위)', () => {
  it('벽 바깥면에서 2m 안에는 바위의 어느 부분도 닿지 않는다', () => {
    expect(list.length).toBeGreaterThan(20);
    for (const b of list) expect(sample(carved.away, b.x, b.z) - b.size * 0.6).toBeGreaterThan(2);
  });

  it('깎은 벽 밑에 몰리고 풀밭에는 드물다', () => {
    const foot = list.filter((b) => b.x > 0).length;
    expect(foot).toBeGreaterThan((list.length - foot) * 2);
  });

  it('땅에 앉는다: 가파른 벽 가운데에는 놓지 않고, 높이는 땅 높이다', () => {
    for (const b of list) {
      expect(b.y).toBeCloseTo(sample(carved.height, b.x, b.z), 3);
      const steep = Math.abs(sample(carved.height, b.x + 1, b.z) - sample(carved.height, b.x - 1, b.z)) / 2;
      expect(steep).toBeLessThan(1);
    }
  });

  it('앉은 땅의 노멀을 안다(비탈에서 아래쪽이 뜨지 않게 눕힌다)', () => {
    for (const b of list) {
      const dx = (sample(carved.height, b.x + 1, b.z) - sample(carved.height, b.x - 1, b.z)) / 2;
      const up = Math.sqrt(1 - b.nx * b.nx - b.nz * b.nz);
      expect(-b.nx / up).toBeCloseTo(dx, 3);
    }
  });

  it('같은 땅이면 늘 같은 자리다', () => {
    expect(findBoulders(carved)).toEqual(list);
  });

  it('묶은 자료를 풀면 6cm 안에서 같다', () => {
    const back = unpackBoulders(packBoulders(list));
    expect(back.length).toBe(list.length);
    back.forEach((b, k) => {
      const a = list[k]!;
      for (const c of ['x', 'y', 'z', 'size'] as const) expect(Math.abs(a[c] - b[c])).toBeLessThan(0.06);
      expect(Math.abs(a.yaw - b.yaw)).toBeLessThan(0.03);
      expect(b.kind).toBe(a.kind);
      expect(Math.hypot(a.nx - b.nx, a.nz - b.nz)).toBeLessThan(0.01);
    });
  });
});
