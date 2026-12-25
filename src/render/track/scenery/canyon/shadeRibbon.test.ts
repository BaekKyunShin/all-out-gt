import { describe, expect, it } from 'vitest';
import { CANYON_CIRCUIT } from '../../../../data/tracks/canyon';
import { buildTrack } from '../../../../sim/track/track';
import { shadeRibbon } from './shadeRibbon';

describe('shadeRibbon(차 그늘의 막이 될 길 둘레의 띠)', () => {
  const track = buildTrack(CANYON_CIRCUIT.layout);
  const g = shadeRibbon(track);
  const p = g.getAttribute('position');
  const index = g.getIndex()!;

  it('노면과 갓길을 난간까지 덮고, 그 밖의 절벽에는 닿지 않는다', () => {
    const per = p.count / (track.count + 1);
    for (let r = 0; r < track.count; r += 37) {
      const d = Array.from({ length: per }, (_, k) => (p.getX(r * per + k) - track.px[r]!) * track.lx[r]! + (p.getY(r * per + k) - track.py[r]!) * track.ly[r]! + (p.getZ(r * per + k) - track.pz[r]!) * track.lz[r]!);
      expect(Math.max(...d)).toBeGreaterThanOrEqual(track.wallLeft[r]!);
      expect(Math.max(...d)).toBeLessThan(track.wallLeft[r]! + 3);
      expect(-Math.min(...d)).toBeGreaterThanOrEqual(track.wallRight[r]!);
      expect(-Math.min(...d)).toBeLessThan(track.wallRight[r]! + 3);
    }
  });

  it('가볍고, 서 있는 면이 없다', () => {
    expect(index.count / 3).toBeLessThan(12_000);
    for (let t = 0; t < index.count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((e) => index.getX(t + e)) as [number, number, number];
      const u = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)] as const;
      const v = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)] as const;
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
      const l = Math.hypot(...n);
      if (l > 1e-3) expect(Math.abs(n[1]) / l).toBeGreaterThan(0.8);
    }
  });
});
