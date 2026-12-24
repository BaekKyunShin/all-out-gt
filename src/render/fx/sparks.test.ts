import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { createContact, resolveCarPair } from '../../sim/collision/collision';
import { calibrate } from '../../sim/vehicle/calibrate';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { hitCount, Sparks, SPARKS_MOST, type Ground } from './sparks';

const FLAT: Ground = { x: 0, y: 0, z: 0, sx: 0, sz: 0 };
/** +Z로 달리는 차(왼쪽 = +X). */
const CAR = { x: 0, z: 0, vx: 0, vz: 40 };
/** 옆구리를 맞댄 접점 · 앞차 뒤 모서리를 왼쪽 앞으로 들이받은 접점. */
const touch = (impulse: number, slide = 0) => ({ impulse, slide, x: 1, z: 0, nx: 1, nz: 0 });
const ram = (impulse: number) => ({ impulse, slide: 8, x: 0.8, z: 2.2, nx: 0, nz: 1 });

/** 시드 고정 난수. */
function rng(seed = 1): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
const alive = (s: Sparks): number[] => [...s.life.keys()].filter((i) => s.life[i]! > 0);

/** 1초 동안 fps로 돌리며 뿌린 불꽃 수. 물리는 120Hz라 그보다 빠른 화면에는 접점이 없는 프레임이 낀다. */
function emitted(fps: number, impulse: number, slide: number): number {
  const s = new Sparks(4000, rng());
  for (let k = 0; k < fps; k++) {
    const ticks = Math.floor(((k + 1) * 120) / fps + 1e-6) - Math.floor((k * 120) / fps + 1e-6);
    s.contact(1 / fps, CAR, ticks > 0 ? touch(impulse, slide) : null, 0);
  }
  return s.made;
}

