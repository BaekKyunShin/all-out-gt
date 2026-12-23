import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROVING_GROUND } from '../data/tracks/proving';
import { CARS } from '../data/cars';
import { createContact, type Contact } from '../sim/collision/collision';
import { NearMissDetector } from '../sim/race/nearMiss';
import { SIM_STEP } from '../sim/step';
import { buildTrack } from '../sim/track/track';
import { calibrate } from '../sim/vehicle/calibrate';
import { FULL_ASSISTS, emptyInput } from '../sim/vehicle/types';
import { Vehicle } from '../sim/vehicle/vehicle';
import { CarPack, stepAi, type PackRivals } from './carPack';

const track = buildTrack(PROVING_GROUND.layout);
const env = { track, gripScale: 1, assists: FULL_ASSISTS };
const params = calibrate(CARS[0]!);
const START = 200;

function car(s: number, lateral: number, speed: number): Vehicle {
  const v = new Vehicle(params);
  v.placeAt(track, s, lateral);
  v.setSpeed(speed);
  return v;
}

/** 상대 차: 저마다 제 속도 그대로 굴러간다. */
class Coasting implements PackRivals {
  readonly cars: Vehicle[];
  steps = 0;
  constructor(cars: Vehicle[]) {
    this.cars = cars;
  }
  step(_all: readonly Vehicle[], gripScale: number): void {
    this.steps++;
    for (const v of this.cars) v.step(SIM_STEP, emptyInput(), { track, gripScale, assists: FULL_ASSISTS });
  }
}

const none = (): void => {};
let pack: CarPack;
beforeEach(() => {
  pack = new CarPack();
});

function run(me: Vehicle, others: Vehicle[], seconds: number, racing = true, onPair: (imp: number, c: Contact) => void = none, input = emptyInput()): Coasting {
  const ai = new Coasting(others);
  pack.reset(me, others);
  for (let t = 0; t < seconds; t += SIM_STEP) pack.tick(racing, input, env, ai, onPair);
  return ai;
}

describe('CarPack — 내 차와 AI의 한 틱(레이스와 방 판이 같이 쓴다)', () => {
  it('앞차 뒤에 붙으면 가장 센 앞차를 기억하고, 공기저항이 줄고 부스트가 조금씩 찬다', () => {
    const throttle = { ...emptyInput(), throttle: 1 };
    const alone = car(START, 0, 50);
    alone.nitro = 0;
    run(alone, [], 0.5, true, none, throttle);
    const me = car(START, 0, 50);
    me.nitro = 0;
    run(me, [car(START + 24, 0, 60), car(START + 10, 0, 60)], 0.5, true, none, throttle);
    expect(pack.lead).toBe(1);
    expect(pack.slip).toBeGreaterThan(0.2);
    expect(me.nitro).toBeGreaterThan(0.005);
    expect(alone.nitro).toBe(0);
    expect(me.speed).toBeGreaterThan(alone.speed);
  });

  it('AI도 앞차(나 포함) 뒤에서 공기저항이 준다', () => {
    const field = [car(START, 0, 50), car(START - 60, 0, 50)].map((vehicle) => ({ vehicle, ai: { update: none }, input: emptyInput() }));
    const steps = field.map(({ vehicle }) => vi.spyOn(vehicle, 'step'));
    stepAi(field, [car(START + 10, 0, 50), ...field.map((f) => f.vehicle)], track, 1, createContact());
    const [near, far] = steps.map((s) => s.mock.calls[0]![2].dragScale);
    expect(near).toBeGreaterThan(0.7);
    expect(near).toBeLessThan(0.85);
    expect(far).toBe(1);
  });

  it('내가 낀 충돌만 알린다(AI끼리도 밀어내지만 내 화면은 흔들리지 않는다)', () => {
    const heard: number[] = [];
    const a = car(START + 100, 0, 30);
    const b = car(START + 104, 0, 10);
    run(car(START, 0, 30), [a, b], 0.3, true, (imp) => heard.push(imp));
    expect(heard).toEqual([]);
    expect(a.speed).toBeLessThan(25);
    expect(b.speed).toBeGreaterThan(15);
    run(car(START, 0, 30), [car(START + 4, 0, 10)], 0.3, true, (imp, c) => {
      heard.push(imp);
      expect(c).toBe(pack.pair);
    });
    expect(heard.length).toBeGreaterThan(0);
    expect(Math.min(...heard)).toBeGreaterThan(0);
  });

  it('아슬아슬하게 스쳐 앞지르면 적어 두고, 부딪히며 앞지르면 적지 않는다', () => {
    const w = params.halfWidth * 2;
    run(car(START, 0, 50), [car(START + 12, w + 0.7, 38)], 2);
    expect(pack.nearMisses.map((e) => e.index)).toEqual([0]);
    run(car(START, 0, 50), [car(START + 12, w - 0.3, 38)], 2);
    expect(pack.nearMisses).toEqual([]);
  });

  it('스침 판정에는 그 틱에 나와 부딪힌 차만 부딪힌 것으로 알린다', () => {
    const update = vi.spyOn(NearMissDetector.prototype, 'update');
    const touching = new Set<string>();
    update.mockImplementation((_dt, _me, _others, _out, hits) => void touching.add(Array.from(hits!).join()));
    run(car(START, 0, 50), [car(START + 60, 0, 50), car(START + 7, 0, 38)], 1);
    update.mockRestore();
    expect([...touching].sort()).toEqual(['0,0', '0,1']);
  });

  it('벽에 부딪힌 충격을 돌려주고 접점을 남긴다', () => {
    const me = car(START, 0, 40);
    me.yaw += 0.6;
    me.setSpeed(40);
    pack.reset(me, []);
    let hit = 0;
    for (let i = 0; i < 240 && hit === 0; i++) hit = pack.tick(true, emptyInput(), env, new Coasting([]), none);
    expect(hit).toBeGreaterThan(0);
    expect(pack.wall.impulse).toBe(hit);
  });

  it('출발 전에는 아무도 달리지 않는다', () => {
    const me = car(START, 0, 0);
    const at = { x: me.x, z: me.z };
    const ai = run(me, [car(START + 10, 0, 0)], 0.5, false, none, { ...emptyInput(), throttle: 1 });
    expect(ai.steps).toBe(0);
    expect({ x: me.x, z: me.z }).toEqual(at);
  });

  it('새 판은 앞 판의 슬립스트림 · 스침을 잊는다', () => {
    // 같은 차를 다시 세기까지 쉬는 시간도 잊는다: 앞 판에서 스친 차를 새 판에서 스쳐도 센다
    for (let k = 0; k < 2; k++) {
      run(car(START, 0, 50), [car(START + 12, params.halfWidth * 2 + 0.7, 38)], 2);
      expect(pack.nearMisses.length).toBe(1);
    }
    run(car(START, 0, 50), [car(START + 10, 0, 50)], 0.1);
    expect(pack.lead).toBe(0);
    pack.reset(car(START, 0, 0), []);
    expect([pack.slip, pack.lead, pack.nearMisses.length, pack.cars.length, pack.rivals.length]).toEqual([0, -1, 0, 1, 0]);
  });
});
