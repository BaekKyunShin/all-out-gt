import { describe, expect, it } from 'vitest';
import { resolveConditions } from '../../../../data/conditions';
import { CANYON_CIRCUIT } from '../../../../data/tracks/canyon';
import { Sky } from '../../../env/sky';
import { createVeil } from '../land/veil';
import { Skyline, SKYLINE, skylineGeometry } from './skyline';

describe('먼 산의 띠', () => {
  it('가장 높은 봉우리는 실제 자리(방위 57~75°)에 3.5~4.2° 높이로 솟는다', () => {
    const top = Math.max(...SKYLINE.ridge) / 100;
    expect(top).toBeGreaterThan(3.5);
    expect(top).toBeLessThan(4.2);
    const at = SKYLINE.from + (SKYLINE.ridge.indexOf(top * 100) / (SKYLINE.ridge.length - 1)) * (SKYLINE.to - SKYLINE.from);
    expect(at).toBeGreaterThan(57);
    expect(at).toBeLessThan(75);
  });

  it('메시의 위 변이 능선의 방위와 앙각을 그대로 따른다', () => {
    const p = skylineGeometry().getAttribute('position');
    SKYLINE.ridge.forEach((r, k) => {
      const [x, y, z] = [p.getX(k * 2 + 1), p.getY(k * 2 + 1), p.getZ(k * 2 + 1)];
      expect((Math.asin(y) * 180) / Math.PI).toBeCloseTo(Math.max(SKYLINE.low, r / 100), 2);
      expect((Math.atan2(x, z) * 180) / Math.PI).toBeCloseTo(SKYLINE.from + (k / (SKYLINE.ridge.length - 1)) * (SKYLINE.to - SKYLINE.from), 2);
    });
  });

  it('볕은 지금 이 서킷의 해 자리로 구운 것이다(해를 옮기면 다시 굽는다: node scripts/assets/canyon.mjs skyline)', () => {
    (['day', 'sunset'] as const).forEach((t, k) => {
      const c = resolveConditions(t, 'clear', CANYON_CIRCUIT.look);
      const [a, e] = [(c.sunAzimuthDeg * Math.PI) / 180, (c.sunElevationDeg * Math.PI) / 180];
      [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)].forEach((v, i) => expect(SKYLINE.suns[k]![i]).toBeCloseTo(v, 2));
    });
  });

  it('하늘 돔보다 나중에 그린다: 먼저 그리면 깊이가 거의 같아 몇 칸이 하늘에 지고 흰 틈이 난다', () => {
    expect(new Skyline(createVeil().uniforms).mesh.renderOrder).toBeGreaterThan(new Sky().mesh.renderOrder);
  });
});
