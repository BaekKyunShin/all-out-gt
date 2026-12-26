import { expect, it } from 'vitest';
import { toWorld } from './origin';

it('LV95 → 월드: 원점이 0,0이고 동 = +x, 북 = −z', () => {
  expect(toWorld(2647211.97, 1165171.06)).toEqual([0, 0]);
  const [x, z] = toWorld(2652211.97, 1164171.06);
  expect(x).toBeCloseTo(5000, 6);
  expect(z).toBeCloseTo(1000, 6);
});
