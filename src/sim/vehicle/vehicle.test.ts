import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { purePursuitSteer } from '../ai/purePursuit';
import type { Track } from '../track/track';
import { calibrate } from './calibrate';
import { deriveParams } from './params';
import { bankedTrack, bumpyTrack, flatTrack, slopeTrack } from './testTracks';
import { FULL_ASSISTS, NO_ASSISTS, emptyInput, type Assists, type DriverInput } from './types';
import { Vehicle } from './vehicle';

const DT = 1 / 120;
const DEG = Math.PI / 180;
const r8 = CARS.find((c) => c.id === 'audi-r8-v10')!;

function makeCar(track: Track, s = 0): Vehicle {
  const v = new Vehicle(deriveParams(r8));
  v.placeAt(track, s);
  return v;
}

function run(v: Vehicle, track: Track, seconds: number, input: Partial<DriverInput>, assists: Assists = FULL_ASSISTS, each?: () => void): void {
  const inp = { ...emptyInput(), ...input };
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    v.step(DT, inp, { track, gripScale: 1, assists });
    each?.();
  }
}

describe('Vehicle on flat ground', () => {
  const track = flatTrack();

  // 사용자 결정(2026-12-02): R 복귀는 남기되 부스트 게이지를 채워 주는 허점은 막는다.
  it('트랙 복귀(R): 지금 자리의 도로 가운데에 앞을 보고 멈춰 서고, 부스트 게이지는 그대로다', () => {
    const v = makeCar(track);
    run(v, track, 2, { throttle: 1 });
    v.yaw += 2;
    v.nitro = 0.2;
    const s = v.q.s;
    v.recover(track);
    expect(v.speed).toBe(0);
    expect(Math.abs(v.q.lateral)).toBeLessThan(0.05);
    expect(Math.abs(v.q.s - s)).toBeLessThan(track.spacing);
    expect(v.nitro).toBe(0.2);
    const ref = makeCar(track);
    ref.placeAt(track, v.q.s);
    expect(v.yaw).toBeCloseTo(ref.yaw, 6);
  });

  it('stays still with no input', () => {
    const v = makeCar(track);
    const x0 = v.x;
    const z0 = v.z;
    run(v, track, 2, {});
    expect(Math.abs(v.speed)).toBeLessThan(0.01);
    expect(Math.hypot(v.x - x0, v.z - z0)).toBeLessThan(0.05);
  });

  it('accelerates straight ahead under throttle', () => {
    const v = makeCar(track);
    const yaw0 = v.yaw;
    run(v, track, 4, { throttle: 1 });
    expect(v.speed).toBeGreaterThan(20);
    expect(Math.abs(v.yaw - yaw0)).toBeLessThan(1 * DEG);
    expect(Math.abs(v.lateralSpeed)).toBeLessThan(0.2);
  });

  it('turns left when steering left', () => {
    const v = makeCar(track);
    v.setSpeed(20);
    const yaw0 = v.yaw;
    run(v, track, 1, { steer: -1, throttle: 0.3 });
    expect(v.yawRate).toBeGreaterThan(0.1);
    expect(v.yaw).toBeGreaterThan(yaw0 + 0.1);
  });

  it('stops under braking and stays stopped once released', () => {
    const v = makeCar(track);
    v.setSpeed(25);
    let t = 0;
    while (v.speed > 0.05 && t < 6) {
      run(v, track, DT, { brake: 1 });
      t += DT;
    }
    expect(t).toBeLessThan(6);
    run(v, track, 2, {});
    expect(Math.abs(v.speed)).toBeLessThan(0.05);
  });

  it('engages reverse when the brake is held after stopping', () => {
    const v = makeCar(track);
    run(v, track, 3, { brake: 1 });
    expect(v.gearbox.gear).toBe(-1);
    expect(v.speed).toBeLessThan(-1);
  });

  it('kicks the rear out with handbrake and steering at speed', () => {
    const v = makeCar(track);
    v.setSpeed(25);
    run(v, track, 0.7, { steer: -1, handbrake: true }, NO_ASSISTS);
    expect(Math.abs(v.rearSlipAngle)).toBeGreaterThan(10 * DEG);
    expect(Math.abs(v.bodySlipAngle)).toBeGreaterThan(8 * DEG);
  });

  it('keeps a sudden lane change more stable with the stability assist', () => {
    const peakSlip = (assists: Assists): number => {
      const v = makeCar(track);
      v.setSpeed(45);
      let peak = 0;
      run(v, track, 0.6, { steer: -1 }, assists, () => (peak = Math.max(peak, Math.abs(v.bodySlipAngle))));
      run(v, track, 0.6, { steer: 1 }, assists, () => (peak = Math.max(peak, Math.abs(v.bodySlipAngle))));
      run(v, track, 1.5, {}, assists, () => (peak = Math.max(peak, Math.abs(v.bodySlipAngle))));
      return peak;
    };
    expect(peakSlip(FULL_ASSISTS)).toBeLessThan(peakSlip(NO_ASSISTS));
  });
});

