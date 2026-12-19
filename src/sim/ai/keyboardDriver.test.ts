import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { soloStart, startSoloRun } from '../race/soloStart';
import { calibrate } from '../vehicle/calibrate';
import { flatTrack } from '../vehicle/testTracks';
import { SIM_STEP } from '../step';
import { NO_ASSISTS, emptyInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { keyboardDriver } from './keyboardDriver';

describe('keyboardDriver(키보드처럼 누르는 시험 운전자)', () => {
  it('조향은 −1·0·1, 가속·제동은 0·1만 누르고 둘을 함께 누르지 않는다(조향 방식은 키보드)', () => {
    const start = soloStart({ trackId: 'coast', carId: 'porsche-911-gt3-rs', surface: 'dry', assists: 0 });
    const run = startSoloRun(start);
    const drive = keyboardDriver(start.env.track, run.vehicle);
    const input = emptyInput();
    const seen = { steer: new Set<number>(), throttle: new Set<number>(), brake: new Set<number>(), mode: new Set<string>() };
    for (let t = 0; t < 20 * 120; t++) {
      drive(t, input);
      seen.steer.add(input.steer);
      seen.throttle.add(input.throttle);
      seen.brake.add(input.brake);
      seen.mode.add(input.steerMode);
      expect(input.throttle * input.brake, `${t}틱: 가속과 제동을 함께`).toBe(0);
      run.tick(input);
    }
    expect([...seen.mode]).toEqual(['keyboard']);
    for (const v of seen.steer) expect([-1, 0, 1]).toContain(v);
    for (const v of [...seen.throttle, ...seen.brake]) expect([0, 1]).toContain(v);
    // 실제로 달린다(굽이에서 양쪽으로 꺾고, 가속한다)
    expect(seen.steer.size).toBeGreaterThan(1);
    expect(seen.throttle.has(1)).toBe(true);
    expect(run.vehicle.speed).toBeGreaterThan(20);
  });

  it('카운터스티어 버릇: 차체가 미끄러지면 앞바퀴를 미끄러지는 쪽으로 꺾는 키를 누른다(기본 운전자는 그대로 곧게)', () => {
    const track = flatTrack();
    // 거의 곧은 길 한가운데서 차체 미끄럼각만 주고(+ = 왼쪽으로 미끄러짐) 그 키로 물리를 한 스텝 돌려 실제 앞바퀴 각을 본다
    // (보조를 모두 꺼 자세 제어의 앞바퀴 각 제한·드리프트 자동 카운터스티어가 끼지 않게).
    const steerFor = (slip: number, countersteer?: number): { key: number; wheel: number } => {
      const v = new Vehicle(calibrate(CARS.find((c) => c.id === 'porsche-911-gt3-rs')!));
      v.placeAt(track, 0);
      v.setSpeed(30);
      const drive = keyboardDriver(track, v, undefined, countersteer === undefined ? {} : { countersteer });
      const input = emptyInput();
      v.bodySlipAngle = slip;
      drive(0, input);
      v.step(SIM_STEP, input, { track, gripScale: 1, assists: NO_ASSISTS });
      return { key: input.steer, wheel: v.steerAngle };
    };
    expect(steerFor(0.3).key).toBe(0);
    for (const slip of [0.3, -0.3]) {
      const { key, wheel } = steerFor(slip, 0.3);
      expect(key, `미끄럼각 ${slip}: 키를 누른다`).not.toBe(0);
      expect(Math.sign(wheel), `미끄럼각 ${slip}: 앞바퀴가 미끄러지는 쪽으로`).toBe(Math.sign(slip));
    }
  });
});
