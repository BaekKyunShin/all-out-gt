import { describe, expect, it } from 'vitest';
import { soloStart, startSoloRun } from '../race/soloStart';
import { emptyInput } from '../vehicle/types';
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
});