describe('부딪힌 순간의 불꽃 수', () => {
  it('살짝 닿으면 없고, 셀수록 많되 끝이 있다', () => {
    expect(hitCount(500)).toBe(0);
    expect(hitCount(900)).toBeGreaterThan(15);
    expect(hitCount(1900)).toBeGreaterThan(hitCount(900));
    expect(hitCount(7700)).toBeGreaterThan(90); // 시속 160km로 들이받은 판(전에는 17)
    expect(hitCount(14000)).toBeGreaterThan(hitCount(7700) * 1.3); // 크게 엉킨 사고가 모서리 충돌보다 세 보인다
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
    for (const fps of [30, 120, 144, 240]) expect(Math.abs(emitted(fps, 0, 40) - fast)).toBeLessThan(fast * 0.03);
  });

  it('약하게 비빌 때는 한두 점이 깜박이지 않고, 몇 개씩 불규칙하게 튄다', () => {
    const s = new Sparks(4000, rng()), bursts: number[] = [];
    for (let k = 0; k < 240; k++) {
      const before = s.made;
      s.contact(1 / 60, CAR, touch(0, 4.2), 0);
      if (s.made > before) bursts.push(s.made - before);
    }
    expect(bursts.length).toBeGreaterThan(5);
    expect(bursts.length).toBeLessThan(120);
    expect(Math.min(...bursts)).toBeGreaterThanOrEqual(4);
    expect(new Set(bursts).size).toBeGreaterThan(3);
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

  it('닿은 곳에서 나온다: 날아온 만큼 되돌리면 접점이다', () => {
    for (const c of [ram(7700), touch(0, 40)]) {
      const s = new Sparks(400, rng());
      s.contact(1 / 60, CAR, c, 0);
      const on = alive(s);
      expect(on.length).toBeGreaterThan(5);
      for (const i of on) {
        const { [i]: age } = s.age;
        expect(age!).toBeLessThanOrEqual(1 / 60);
        expect(Math.hypot(s.px[i]! - (s.vx[i]! - CAR.vx) * age! - c.x, s.pz[i]! - (s.vz[i]! - CAR.vz) * age! - c.z)).toBeLessThan(0.16);
      }
    }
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

  it('폭죽처럼 사방으로 터지지 않는다: 두 차 사이를 따라 바깥으로 빠져나가 뒤로 처진다', () => {
    const s = new Sparks(400, rng());
    s.contact(1 / 60, CAR, ram(7700), 0);
    const on = alive(s), part = (test: (i: number) => boolean): number => on.filter(test).length / on.length;
    expect(part((i) => s.vz[i]! < CAR.vz)).toBeGreaterThan(0.9); // 차를 앞지르는 것이 거의 없다
    expect(part((i) => s.vx[i]! > 0)).toBeGreaterThan(0.9);
    for (let k = 0; k < 6; k++) s.update(1 / 60, FLAT);
    const later = alive(s);
    expect(later.filter((i) => s.pz[i]! - 4 < 2.2 - 0.3).length).toBeGreaterThan(later.length * 0.7);
  });

  // 벽은 0.95m 높이의 불투명한 면이라 그 너머로 간 불꽃은 보이지 않는다
  it.each([['계속 긁기', 0, 40, 0], ['비스듬히 박기', 9000, 38, 0.35]] as const)('벽에 %s: 불꽃이 벽 속으로도 내 차체 속으로도 숨지 않는다', (_, impulse, slide, yaw) => {
    const { outline } = calibrate(CARS.find((c) => c.id === 'porsche-911-gt3-rs')!), s = new Sparks(4000, rng());
    const sin = Math.sin(yaw), cos = Math.cos(yaw), out = Array.from(outline.ahead, (a, i) => [sin * a + cos * outline.left[i]!, cos * a - sin * outline.left[i]!] as const);
    const [x, z] = out.reduce((a, b) => (b[0] > a[0] ? b : a)); // 차체에서 벽(+X)에 가장 가까운 곳
    const car = { x: 0, z: 0, vx: 0, vz: 40 };
    let seen = 0, behind = 0, inside = 0;
    for (let k = 0; k < 40; k++) {
      s.update(1 / 60, FLAT);
      if (k < 20) s.contact(1 / 60, car, { impulse: k === 0 ? impulse : 0, slide, x, z: car.z + z, nx: -1, nz: 0, wall: true }, 0);
      for (const i of alive(s)) {
        let deep = -Infinity;
        const dx = s.px[i]!, dz = s.pz[i]! - car.z, ahead = sin * dx + cos * dz, left = cos * dx - sin * dz;
        for (let e = 0; e < outline.size; e++) deep = Math.max(deep, ahead * outline.nAhead[e]! + left * outline.nLeft[e]! - outline.off[e]!);
        if (s.px[i]! > x + 0.002 && s.py[i]! < 0.95) behind++;
        else if (deep < -0.05 && s.py[i]! < 0.8) inside++;
        else seen++;
      }
      car.z += 40 / 60;
    }
    const all = seen + behind + inside;
    expect(seen).toBeGreaterThan(100);
    expect(behind / all).toBeLessThan(0.2);
    expect(inside / all).toBeLessThan(0.15);
  });

  // 진짜 충돌: 람보르기니의 왼쪽 앞 모서리로 벤츠의 뒤를, 옆구리로 옆구리를
  // (앞 한가운데로 받으면 바깥까지 멀어 절반은 차체에 가려 사라진다)
  it.each([['모서리', 1.4, 4.4, 30, 0, 0.1], ['앞 한가운데', 0.5, 4.75, 30, 0, 0.6], ['옆구리', 1.95, 0.4, 40, -3, 0.1]] as const)('%s: 불꽃이 내 차체를 뚫고 지나가지 않는다', (_, x, z, speed, side, most) => {
    const make = (id: string): Vehicle => new Vehicle(calibrate(CARS.find((c) => c.id === id)!));
    const me = make('lamborghini-aventador-svj'), other = make('mercedes-amg-gt-black-series'), hit = createContact(), s = new Sparks(400, rng());
    Object.assign(me, { x: 0, z: 0, yaw: 0, vx: 0, vz: 40 });
    Object.assign(other, { x, z, yaw: 0, vx: side, vz: speed });
    expect(resolveCarPair(me, other, hit)).toBeGreaterThan(600);
    const car = { x: me.x, z: me.z, vx: 0, vz: 40 }, { outline } = me.params;
    /** 차체 속으로 들어간 깊이(m). */
    const deep = (i: number): number => {
      let out = -Infinity;
      for (let e = 0; e < outline.size; e++) out = Math.max(out, (s.pz[i]! - car.z) * outline.nAhead[e]! + (s.px[i]! - car.x) * outline.nLeft[e]! - outline.off[e]!);
      return -out;
    };
    s.contact(1 / 60, car, hit, 0);
    const born = alive(s).length;
    let through = 0;
    for (let k = 0; k < 8; k++) {
      through = Math.max(through, alive(s).filter((i) => s.py[i]! < 0.8 && deep(i) > 0.12).length);
      s.update(1 / 60, FLAT);
      car.z += 40 / 60;
    }
    expect(through / born).toBeLessThan(most);
  });

  it('옆구리를 비비면 두 차 사이를 따라 뒤로 간다(차 속으로 파고들지 않는다)', () => {
    const s = new Sparks(400, rng());
    s.contact(1 / 30, CAR, touch(0, 40), 0);
    for (const i of alive(s)) expect(Math.abs(s.vx[i]!)).toBeLessThan(Math.abs(s.vz[i]! - CAR.vz) + s.vy[i]! + 0.5);
  });

  it('차 옆에 곧게 선 줄로 남지 않는다: 위로 튄 것도 곧 뒤로 눕는다', () => {
    const s = new Sparks(400, rng());
    s.contact(1 / 60, { ...CAR, vz: 22 }, touch(4000), 0);
    for (let k = 0; k < 3; k++) s.update(1 / 60, FLAT);
    for (const i of alive(s)) expect(22 - s.vz[i]!).toBeGreaterThan(Math.abs(s.vy[i]!) * 0.3);
  });

  it('셀수록 빠르게 튀고, 태어날 때부터 뜨겁기가 저마다 달라 소수만 희게 빛난다', () => {
    const burst = (impulse: number): { speed: number; heat: number[] } => {
      const s = new Sparks(400, rng());
      s.contact(1 / 60, CAR, ram(impulse), 0);
      const on = alive(s);
      return { speed: on.reduce((t, i) => t + Math.hypot(s.vx[i]!, s.vy[i]!), 0) / on.length, heat: on.map((i) => s.heat[i]!) };
    };
    const small = burst(3000), big = burst(14000);
    expect(big.speed).toBeGreaterThan(small.speed * 1.3);
    const hot = big.heat.filter((h) => h > 0.85).length / big.heat.length;
    expect(hot).toBeGreaterThan(0.05);
    expect(hot).toBeLessThan(0.35);
    expect(Math.min(...big.heat)).toBeLessThan(0.55);
    expect(Math.max(...big.heat)).toBeLessThanOrEqual(1);
  });

  it('가장 세게 오래 긁어도 아직 빛나는 불꽃을 덮어쓰지 않는다', () => {
    const s = new Sparks(SPARKS_MOST, rng());
    let ended = 0;
    for (let k = 0; k < 300; k++) {
      const before = s.count;
      s.update(1 / 60, FLAT);
      ended += before - s.count;
      s.contact(1 / 60, CAR, touch(k % 40 === 0 ? 14000 : 0, 60), 0);
    }
    expect(s.made - ended).toBe(s.count);
  });

  it('자리가 다 차면 가장 오래된 것부터 새것으로 바꾼다', () => {
    const s = new Sparks(20, rng());
    s.contact(1 / 60, CAR, touch(9000), 0);
    expect(alive(s).length).toBe(20);
  });
});
