import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { boxOutline, gapBetween } from '../collision/outline';
import { deriveParams } from '../vehicle/params';
import { NearMissDetector, nearMissNitro, nearMissPoints, type NearMissBody, type NearMissEvent } from './nearMiss';

const DT = 1 / 120;
const HALF_LEN = 2.25;
const HALF_W = 0.95;
const BOX = boxOutline(HALF_LEN, HALF_W);
/** 두 차 중심이 이만큼 옆으로 떨어지면 차체 사이 틈이 0이다. */
const TOUCH = HALF_W * 2;

function car(x: number, z: number, speed: number, yaw = 0): NearMissBody {
  return { x, z, yaw, vx: Math.sin(yaw) * speed, vz: Math.cos(yaw) * speed, params: { outline: BOX } };
}

interface Pass {
  /** 내 속도(m/s). +Z로 달린다. */
  me: number;
  /** 상대 속도(m/s). */
  other: number;
  /** 상대 차 중심의 옆 위치(+X = 내 왼쪽). */
  lateral: number;
  /** 상대 차가 처음 내 앞 몇 m에 있는지(음수면 뒤). */
  start?: number;
  seconds?: number;
  /** 이 시각(초) 범위 동안 그 차와 부딪혔다고 알린다. */
  hitAt?: [number, number];
}

/** 같은 방향으로 달리며 상대 차 옆을 지나가는 장면을 120Hz로 흘려 사건을 모은다. */
function drive(p: Pass, det = new NearMissDetector()): NearMissEvent[] {
  const out: NearMissEvent[] = [];
  const all: NearMissEvent[] = [];
  const seconds = p.seconds ?? 6;
  const hits = new Uint8Array(1);
  for (let t = 0; t < seconds; t += DT) {
    const me = car(0, p.me * t, p.me);
    const other = car(p.lateral, (p.start ?? 20) + p.other * t, p.other);
    hits[0] = p.hitAt && t >= p.hitAt[0] && t <= p.hitAt[1] ? 1 : 0;
    out.length = 0;
    det.update(DT, me, [other], out, hits);
    all.push(...out);
  }
  return all;
}

