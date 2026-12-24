import { describe, expect, it } from 'vitest';
import { hitCount, Sparks, type Ground } from './sparks';

const FLAT: Ground = { x: 0, y: 0, z: 0, sx: 0, sz: 0 };
const CAR = { vx: 0, vz: 40 };
const touch = (impulse: number, slide = 0) => ({ impulse, slide, x: 1, z: 0, nx: 1, nz: 0 });

/** 시드 고정 난수. */
function rng(seed = 1): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
const alive = (s: Sparks): number[] => [...s.life.keys()].filter((i) => s.life[i]! > 0);

/** 1초 동안 fps로 돌리며 뿌린 불꽃 수. */
function emitted(fps: number, impulse: number, slide: number): number {
  const s = new Sparks(4000, rng());
  for (let k = 0; k < fps; k++) s.contact(1 / fps, CAR, touch(impulse, slide), 0);
  return s.made;
}

describe('부딪힌 순간의 불꽃 수', () => {
  it('살짝 닿으면 없고, 셀수록 많되 끝이 있다', () => {
    expect(hitCount(500)).toBe(0);
    expect(hitCount(900)).toBeGreaterThan(15);
    expect(hitCount(1900)).toBeGreaterThan(hitCount(900));
    expect(hitCount(7700)).toBeGreaterThan(90); // 시속 160km로 들이받은 판(전에는 17)
    expect(hitCount(1e6)).toBe(hitCount(2e6));
  });

  it('밀고 있는 동안 프레임마다 다시 부딪혀도 넘치지 않고, 화면이 빨라도 늘지 않는다', () => {
    const at60 = emitted(60, 1000, 0), at120 = emitted(120, 1000, 0);
    expect(at60).toBeLessThan(700);
    expect(Math.abs(at120 - at60)).toBeLessThan(at60 * 0.1);
  });
});

describe('긁는 동안의 불꽃 줄기', () => {
  it('천천히 비비면 없고, 빨리 긁을수록 많으며, 화면 속도와 상관없이 초당 수가 같다', () => {
    expect(emitted(60, 0, 2)).toBe(0);
    const slow = emitted(60, 0, 8), fast = emitted(60, 0, 40);
    expect(fast).toBeGreaterThan(slow * 2);
    for (const fps of [30, 120]) expect(Math.abs(emitted(fps, 0, 40) - fast)).toBeLessThan(fast * 0.03);
  });

  it('한 프레임에 뿌린 것이 한 점에 뭉치지 않는다', () => {
    const s = new Sparks(400, rng());
    s.contact(1 / 30, CAR, touch(0, 40), 0);
    const z = alive(s).map((i) => s.pz[i]!);
    expect(Math.max(...z) - Math.min(...z)).toBeGreaterThan(0.15);
  });
});

describe('불꽃 하나하나', () => {
  it('가늘고(3cm 아래), 수명과 빠르기가 저마다 다르다', () => {
    const s = new Sparks(400, rng());
    s.contact(1 / 60, CAR, touch(9000), 0);
    const on = alive(s), life = on.map((i) => s.life[i]!), speed = on.map((i) => Math.hypot(s.vx[i]! - CAR.vx, s.vy[i]!, s.vz[i]! - CAR.vz));
    for (const i of on) expect(s.width[i]!).toBeLessThan(0.03);
    expect(Math.max(...life) / Math.min(...life)).toBeGreaterThan(4);
    expect(Math.max(...speed) / Math.min(...speed)).toBeGreaterThan(3);
  });

  it('바닥(비탈도) 아래로 꺼지지 않고, 일부는 튀어 오른다', () => {
    const hill: Ground = { x: 0, y: 2, z: 0, sx: 0, sz: 0.06 }, s = new Sparks(400, rng());
    s.contact(1 / 60, CAR, touch(9000), 2);
    let bounced = 0;
    for (let k = 0; k < 90; k++) {
      const before = alive(s).map((i) => [i, s.vy[i]!] as const);
      s.update(1 / 60, hill);
      for (const i of alive(s)) expect(s.py[i]!).toBeGreaterThanOrEqual(2 + s.pz[i]! * 0.06 - 1e-3);
      for (const [i, vy] of before) if (s.life[i]! > 0 && vy < -0.5 && s.vy[i]! > 0) bounced++;
    }
    expect(bounced).toBeGreaterThan(10);
  });

  it('공기에 밀려 차보다 뒤로 처지고, 2초 안에 모두 꺼진다', () => {
    const s = new Sparks(400, rng());
    s.contact(1 / 60, CAR, touch(9000), 0);
    for (let k = 0; k < 12; k++) s.update(1 / 60, FLAT);
    const on = alive(s), mean = on.reduce((a, i) => a + s.pz[i]!, 0) / on.length;
    expect(mean).toBeLessThan(40 * 0.2 - 0.8);
    for (let k = 0; k < 108; k++) s.update(1 / 60, FLAT);
    expect(alive(s).length).toBe(0);
    expect(s.count).toBe(0);
  });

  it('폭죽처럼 둥글게 퍼지지 않고 달리는 쪽으로 길게 흩어진다', () => {
    const s = new Sparks(400, rng());
    s.contact(1 / 60, CAR, touch(9000), 0);
    for (let k = 0; k < 6; k++) s.update(1 / 60, FLAT);
    const on = alive(s), dev = (a: Float32Array): number => {
      const mean = on.reduce((t, i) => t + a[i]!, 0) / on.length;
      return Math.sqrt(on.reduce((t, i) => t + (a[i]! - mean) ** 2, 0) / on.length);
    };
    expect(dev(s.pz)).toBeGreaterThan(dev(s.px) * 3);
    expect(dev(s.pz)).toBeGreaterThan(dev(s.py) * 2);
  });

  it('자리가 다 차면 가장 오래된 것부터 새것으로 바꾼다', () => {
    const s = new Sparks(20, rng());
    s.contact(1 / 60, CAR, touch(9000), 0);
    expect(alive(s).length).toBe(20);
  });
});
