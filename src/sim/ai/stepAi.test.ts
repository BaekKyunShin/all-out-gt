import { expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
import { PROVING_GROUND } from '../../data/tracks/proving';
import { createContact } from '../collision/collision';
import { buildTrack } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { emptyInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { stepAi } from './stepAi';

const track = buildTrack(PROVING_GROUND.layout);
const params = calibrate(CARS[0]!);
const START = 200;

function car(s: number, lateral: number, speed: number): Vehicle {
  const v = new Vehicle(params);
  v.placeAt(track, s, lateral);
  v.setSpeed(speed);
  return v;
}

it('AI도 앞차(나 포함) 뒤에서 공기저항이 준다', () => {
  const field = [car(START, 0, 50), car(START - 60, 0, 50)].map((vehicle) => ({ vehicle, ai: { update: () => {} }, input: emptyInput() }));
  const steps = field.map(({ vehicle }) => vi.spyOn(vehicle, 'step'));
  stepAi(field, [car(START + 10, 0, 50), ...field.map((f) => f.vehicle)], track, 1, createContact());
  const [near, far] = steps.map((s) => s.mock.calls[0]![2].dragScale);
  expect(near).toBeGreaterThan(0.7);
  expect(near).toBeLessThan(0.85);
  expect(far).toBe(1);
});