describe('Vehicle on uneven ground', () => {
  it('rolls downhill with no input and holds with the handbrake', () => {
    const track = slopeTrack();
    const free = makeCar(track);
    run(free, track, 3, {});
    expect(free.speed).toBeLessThan(-0.3);
    const held = makeCar(track);
    run(held, track, 3, { handbrake: true });
    expect(Math.abs(held.speed)).toBeLessThan(0.05);
  });

  it('follows the road height on hills', () => {
    const track = slopeTrack();
    const v = makeCar(track);
    v.setSpeed(20);
    run(v, track, 5, { throttle: 0.5 });
    expect(Math.abs(v.y - v.q.height)).toBeLessThan(0.15);
  });

  it('takes off over a sharp crest at speed and lands again', () => {
    const track = bumpyTrack();
    const v = makeCar(track);
    v.setSpeed(42);
    let flew = false;
    let landedAfter = false;
    run(v, track, 4, { throttle: 0.6 }, FULL_ASSISTS, () => {
      if (v.airborne) flew = true;
      else if (flew) landedAfter = true;
    });
    expect(flew).toBe(true);
    expect(landedAfter).toBe(true);
  });
});

describe('Vehicle on a banked corner', () => {
  const track = bankedTrack();
  const radius = 200;
  const bank = 24 * DEG;

  function averageSideForce(speed: number): number {
    const v = makeCar(track);
    v.setSpeed(speed);
    v.yawRate = speed / radius;
    let sum = 0;
    let n = 0;
    const steps = Math.round(5 / DT);
    for (let i = 0; i < steps; i++) {
      const input: DriverInput = {
        ...emptyInput(),
        steer: purePursuitSteer(v, track, 18, 0),
        steerMode: 'direct',
        throttle: Math.max(0, Math.min(1, (speed - v.speed) * 0.6)),
      };
      v.step(DT, input, { track, gripScale: 1, assists: NO_ASSISTS });
      if (i > steps / 2) {
        sum += v.tireLateralForce;
        n++;
      }
    }
    expect(Math.abs(v.q.lateral)).toBeLessThan(2);
    return sum / n / (v.params.mass * 9.81);
  }

  it('needs almost no tire side force at the neutral speed', () => {
    const neutral = Math.sqrt(9.81 * radius * Math.tan(bank));
    expect(Math.abs(averageSideForce(neutral))).toBeLessThan(0.05);
  });

  it('needs outward tire force when slower than neutral', () => {
    const neutral = Math.sqrt(9.81 * radius * Math.tan(bank));
    expect(averageSideForce(neutral * 0.7)).toBeLessThan(-0.1);
  });
});

describe('drift intent', () => {
  const track = flatTrack();
  const rx7 = CARS.find((c) => c.id === 'mazda-rx7')!;

  function rx7Car(): Vehicle {
    const v = new Vehicle(deriveParams(rx7));
    v.placeAt(track, 0);
    v.setSpeed(18);
    return v;
  }

  it('catches unintended power oversteer when assists are on', () => {
    const v = rx7Car();
    let peak = 0;
    run(v, track, 1.0, { steer: -0.7, throttle: 0.3 });
    run(v, track, 2.5, { steer: -0.7, throttle: 1 }, FULL_ASSISTS, () => (peak = Math.max(peak, Math.abs(v.bodySlipAngle))));
    expect(peak).toBeLessThan(15 * DEG);
  });

  it('holds the drift only while the handbrake is held', () => {
    const v = rx7Car();
    v.setSpeed(22);
    let sliding = 0;
    run(v, track, 1.5, { steer: -1, throttle: 1, handbrake: true }, FULL_ASSISTS, () => {
      if (Math.abs(v.bodySlipAngle) > 12 * DEG) sliding += DT;
    });
    expect(v.driftMode).toBe(true);
    expect(sliding).toBeGreaterThan(1);
    run(v, track, 0.8, { steer: -1, throttle: 1 });
    expect(v.driftMode).toBe(false);
    expect(Math.abs(v.bodySlipAngle)).toBeLessThan(8 * DEG);
  });
});

