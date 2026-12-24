import { describe, expect, it } from 'vitest';
import { makeRaster, type Raster } from './raster';
import { behind, spread, viewshed } from './viewshed';

const N = 201;
const field = (f: (x: number, z: number) => number): Raster => {
  const r = makeRaster(N, N, 4, -400, -400);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) r.data[j * N + i] = f(-400 + i * 4, -400 + j * 4);
  return r;
};
const at = (r: Raster, x: number, z: number): number => r.data[Math.round((z - r.z0) / r.step) * r.w + Math.round((x - r.x0) / r.step)]!;
const opt = { azimuths: 3600, near: 8, far: 390, pixel: 0.001 };

describe('viewshed(코스에서 보이는 땅)', () => {
  it('벽 뒤는 안 보이고(필요한 칸 무한대·화면 몫 0) 벽 앞면은 보인다', () => {
    const h = field((x) => (x >= 100 && x <= 120 ? 60 : 0));
    const v = viewshed(h, [{ x: 0, y: 2, z: 0 }], opt);
    expect(at(v.need, 60, 0)).toBeLessThan(0.1);
    expect(at(v.need, 100, 0)).toBeLessThan(0.15);
    expect(at(v.need, 200, 0)).toBe(Infinity);
    expect(at(v.share, 200, 0)).toBe(0);
  });

  it('필요한 칸은 거리에 비례하고, 여러 눈 가운데 가장 가까운 쪽을 따른다', () => {
    const h = field((x, z) => 0.2 * Math.hypot(x, z));
    const one = viewshed(h, [{ x: 0, y: 1, z: 0 }], opt);
    expect(at(one.need, 300, 0) / at(one.need, 148, 0)).toBeCloseTo(300 / 148, 1);
    const two = viewshed(h, [{ x: 0, y: 1, z: 0 }, { x: 200, y: 80, z: 0 }], opt);
    expect(at(two.need, 300, 0)).toBeLessThan(at(one.need, 300, 0) * 0.5);
  });

  it('화면 몫: 마주 보는 벽이 같은 땅 넓이의 비스듬한 바닥보다 훨씬 크다', () => {
    const h = field((x) => Math.max(0, x - 200) * 3);
    const v = viewshed(h, [{ x: 0, y: 2, z: 0 }], opt);
    expect(at(v.share, 208, 0)).toBeGreaterThan(at(v.share, 180, 0) * 20);
  });

  it('arc를 주면 그 방향으로 벌린 만큼만 본다(출발 전 영상의 카메라)', () => {
    const v = viewshed(field(() => 0), [{ x: 0, y: 50, z: 0 }], { ...opt, arc: { az: Math.PI / 2, half: 0.5 } });
    expect(at(v.need, 200, 0)).toBeLessThan(Infinity);
    expect(at(v.need, 200, 80)).toBeLessThan(Infinity);
    expect(at(v.need, 200, 160)).toBe(Infinity);
    expect(at(v.need, -200, 0)).toBe(Infinity);
  });

  it('behind: 이미 보이던 칸은 그대로 두고, 새 눈에만 보이는 칸은 성기게 더한다', () => {
    const [road, air] = [makeRaster(3, 1, 1, 0, 0), makeRaster(3, 1, 1, 0, 0)];
    road.data.set([2, Infinity, Infinity]);
    air.data.set([1, 1.5, Infinity]);
    expect([...behind(road, air, 4).data]).toEqual([2, 6, Infinity]);
  });

  it('spread: 보이는 칸 둘레 몇 칸까지 이웃의 가장 촘촘한 값으로 번진다(가장자리에 구멍이 나지 않게)', () => {
    const r = makeRaster(9, 9, 1, 0, 0);
    r.data.fill(Infinity);
    r.data[4 * 9 + 4] = 2;
    const s = spread(r, 2);
    expect(s.data[4 * 9 + 6]).toBe(2);
    expect(s.data[2 * 9 + 2]).toBe(2);
    expect(s.data[4 * 9 + 7]).toBe(Infinity);
  });
});
