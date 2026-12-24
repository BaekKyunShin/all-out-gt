import { describe, expect, it } from 'vitest';
import { SNOW_BIGGEST, SNOW_LOOK, SnowSpray, snowKick, type SnowCar } from './snowSpray';

/** 고정 난수(mulberry32) — 시험이 판마다 같게. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEG = Math.PI / 180;
/** +Z로 speed(m/s) 달리는 차. slip = 차 머리가 진행 방향에서 왼쪽(+X)으로 돌아간 각(도) — 꽁무니는 오른쪽(−X)으로 흐른다. */
function car(speed: number, slip = 0, more: Partial<SnowCar> = {}): SnowCar {
  const wheel = { steer: 0, skid: 0, locked: false, spinning: false, surface: 'asphalt' as const };
  return { vx: 0, vz: speed, yaw: slip * DEG, airborne: false, q: { nx: 0, ny: 1, nz: 0 }, wheels: [wheel, wheel, wheel, wheel], ...more };
}

interface Drive {
  snow: SnowSpray;
  /** 차가 지금 있는 z. */
  z: number;
}
/** 차 한 대(또는 여러 대)를 seconds초 달리며 네 바퀴에서 뿌린다. */
function drive(c: SnowCar, seconds: number, { fps = 60, capacity = 1000, others = 0 } = {}): Drive {
  const snow = new SnowSpray(capacity, seeded(7));
  const rivals = Array.from({ length: others }, () => ({ ...c }));
  const dt = 1 / fps;
  let z = 0;
  for (let k = 0; k < Math.round(seconds * fps); k++) {
    z += c.vz * dt;
    rivals.forEach((r, j) => {
      for (let i = 0; i < 4; i++) snow.wheel(r, i, { x: 100 + j * 10, y: 0, z: z + (i < 2 ? 1.3 : -1.3) }, r, dt, 20);
    });
    for (let i = 0; i < 4; i++) snow.wheel(c, i, { x: i % 2 ? -0.8 : 0.8, y: 0, z: z + (i < 2 ? 1.3 : -1.3) }, c, dt);
    snow.update(dt);
  }
  return { snow, z };
}
const each = (s: SnowSpray): number[] => [...s.pool.life.keys()].filter((i) => s.pool.life[i]! > 0);
const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

describe('snowKick — 바퀴가 눈을 얼마나, 어디로 차내나', () => {
  it('곧게 달리면 눈가루만 날리고, 빠를수록 많다', () => {
    const slow = snowKick(car(12), 2), fast = snowKick(car(50), 2);
    expect(slow.plume).toBe(0);
    expect(fast.plume).toBe(0);
    expect(slow.powder).toBeGreaterThan(0);
    expect(fast.powder).toBeGreaterThan(slow.powder * 1.5);
  });

  it('평범한 코너(미끄럼 2도)는 거의 그대로, 드리프트(25도)는 끝까지 뿜는다', () => {
    expect(snowKick(car(45, 2), 2).plume).toBeLessThan(0.05);
    expect(snowKick(car(33, 25), 2).plume).toBeGreaterThan(0.95);
  });

  it('꽁무니가 흐르는 쪽(코너 바깥)과 뒤로 뿜는다', () => {
    const left = snowKick(car(33, 25), 2), right = snowKick(car(33, -25), 2);
    expect(left.outX).toBeLessThan(-0.5);
    expect(right.outX).toBeGreaterThan(0.5);
    expect(left.outZ).toBeLessThan(0);
  });

  it('제자리에서 바퀴가 헛돌면 뒤로 뿜는다', () => {
    const wheel = { steer: 0, skid: 1, locked: false, spinning: true, surface: 'asphalt' as const };
    const k = snowKick(car(1, 0, { wheels: [wheel, wheel, wheel, wheel] }), 2);
    expect(k.plume).toBeGreaterThan(0.3);
    expect(k.outZ).toBeLessThan(-0.9);
  });

  it('서 있거나 떠 있으면 없다', () => {
    for (const c of [car(0), car(40, 25, { airborne: true })]) {
      const k = snowKick(c, 2);
      expect([k.powder, k.plume]).toEqual([0, 0]);
    }
  });
});

