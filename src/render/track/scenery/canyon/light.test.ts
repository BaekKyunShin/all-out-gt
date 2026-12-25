import { describe, expect, it } from 'vitest';
import { resolveConditions } from '../../../../data/conditions';
import { CANYON_CIRCUIT } from '../../../../data/tracks/canyon';
import type { Heights } from '../land/heightCodec';
import { CanyonLight } from './light';

/** 평지에 남북으로 뻗은 높이 60m의 벽(x = 0). */
const plain = (n: number, step: number): Heights => {
  const x0 = (-n * step) / 2;
  const data = Float32Array.from({ length: n * n }, (_, k) => (Math.abs(x0 + (k % n) * step) < step * 1.5 ? 60 : 0));
  return { w: n, h: n, step, x0, z0: x0, data } as Heights;
};

describe('CanyonLight(그 자리에 해가 닿는가)', () => {
  const light = new CanyonLight();
  light.setHeights(plain(200, 4), plain(200, 16));

  it('노을의 낮은 해는 벽 너머에 긴 그늘을 드리우고, 해 쪽은 볕이다', () => {
    const c = resolveConditions('sunset', 'clear', CANYON_CIRCUIT.look);
    light.apply(c);
    const toSun = Math.sign(Math.sin((c.sunAzimuthDeg * Math.PI) / 180));
    expect(light.sunAt(toSun * 60, 0)).toBeGreaterThan(0.95);
    expect(light.sunAt(-toSun * 60, 0)).toBeLessThan(0.05);
  });

  it('흐린 날과 코스 밖은 볕으로 친다(그늘이 없다)', () => {
    light.apply(resolveConditions('day', 'fog', CANYON_CIRCUIT.look));
    expect(light.sunAt(-60, 0)).toBe(1);
    light.apply(resolveConditions('sunset', 'clear', CANYON_CIRCUIT.look));
    expect(light.sunAt(5000, 0)).toBe(1);
  });
});
