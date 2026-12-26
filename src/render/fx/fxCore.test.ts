import { describe, expect, it } from 'vitest';
import { ParticlePool, SkidTrails } from './fxCore';

describe('SkidTrails', () => {
  it('미끄러지는 동안 이전 점과 이어 구간을 만든다', () => {
    const t = new SkidTrails(4, 100);
    const segs: number[] = [];
    for (let k = 0; k < 5; k++) {
      const s = t.push(0, true);
      if (s >= 0) segs.push(s);
    }
    expect(segs).toEqual([0, 1, 2, 3]);
  });

  it('미끄러짐이 끊기면 새 줄을 시작한다(틈을 잇지 않는다)', () => {
    const t = new SkidTrails(4, 100);
    t.push(1, true);
    expect(t.push(1, true)).toBe(0);
    expect(t.push(1, false)).toBe(-1);
    expect(t.push(1, true)).toBe(-1);
    expect(t.push(1, true)).toBe(1);
  });

  it('가득 차면 가장 오래된 칸부터 덮어쓴다', () => {
    const t = new SkidTrails(1, 3);
    const got: number[] = [];
    for (let k = 0; k < 6; k++) {
      const s = t.push(0, true);
      if (s >= 0) got.push(s);
    }
    expect(got).toEqual([0, 1, 2, 0, 1]);
    expect(t.count).toBe(3);
  });
});

describe('ParticlePool', () => {
  it('수명이 다하면 사라진다', () => {
    const p = new ParticlePool(8);
    p.spawn({ x: 0, y: 0, z: 0, vx: 1, vy: 0, vz: 0, life: 0.5, size0: 0.2, size1: 1, r: 1, g: 1, b: 1, a: 1, drag: 0, gravity: 0, glow: false });
    p.update(0.3);
    expect(p.alive).toBe(1);
    expect(p.px[0]).toBeCloseTo(0.3);
    p.update(0.3);
    expect(p.alive).toBe(0);
  });

  it('가득 차면 가장 오래된 입자를 재사용한다', () => {
    const p = new ParticlePool(2);
    const base = { y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 10, size0: 1, size1: 1, r: 1, g: 1, b: 1, a: 1, drag: 0, gravity: 0, glow: false };
    p.spawn({ ...base, x: 1 });
    p.update(0.1);
    p.spawn({ ...base, x: 2 });
    p.update(0.1);
    p.spawn({ ...base, x: 3 });
    const xs = [p.px[0], p.px[1]].sort();
    expect(xs).toEqual([2, 3]);
    expect(p.alive).toBe(2);
  });

  it('바닥 높이는 비탈을 따라 같이 옮겨 간다(정하지 않으면 한없이 낮다)', () => {
    const p = new ParticlePool(2);
    const base = { x: 0, y: 1, z: 0, vx: 10, vy: 0, vz: -20, life: 5, size0: 1, size1: 1, r: 1, g: 1, b: 1, a: 1, drag: 0, gravity: 0, glow: false };
    p.spawn({ ...base, floor: 3, slopeX: 0.1, slopeZ: 0.05 });
    p.spawn(base);
    for (let k = 0; k < 10; k++) p.update(0.05);
    // 0.5초 동안 x로 5m, z로 −10m: 3 + 0.5 − 0.5
    expect(p.floor[0]).toBeCloseTo(3, 5);
    p.update(0.1);
    expect(p.floor[0]).toBeCloseTo(3 + 1 * 0.1 - 2 * 0.05, 5);
    expect(p.floor[1]).toBeLessThan(-1e5);
  });

  it('중력과 공기 저항이 속도를 바꾼다', () => {
    const p = new ParticlePool(1);
    p.spawn({ x: 0, y: 0, z: 0, vx: 10, vy: 0, vz: 0, life: 5, size0: 1, size1: 1, r: 1, g: 1, b: 1, a: 1, drag: 2, gravity: -9.8, glow: false });
    p.update(0.5);
    expect(p.vx[0]).toBeLessThan(10);
    expect(p.vy[0]).toBeLessThan(0);
  });
});