describe('SnowSpray', () => {
  it('곧게 달릴 때는 낮고 옅게 깔린다(앞을 가리지 않는다)', () => {
    const { snow, z } = drive(car(50), 1);
    const p = snow.pool, live = each(snow);
    expect(live.length).toBeGreaterThan(15);
    for (const i of live) {
      expect(p.py[i]!).toBeLessThan(0.8);
      expect(p.size1[i]!).toBeLessThan(1.5);
      expect(p.pz[i]!).toBeLessThan(z + 1.3 + 0.2); // 앞바퀴보다 앞에 뜨지 않는다
    }
  });

  it('드리프트하면 훨씬 많고 크게, 코너 바깥으로 퍼진다', () => {
    const straight = drive(car(33), 1).snow, left = drive(car(33, 28), 1).snow, right = drive(car(33, -28), 1).snow;
    const area = (s: SnowSpray): number => each(s).reduce((a, i) => a + s.pool.size1[i]! ** 2 * s.pool.color[i * 4 + 3]!, 0);
    expect(area(left)).toBeGreaterThan(area(straight) * 4);
    expect(mean(each(left).map((i) => left.pool.px[i]!))).toBeLessThan(-1);
    expect(mean(each(right).map((i) => right.pool.px[i]!))).toBeGreaterThan(1);
  });

  it('드리프트 눈구름도 추적 카메라 눈높이 위로 솟지 않는다', () => {
    const { snow } = drive(car(33, 28), 2);
    for (const i of each(snow)) expect(snow.pool.py[i]!).toBeLessThan(1.7);
  });

  it('여덟 대가 모두 미끄러져도 양과 크기가 상한을 넘지 않는다', () => {
    for (const capacity of [480, 1000]) {
      const { snow } = drive(car(33, 28), 3, { capacity, others: 7 });
      expect(each(snow).length).toBeLessThanOrEqual(capacity);
      for (const i of each(snow)) expect(snow.pool.size1[i]!).toBeLessThanOrEqual(SNOW_BIGGEST);
    }
  });

  it('상대 차들이 상한을 채워도 내 차의 눈은 남는다', () => {
    const mine = (s: SnowSpray): number => each(s).filter((i) => s.pool.px[i]! < 60).length;
    const alone = mine(drive(car(33, 28), 3).snow), crowded = mine(drive(car(33, 28), 3, { others: 7 }).snow);
    expect(crowded).toBeGreaterThan(alone * 0.8);
  });

  it('여덟 대가 곧게 달리는 동안은 상대 차의 눈가루가 상한에 걸려 끊기지 않는다', () => {
    const { snow } = drive(car(50), 3, { others: 7 });
    expect(each(snow).length).toBeLessThan(1000 * 0.55);
    for (let j = 0; j < 7; j++) expect(each(snow).filter((i) => Math.abs(snow.pool.px[i]! - 100 - j * 10) < 4).length).toBeGreaterThan(12);
  });

  it('멀리 있는 차는 덜 뿌린다', () => {
    const at = (gap: number): number => {
      const snow = new SnowSpray(1000, seeded(5)), c = car(50);
      for (let k = 0; k < 60; k++) for (let i = 0; i < 4; i++) snow.wheel(c, i, { x: 0, y: 0, z: 0 }, c, 1 / 60, gap);
      return each(snow).length;
    };
    expect(at(80)).toBeLessThan(at(15) * 0.6);
    expect(at(80)).toBeGreaterThan(5);
  });

  it('상한이 작은 품질에서는 덜 뿌린다', () => {
    const low = each(drive(car(33, 28), 2, { capacity: 480 }).snow).length, high = each(drive(car(33, 28), 2).snow).length;
    expect(low).toBeLessThan(high * 0.6);
    expect(low).toBeGreaterThan(20);
  });

  it('프레임률이 달라도 비슷한 양이다', () => {
    const at = (fps: number): number => each(drive(car(33, 28), 2, { fps }).snow).length;
    expect(at(30) / at(120)).toBeGreaterThan(0.85);
    expect(at(30) / at(120)).toBeLessThan(1.15);
  });

  it('한 프레임에 뿌린 것이 바퀴가 지나온 길에 흩어진다(덩어리로 끊겨 보이지 않게)', () => {
    const snow = new SnowSpray(1000, seeded(3));
    const c = car(50);
    for (let k = 0; k < 12; k++) snow.wheel(c, 2, { x: 0, y: 0, z: 0 }, c, 1 / 30);
    snow.update(1 / 30);
    const zs = each(snow).map((i) => snow.pool.pz[i]!);
    expect(Math.min(...zs)).toBeLessThan(-0.2);
    expect(Math.max(...zs)).toBeLessThan(0.2);
  });

  it('눈은 타이어 뒤에서 나온다(차체·바퀴를 뿌옇게 덮지 않게)', () => {
    const snow = new SnowSpray(1000, seeded(9)), c = car(33, 28);
    for (let k = 0; k < 20; k++) snow.wheel(c, 2, { x: 0, y: 0, z: 0 }, c, 1 / 60);
    snow.update(1 / 60);
    const p = snow.pool, puffs = each(snow).filter((i) => p.color[i * 4 + 2] !== SNOW_LOOK.grain);
    // 차 머리 방향(왼쪽 28도)으로 잰 앞뒤 자리
    const ahead = mean(puffs.map((i) => p.px[i]! * Math.sin(28 * DEG) + p.pz[i]! * Math.cos(28 * DEG)));
    expect(ahead).toBeLessThan(-0.3);
  });

  it('상대 차의 눈가루는 이어진 줄기다(꼬리 끝에 덩어리가 따로 떨어지지 않게)', () => {
    const snow = new SnowSpray(1000, seeded(4)), dt = 1 / 60;
    const cars = Array.from({ length: 7 }, () => car(48));
    let worst = 0;
    for (let f = 0; f < 240; f++) {
      const z = f * dt * 48;
      cars.forEach((c, k) => { for (const i of [2, 3]) snow.wheel(c, i, { x: k * 6 + i, y: 0, z: z + k * 9 }, c, dt, 6 + k * 9); });
      snow.update(dt);
      if (f < 90 || f % 5) continue;
      // 가장 가까운 상대 차의 왼쪽 뒷바퀴 줄기만: 보일 만큼 짙은 눈가루의 앞뒤 간격
      const line = each(snow).filter((i) => Math.abs(snow.pool.px[i]! - 2) < 1.4 && (1 - snow.pool.age[i]! / snow.pool.life[i]!) > 0.3).map((i) => z - snow.pool.pz[i]!).sort((a, b) => a - b);
      for (let i = 1; i < line.length; i++) worst = Math.max(worst, line[i]! - line[i - 1]!);
    }
    expect(worst).toBeGreaterThan(0);
    expect(worst).toBeLessThan(0.9); // 눈가루 하나의 지름 안쪽 — 넘으면 짙은 곳과 빈 곳이 번갈아 와 뻐끔뻐끔 뿜는 것처럼 보인다
  });

  it('드리프트 눈은 연기가 아니라 눈덩이로 읽힌다: 크고 작은 덩이가 구름보다 훨씬 많고 부채꼴로 튄다', () => {
    const { snow } = drive(car(33, 28), 1.5), p = snow.pool, look = (i: number): number => p.color[i * 4 + 2]!;
    const chunks = each(snow).filter((i) => look(i) === SNOW_LOOK.grain), clouds = each(snow).filter((i) => look(i) === SNOW_LOOK.plume);
    expect(chunks.length).toBeGreaterThan(clouds.length * 2);
    expect(chunks.filter((i) => p.size0[i]! > 0.06).length).toBeGreaterThan(15);
    expect(chunks.filter((i) => p.size0[i]! < 0.045).length).toBeGreaterThan(120);
    // 차에서 본 날아가는 방향이 넓게 벌어진다
    const turn = chunks.map((i) => Math.atan2(p.vx[i]!, 33 - p.vz[i]!) / DEG).sort((a, b) => a - b);
    expect(turn[Math.floor(turn.length * 0.9)]! - turn[Math.floor(turn.length * 0.1)]!).toBeGreaterThan(35);
  });

  it('눈구름은 1초 안에 가라앉고, 눈덩이는 땅에 닿으면 사라진다', () => {
    const { snow } = drive(car(33, 28), 1), p = snow.pool;
    for (let k = 0; k < 40; k++) {
      snow.update(1 / 60);
      for (const i of each(snow)) if (p.color[i * 4 + 2] === SNOW_LOOK.grain) expect(p.py[i]!).toBeGreaterThan(p.color[i * 4 + 1]! - 0.01);
      expect(snow.alive).toBe(each(snow).length);
    }
    for (let k = 0; k < 14; k++) snow.update(1 / 60); // 모두 0.9초
    expect(snow.alive).toBe(0);
  });

  it('상대 일곱 대가 흩어져 곧게 달릴 때 가까운 차의 눈가루 양이 출렁이지 않는다', () => {
    const snow = new SnowSpray(1000, seeded(12)), cars = Array.from({ length: 7 }, () => car(48)), dt = 1 / 60, seen: number[] = [];
    for (let f = 0; f < 420; f++) {
      const z = f * dt * 48;
      cars.forEach((c, k) => { for (let i = 0; i < 4; i++) snow.wheel(c, i, { x: k * 20 + i, y: 0, z: z + k * 9 }, c, dt, 6 + k * 9); });
      snow.update(dt);
      if (f >= 120) seen.push(each(snow).filter((i) => snow.pool.px[i]! < 10).length);
    }
    expect(Math.min(...seen) / Math.max(...seen)).toBeGreaterThan(0.85);
    expect(mean(seen)).toBeGreaterThan(60);
  });

  it('드리프트 눈구름은 고르게 이어진다(둥근 덩이 하나가 따로 떨어져 나가지 않게)', () => {
    const { snow } = drive(car(33, 28), 2), p = snow.pool;
    const cloud = each(snow).filter((i) => p.color[i * 4 + 2] === SNOW_LOOK.plume);
    expect(cloud.length).toBeGreaterThan(110); // 옅은 것을 많이
    for (const i of cloud) expect(p.color[i * 4 + 3]!).toBeLessThan(0.5);
    // 바퀴 곁은 작고 진하게, 바깥으로 갈수록 크고 옅게 흩어진다
    const small = cloud.filter((i) => p.size1[i]! < 0.9), wide = cloud.filter((i) => p.size1[i]! >= 0.9);
    const thick = (list: number[]): number => mean(list.map((i) => p.color[i * 4 + 3]!));
    expect(small.length).toBeGreaterThan(cloud.length * 0.25);
    expect(thick(small)).toBeGreaterThan(thick(wide) * 1.2);
  });

  it('내가 드리프트해도 상대 차의 눈이 남는다(모든 품질)', () => {
    for (const capacity of [480, 734, 1000]) {
      const theirs = (withMe: boolean): number => {
        const snow = new SnowSpray(capacity, seeded(6)), me = car(33, 28), rival = car(33, 28);
        for (let f = 0; f < 180; f++) {
          for (let i = 0; i < 4; i++) {
            snow.wheel(rival, i, { x: 100, y: 0, z: 0 }, rival, 1 / 60, 15);
            if (withMe) snow.wheel(me, i, { x: 0, y: 0, z: 0 }, me, 1 / 60);
          }
          snow.update(1 / 60);
        }
        return each(snow).filter((i) => snow.pool.px[i]! > 50).length;
      };
      const alone = theirs(false);
      expect(alone).toBeGreaterThan(30);
      expect(theirs(true)).toBeGreaterThan(alone * 0.85);
    }
  });

  it('오르막·내리막에서도 노면을 따라간다(묻히거나 떠오르지 않는다)', () => {
    for (const slope of [0.08, -0.08]) for (const [speed, slip, top] of [[45, 0, 0.8], [33, 28, 1.7]] as const) {
      const ny = 1 / Math.hypot(1, slope), snow = new SnowSpray(1000, seeded(8)), c = car(speed, slip, { q: { nx: 0, ny, nz: -slope * ny } });
      let z = 0;
      for (let f = 0; f < 90; f++) {
        z += speed / 60;
        for (let i = 0; i < 4; i++) snow.wheel(c, i, { x: 0, y: z * slope, z }, c, 1 / 60);
        snow.update(1 / 60);
      }
      const p = snow.pool, live = each(snow), puffs = live.filter((i) => p.color[i * 4 + 2] !== SNOW_LOOK.grain);
      for (const i of live) {
        const ground = p.pz[i]! * slope;
        expect(p.color[i * 4 + 1]!).toBeCloseTo(ground, 2); // 그리는 쪽이 읽는 바닥 높이
        expect(p.py[i]! - ground).toBeLessThan(top);
      }
      expect(mean(puffs.map((i) => p.py[i]! - p.pz[i]! * slope))).toBeGreaterThan(0.15);
    }
  });

  it('다 가라앉으면 비고, 지우면 바로 빈다', () => {
    const { snow } = drive(car(33, 28), 1);
    for (let k = 0; k < 180; k++) snow.update(1 / 60);
    expect(snow.alive).toBe(0);
    const again = drive(car(33, 28), 1).snow;
    again.clear();
    expect(each(again)).toEqual([]);
  });
});