describe('NearMissDetector: 아슬아슬 비껴가기 판정', () => {
  it('시속 100km 넘게 달리며 상대 차를 1.5m 안쪽으로 스쳐 앞지르면 한 번, 틈·상대 속도·방향과 함께 알린다', () => {
    const ev = drive({ me: 40, other: 33, lateral: TOUCH + 0.8 });
    expect(ev).toHaveLength(1);
    expect(ev[0]!.index).toBe(0);
    expect(ev[0]!.gap).toBeCloseTo(0.8, 2);
    expect(ev[0]!.relSpeed).toBeCloseTo(7, 1);
    expect(ev[0]!.speed).toBeCloseTo(40, 1);
    expect(ev[0]!.side).toBe('left');
    expect(drive({ me: 40, other: 33, lateral: -(TOUCH + 0.5) })[0]!.side).toBe('right');
  });

  it('틈이 1.5m보다 넓으면 니어미스가 아니다', () => {
    expect(drive({ me: 40, other: 33, lateral: TOUCH + 1.45 })).toHaveLength(1);
    expect(drive({ me: 40, other: 33, lateral: TOUCH + 1.6 })).toHaveLength(0);
  });

  it('시속 100km 아래에서는 아무리 가까워도 니어미스가 아니다', () => {
    expect(drive({ me: 26, other: 19, lateral: TOUCH + 0.5 })).toHaveLength(0);
    expect(drive({ me: 29, other: 22, lateral: TOUCH + 0.5 })).toHaveLength(1);
  });

  it('상대 속도가 너무 작으면(나란히 달리다 겨우 앞지름) 니어미스가 아니다', () => {
    expect(drive({ me: 40, other: 39, lateral: TOUCH + 0.5, seconds: 40 })).toHaveLength(0);
    expect(drive({ me: 40, other: 36.5, lateral: TOUCH + 0.5, seconds: 12 })).toHaveLength(1);
  });

  it('뒤에서 온 AI가 나를 앞지르는 것은 니어미스가 아니다', () => {
    expect(drive({ me: 33, other: 42, lateral: TOUCH + 0.5, start: -20 })).toHaveLength(0);
  });

  it('옆까지 갔다가 다시 뒤로 처지면(추월 실패) 니어미스가 아니다', () => {
    const det = new NearMissDetector();
    const out: NearMissEvent[] = [];
    // 상대가 앞 10m → 내 옆(0m)까지 왔다가 다시 앞 10m로 멀어진다.
    for (let k = 0; k <= 240; k++) {
      const along = k <= 120 ? 10 - k * (10 / 120) : (k - 120) * (10 / 120);
      det.update(DT, car(0, 0, 40), [car(TOUCH + 0.5, along, k <= 120 ? 30 : 50)], out);
    }
    expect(out).toHaveLength(0);
  });

  it('그 차와 부딪히면(옆을 지나는 중이거나 뒤를 들이받은 뒤) 무효다', () => {
    // 앞지르는 도중(약 2.3~2.6초 사이 옆에 붙어 있다)에 부딪힘
    expect(drive({ me: 40, other: 33, lateral: TOUCH + 0.8, hitAt: [2.4, 2.45] })).toHaveLength(0);
    // 뒤에 바짝 붙었을 때 들이받고 옆으로 빠져 앞지름
    expect(drive({ me: 40, other: 33, lateral: TOUCH + 0.8, hitAt: [1.9, 1.92] })).toHaveLength(0);
    // 차체가 겹칠 만큼 붙으면(틈 0 이하) 닿은 것으로 본다
    expect(drive({ me: 40, other: 33, lateral: TOUCH - 0.05 })).toHaveLength(0);
  });

  // 실제 차체의 앞뒤 끝은 스펙 네모와 0.3m까지 다르다: 바짝 뒤쫓다 옆으로 빠져 앞지르는 것을 네모로 재면 닿지 않아도 부딪힌 것이 된다
  it.each([
    ['ford-mustang-gt500', 'mclaren-720s'], ['ford-mustang-gt500', 'audi-r8-v10'], ['bmw-m4-csl', 'lamborghini-aventador-svj'],
    ['mclaren-720s', 'ford-mustang-gt500'], ['audi-r8-v10', 'ford-mustang-gt500'],
  ])('%s(으)로 %s 바로 뒤에 붙었다가 닿지 않고 앞지르면 센다', (mine, other) => {
    const real = (id: string) => deriveParams(CARS.find((c) => c.id === id)!);
    const me = { ...car(0, 0, 40), params: real(mine) }, lead = { ...car(0, 0, 40), params: real(other) };
    const det = new NearMissDetector(), out: NearMissEvent[] = [], side = me.params.halfWidth + lead.params.halfWidth + 0.5;
    lead.z = Math.max(...me.params.outline.ahead) - Math.min(...lead.params.outline.ahead) + 0.4; // 앞코와 꽁무니 사이 0.4m
    let closest = Infinity;
    for (let t = 0; t < 5; t += DT) {
      me.x = Math.min(side, Math.max(0, t - 0.5) * 4);
      me.vz = me.x > side * 0.75 ? 48 : 40;
      me.z += (me.vz - 40) * DT;
      closest = Math.min(closest, gapBetween(me, lead).gap);
      det.update(DT, me, [lead], out);
    }
    expect(closest).toBeGreaterThan(0.2);
    expect(out).toHaveLength(1);
    expect(out[0]!.gap).toBeGreaterThan(0.2);
    expect(out[0]!.gap).toBeLessThan(0.7);
  });

  it('한 번 앞지르면 한 번만: 같은 차를 곧바로 다시 앞질러도 쿨다운 동안은 다시 세지 않는다', () => {
    const det = new NearMissDetector({ cooldown: 5 });
    const out: NearMissEvent[] = [];
    const all: NearMissEvent[] = [];
    /** 상대 차를 앞 12m에서 뒤 12m로, 7m/s로 지나친다(약 3.4초, 들어선 지 약 2.4초에 판정). */
    const pass = (): void => {
      for (let along = 12; along >= -12; along -= 7 * DT) {
        out.length = 0;
        det.update(DT, car(0, 0, 40), [car(TOUCH + 0.6, along, 33)], out);
        all.push(...out);
      }
    };
    pass();
    expect(all).toHaveLength(1);
    // 뒤에 처진 채로 한참 있어도 다시 세지 않는다.
    for (let k = 0; k < 120; k++) det.update(DT, car(0, 0, 40), [car(TOUCH + 0.6, -12, 33)], out);
    expect(out).toHaveLength(0);
    // 쿨다운(5초) 안에 다시 앞으로 나간 차를 또 앞지르면 세지 않는다(첫 판정 뒤 약 4.4초에 두 번째 판정).
    pass();
    expect(all).toHaveLength(1);
    // 쿨다운이 지나면 다시 센다.
    for (let k = 0; k < 4 * 120; k++) det.update(DT, car(0, 0, 40), [car(TOUCH + 0.6, -30, 33)], out);
    pass();
    expect(all).toHaveLength(2);
  });

  it('양옆 차 두 대를 한꺼번에 스치면 각각 센다', () => {
    const det = new NearMissDetector();
    const out: NearMissEvent[] = [];
    const all: NearMissEvent[] = [];
    for (let t = 0; t < 6; t += DT) {
      out.length = 0;
      det.update(DT, car(0, 40 * t, 40), [car(TOUCH + 0.7, 20 + 33 * t, 33), car(-(TOUCH + 1.1), 22 + 33 * t, 33)], out);
      all.push(...out);
    }
    expect(all.map((e) => [e.index, e.side])).toEqual([
      [0, 'left'],
      [1, 'right'],
    ]);
  });

  it('어느 방향으로 달려도(차 기준 좌표) 똑같이 판정한다', () => {
    const yaw = 2.2;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const lx = Math.cos(yaw);
    const lz = -Math.sin(yaw);
    const det = new NearMissDetector();
    const out: NearMissEvent[] = [];
    const all: NearMissEvent[] = [];
    for (let t = 0; t < 6; t += DT) {
      const me = car(fx * 40 * t, fz * 40 * t, 40, yaw);
      const along = 20 + 33 * t;
      const lat = -(TOUCH + 0.9);
      out.length = 0;
      det.update(DT, me, [car(fx * along + lx * lat, fz * along + lz * lat, 33, yaw)], out);
      all.push(...out);
    }
    expect(all).toHaveLength(1);
    expect(all[0]!.side).toBe('right');
    expect(all[0]!.gap).toBeCloseTo(0.9, 2);
  });

  it('reset() 뒤에는 진행 중이던 추월을 잊는다(레이스 다시 시작)', () => {
    const det = new NearMissDetector();
    const out: NearMissEvent[] = [];
    for (let along = 12; along > 0; along -= 7 * DT) det.update(DT, car(0, 0, 40), [car(TOUCH + 0.6, along, 33)], out);
    det.reset();
    for (let along = 0; along >= -12; along -= 7 * DT) det.update(DT, car(0, 0, 40), [car(TOUCH + 0.6, along, 33)], out);
    expect(out).toHaveLength(0);
  });
});

describe('니어미스 보상', () => {
  it('가까울수록, 빠르게 스칠수록 점수가 크고 10점 단위다', () => {
    expect(nearMissPoints(0.2, 8)).toBeGreaterThan(nearMissPoints(1.2, 8));
    expect(nearMissPoints(0.8, 15)).toBeGreaterThan(nearMissPoints(0.8, 4));
    for (const p of [nearMissPoints(1.5, 3), nearMissPoints(0, 40)]) {
      expect(p % 10).toBe(0);
      expect(p).toBeGreaterThanOrEqual(200);
      expect(p).toBeLessThanOrEqual(1500);
    }
  });

  it('니트로 보너스는 가까울수록 크고 한 번에 탱크의 15%를 넘지 않는다', () => {
    expect(nearMissNitro(0.1)).toBeGreaterThan(nearMissNitro(1.4));
    expect(nearMissNitro(1.5)).toBeGreaterThan(0.03);
    expect(nearMissNitro(0)).toBeLessThanOrEqual(0.15);
  });
});
