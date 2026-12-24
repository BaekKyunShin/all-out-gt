import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { bodyFrame, wheelPlacements } from './bodyGeometry';
import { CONTACT_SHADE, SHADE_MARGIN, contactShade } from './contactShade';
import { bodySpecFor } from './specs';

/** 차마다 네 바퀴가 땅에 닿는 자리(그늘 판의 가운데 0, 가장자리 1). */
function tirePlaces(): { id: string; u: number; v: number }[] {
  return CARS.flatMap((car) => {
    const spec = bodySpecFor(car);
    const f = bodyFrame(car, spec);
    return wheelPlacements(car, spec).map((w) => ({
      id: car.id,
      u: w.x / ((car.dims.width + SHADE_MARGIN.width) / 2),
      v: (w.z - (f.zFront + f.zRear) / 2) / ((car.dims.length + SHADE_MARGIN.length) / 2),
    }));
  });
}

describe('차 밑 접지 그늘', () => {
  it('차 한가운데가 가장 짙고 가장자리에서 0이다', () => {
    expect(contactShade(0, 0)).toBe(1);
    expect(contactShade(1, 0)).toBe(0);
    expect(contactShade(0, 1)).toBe(0);
    expect(contactShade(1, 1)).toBe(0);
  });

  it('가운데에서 멀어질수록 옅어지기만 한다', () => {
    let last = 1;
    for (let u = 0; u <= 1.0001; u += 0.02) {
      const a = contactShade(u, 0);
      expect(a).toBeLessThanOrEqual(last);
      last = a;
    }
  });

  it('모든 차의 바퀴 밑까지 짙다 — 노면 빛을 절반 넘게 가린다(차가 떠 보이지 않게)', () => {
    for (const { id, u, v } of tirePlaces()) expect(CONTACT_SHADE * contactShade(u, v), id).toBeGreaterThan(0.5);
  });

  it('판의 끝에서는 거의 사라져 네모난 끝이 보이지 않는다', () => {
    expect(contactShade(0.97, 0)).toBeLessThan(0.12);
    expect(contactShade(0, -0.97)).toBeLessThan(0.12);
  });
});