describe('브레이크로는 드리프트가 걸리지 않는다(게임 보정 차)', () => {
  const track = flatTrack();
  const LEFT = -1;

  // 짧게 톡 치는 브레이크는 holdDrift.test.ts가 본다.
  for (const car of CARS) {
    it(`${car.id}: 브레이크를 길게 밟으며 꺾어 들어가면(트레일 브레이킹) 8° 넘게 미끄러지지 않는다`, () => {
      const v = new Vehicle(calibrate(car));
      v.placeAt(track, 0);
      v.setSpeed(100 / 3.6);
      let peak = 0;
      const watch = (): void => void (peak = Math.max(peak, Math.abs(v.bodySlipAngle)));
      run(v, track, 1.0, { steer: LEFT, brake: 1 }, FULL_ASSISTS, watch);
      run(v, track, 1.0, { steer: LEFT, throttle: 0.5 }, FULL_ASSISTS, watch);
      expect(peak).toBeLessThan(8 * DEG);
    });
  }
});

describe('드리프트 중 조향(게임 보정 차)', () => {
  // 유지·풀림·방향키 놓기·반대로 꺾기는 holdDrift.test.ts가 12대로 본다.
  it('반대로 꺾기(카운터스티어)는 고속 점진 조향 없이 선형으로 들어간다', () => {
    const track = flatTrack();
    const v = new Vehicle(calibrate(CARS.find((c) => c.id === 'porsche-911-gt3-rs')!));
    v.placeAt(track, 0);
    v.setSpeed(100 / 3.6);
    run(v, track, 1.3, { steer: -1, throttle: 1, handbrake: true });
    expect(v.driftMode).toBe(true);
    // 왼쪽 끝까지 → 오른쪽으로 3스텝: 내부 값이 0을 지나기 전 중간쯤.
    run(v, track, 3 * DT, { steer: 1, throttle: 1, handbrake: true });
    expect(Math.abs(v.steering.value)).toBeGreaterThan(0.3);
    expect(Math.abs(v.steering.value)).toBeLessThan(0.8);
    expect(v.steering.output).toBeCloseTo(v.steering.value, 6);
  });
});

