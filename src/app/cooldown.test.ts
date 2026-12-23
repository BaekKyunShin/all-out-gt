import { describe, expect, it } from 'vitest';
import { CARS } from '../data/cars';
import { COAST_CIRCUIT } from '../data/tracks/coast';
import { createContact, resolveWalls } from '../sim/collision/collision';
import { SIM_STEP } from '../sim/step';
import { buildTrack } from '../sim/track/track';
import { calibrate } from '../sim/vehicle/calibrate';
import { FULL_ASSISTS, emptyInput } from '../sim/vehicle/types';
import { Vehicle } from '../sim/vehicle/vehicle';
import { coolDown } from './cooldown';

const track = buildTrack(COAST_CIRCUIT.layout);

describe('coolDown — 결승 뒤 자동 운전', () => {
  it('누르던 키와 상관없이 왼쪽으로 비켜 서며 벽에 닿지 않고 멈춘 채로 있는다', () => {
    const v = new Vehicle(calibrate(CARS[0]!));
    v.placeAt(track, COAST_CIRCUIT.startS, -3);
    v.setSpeed(60);
    const input = { ...emptyInput(), throttle: 1, nitro: true, steer: 1 };
    const contact = createContact();
    let wall = 0;
    for (let i = 0; i < 12 * 120; i++) {
      coolDown(v, track, input);
      v.step(SIM_STEP, input, { track, gripScale: 1, assists: FULL_ASSISTS });
      wall += resolveWalls(v, track, contact);
    }
    expect(input).toMatchObject({ steerMode: 'direct', throttle: 0, nitro: false, handbrake: true });
    expect(Math.abs(v.speed)).toBeLessThan(0.3);
    expect(v.q.lateral).toBeGreaterThan(2);
    expect(wall).toBe(0);
  });
});
