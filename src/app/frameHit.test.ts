import { describe, expect, it } from 'vitest';
import { CARS } from '../data/cars';
import { deriveParams } from '../sim/vehicle/params';
import { FrameHit } from './frameHit';

const at = (x: number, z: number, impulse = 0, slide = 0) => ({ impulse, slide, x, z, nx: 0, nz: 1 });

describe('FrameHit', () => {
  it('닿은 것이 없으면 없고, 있으면 가장 센 하나만 남긴다(부딪힘이 긁힘보다 먼저)', () => {
    const hit = new FrameHit(), me = { x: 0, z: 0, yaw: 0 };
    hit.pick(at(9, 9), me);
    expect(hit.on(me)).toBeNull();
    hit.pick(at(1, 0, 0, 30), me);
    hit.pick(at(2, 0, 0, 20), me);
    expect(hit.on(me)).toMatchObject({ x: 1, slide: 30 });
    hit.pick(at(3, 0, 900, 5), me);
    hit.pick(at(4, 0, 700, 50), me);
    expect(hit.on(me)).toMatchObject({ x: 3, impulse: 900 });
    hit.clear();
    expect(hit.on(me)).toBeNull();
  });

  it('부딪힌 때의 내 차에서 본 자리를, 화면에 그린 내 차에 붙인다', () => {
    const hit = new FrameHit();
    // 시속 160km: 한 틱에 0.37m. 부딪힌 틱의 차는 (10, 100), 그린 차는 그보다 0.3m 뒤
    hit.pick(at(10.8, 102.2, 5000), { x: 10, z: 100, yaw: 0 });
    const c = hit.on({ x: 10, z: 99.7, yaw: 0 })!;
    expect(c.x).toBeCloseTo(10.8);
    expect(c.z).toBeCloseTo(101.9);
  });

  it('그사이 차가 돌았으면 자리와 방향도 함께 돈다', () => {
    const hit = new FrameHit();
    hit.pick(at(0, 2, 5000), { x: 0, z: 0, yaw: 0 }); // 코앞
    const c = hit.on({ x: 50, z: 50, yaw: Math.PI / 2 })!; // +X를 본다
    expect([c.x, c.z, c.nx, c.nz].map((v) => +v.toFixed(3))).toEqual([52, 50, 1, 0]);
  });

  it('벽에 닿은 자리는 네모의 모서리가 아니라 차체에서 벽에 가장 가까운 곳이다', () => {
    const params = deriveParams(CARS.find((c) => c.id === 'ford-mustang-gt500')!), hit = new FrameHit();
    // 왼쪽(+X) 벽에 비스듬히: 물리는 네모의 왼쪽 앞 모서리가 벽(x = 5)에 닿았다고 한다
    const yaw = 0.35, s = Math.sin(yaw), c = Math.cos(yaw), { halfLength: L, halfWidth: W, outline } = params;
    const me = { x: 5 - s * L - c * W, z: 0, yaw, params };
    hit.wall({ impulse: 5000, slide: 8, x: 5, z: c * L - s * W, nx: -1, nz: 0 }, me);
    const on = hit.on(me)!;
    expect(on.wall).toBe(true);
    expect(on.x).toBeCloseTo(5); // 벽 위
    const away = (x: number, z: number): number => Math.min(...Array.from(outline.ahead, (a, i) => Math.hypot(me.x + s * a + c * outline.left[i]! - x, c * a - s * outline.left[i]! - z)));
    expect(away(5, c * L - s * W)).toBeGreaterThan(0.45);
    expect(away(on.x, on.z)).toBeLessThan(0.3);
    hit.clear();
    hit.pick(at(1, 0, 900), me);
    expect(hit.on(me)!.wall).toBe(false);
  });
});
