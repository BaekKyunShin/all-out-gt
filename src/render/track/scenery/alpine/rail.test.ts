import { describe, expect, it } from 'vitest';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { buildTrack, type TrackQuery } from '../../../../sim/track/track';
import { buildGuardrail, RAIL } from './rail';

const track = buildTrack(ALPINE_CIRCUIT.layout);
const { rail, posts } = buildGuardrail(track);

describe('buildGuardrail(W형 가드레일)', () => {
  it('철판은 벽 자리에서 도로 쪽으로 튀어나오지 않고(차가 닿기 전에 파고들지 않게), 바깥으로 20cm 안에 선다', () => {
    const p = rail.getAttribute('position');
    const at = {} as TrackQuery;
    for (let k = 0; k < p.count; k += 97) {
      const q = track.query(p.getX(k), p.getY(k), p.getZ(k), at);
      const i = Math.round(q.s / track.spacing) % track.count;
      const wall = q.lateral > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
      expect(Math.abs(q.lateral) - wall).toBeGreaterThan(-0.12);
      expect(Math.abs(q.lateral) - wall).toBeLessThan(0.35);
    }
  });

  it('높이 0.75m 안팎, 기둥은 4m마다 양쪽에', () => {
    expect(RAIL.top).toBeCloseTo(0.75, 1);
    expect(posts.length / 2).toBeCloseTo(track.length / RAIL.postGap, -1);
  });

  it('노멀이 단위 길이다', () => {
    const n = rail.getAttribute('normal');
    for (let k = 0; k < n.count; k += 211) expect(Math.hypot(n.getX(k), n.getY(k), n.getZ(k))).toBeCloseTo(1, 3);
  });
});