describe('다시 놓기(placeAt): 새 차와 같은 상태', () => {
  const track = flatTrack();
  const params = calibrate(CARS.find((c) => c.id === 'porsche-911-gt3-rs')!);

  /** 후진으로 물러났다가, 가속하다 핸드브레이크로 미끄러지며 변속 중인 순간까지 몬 차. */
  function busyCar(): Vehicle {
    const v = new Vehicle(params);
    v.placeAt(track, 0);
    // 정지에서 제동을 누르고 있으면 후진 기어로 들어가 물러난다. 가속하면 멈춰 서서 다시 1단.
    const env = { track, gripScale: 1, assists: FULL_ASSISTS };
    const back = { ...emptyInput(), brake: 1 };
    for (let i = 0; i < 120 && v.gearbox.gear !== -1; i++) v.step(DT, back, env);
    expect(v.gearbox.gear).toBe(-1);
    run(v, track, 0.5, { brake: 1 });
    expect(v.speed).toBeLessThan(-1);
    const gas = { ...emptyInput(), throttle: 1 };
    for (let i = 0; i < 240 && v.gearbox.gear === -1; i++) v.step(DT, gas, env);
    expect(v.gearbox.gear).toBe(1);
    const boost = { ...emptyInput(), throttle: 1, nitro: true };
    for (let i = 0; i < 600 && v.speed < 27; i++) v.step(DT, boost, env);
    run(v, track, 0.3, { throttle: 1, steer: -1, handbrake: true });
    const inp = { ...emptyInput(), throttle: 1, steer: -1, handbrake: true };
    for (let i = 0; i < 1200 && !(v.gearbox.shifting && v.driftMode); i++) v.step(DT, inp, env);
    return v;
  }

  /** 정해 둔 조작: 가속 → 핸드브레이크 드리프트 → 제동 → 부스트 가속. */
  function scripted(t: number, out: DriverInput): DriverInput {
    Object.assign(out, emptyInput());
    if (t < 400) out.throttle = 1;
    else if (t < 440) Object.assign(out, { throttle: 1, steer: -1, handbrake: true });
    else if (t < 800) Object.assign(out, { throttle: 1, steer: -1 });
    else if (t < 1000) out.brake = 1;
    else Object.assign(out, { throttle: 1, steer: 0.5, nitro: true });
    return out;
  }

  it('변속·드리프트 도중에 다시 놓아도 새 차와 비트 단위로 같게 달린다(부스트 게이지만 이어진다)', () => {
    const a = busyCar();
    expect(a.gearbox.shifting).toBe(true);
    expect(a.driftMode).toBe(true);
    a.placeAt(track, 0);
    const b = new Vehicle(params);
    b.placeAt(track, 0);
    b.nitro = a.nitro;
    const ia = emptyInput();
    const ib = emptyInput();
    for (let t = 0; t < 1500; t++) {
      a.step(DT, scripted(t, ia), { track, gripScale: 1, assists: FULL_ASSISTS });
      b.step(DT, scripted(t, ib), { track, gripScale: 1, assists: FULL_ASSISTS });
      if (a.x !== b.x || a.z !== b.z || a.yaw !== b.yaw || a.speed !== b.speed || a.rpm !== b.rpm) {
        expect.fail(`틱 ${t}에서 갈라졌다: Δx ${a.x - b.x}, Δspeed ${a.speed - b.speed}, Δrpm ${a.rpm - b.rpm}`);
      }
    }
    expect(a.nitro).toBe(b.nitro);
  });

  /** 정지에서 제동을 잠깐 눌러 후진 타이머가 도는 중인 차(후진 기어로 들어가면 타이머는 0으로 돌아간다). */
  function aboutToReverse(): Vehicle {
    const v = new Vehicle(params);
    v.placeAt(track, 0);
    run(v, track, 0.1, { brake: 1 });
    return v;
  }

  const state = (v: Vehicle): Record<string, unknown> => {
    const { scratch: _s, force: _f, ...rest } = v as unknown as Record<string, unknown>;
    return rest;
  };

  it('다시 놓은 차의 상태 값이 모두 새 차와 같다(스텝마다 덮어쓰는 계산용 버퍼 빼고)', () => {
    const a = busyCar();
    a.placeAt(track, 0);
    const b = new Vehicle(params);
    b.placeAt(track, 0);
    b.nitro = a.nitro;
    expect(state(a)).toEqual(state(b));
  });

  it('드리프트를 푸는 도중에 다시 놓아도 상태 값이 새 차와 같다', () => {
    const a = busyCar();
    run(a, track, 0.05, { throttle: 1, steer: -1 });
    const { driftExit, rearLock, handbrakeHeld } = state(a);
    expect(driftExit).toBeGreaterThan(0.5);
    expect(rearLock).toBeLessThan(1);
    expect(handbrakeHeld).toBe(false);
    a.placeAt(track, 0);
    const b = new Vehicle(params);
    b.placeAt(track, 0);
    b.nitro = a.nitro;
    expect(state(a)).toEqual(state(b));
  });

  it('벽에 밀려 아직 잃을 속도가 남은 채 다시 놓아도 새 차와 같다(R로 복귀한 차가 이어서 느려지지 않는다)', () => {
    const a = new Vehicle(params);
    a.placeAt(track, 0);
    a.wallDrag = 12;
    a.recover(track);
    const b = new Vehicle(params);
    b.placeAt(track, 0);
    expect(state(a)).toEqual(state(b));
  });

  it('후진으로 들어가기 직전에 다시 놓아도 상태 값이 새 차와 같다', () => {
    const a = aboutToReverse();
    expect(a.gearbox.gear).toBe(1);
    expect(state(a).reverseTimer).toBeGreaterThan(0);
    a.placeAt(track, 0);
    const b = new Vehicle(params);
    b.placeAt(track, 0);
    expect(state(a)).toEqual(state(b));
  });
});
