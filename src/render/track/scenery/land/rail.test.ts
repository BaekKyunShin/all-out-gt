import { describe, expect, it } from 'vitest';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { buildTrack, type TrackQuery } from '../../../../sim/track/track';
import { buildGuardrail, buildReflectors, RAIL } from './rail';

const track = buildTrack(ALPINE_CIRCUIT.layout);
const pieces = buildGuardrail(track);

describe('buildGuardrail(W형 가드레일)', () => {
  it('철판은 벽 자리에서 도로 쪽으로 튀어나오지 않고(차가 닿기 전에 파고들지 않게), 바깥으로 20cm 안에 선다', () => {
    const at = {} as TrackQuery;
    for (const { rail, beam } of pieces) for (let k = 0, p = rail.getAttribute('position'); k < beam; k += 97) {
      const q = track.query(p.getX(k), p.getY(k), p.getZ(k), at);
      const i = Math.round(q.s / track.spacing) % track.count;
      const wall = q.lateral > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
      expect(Math.abs(q.lateral) - wall).toBeGreaterThan(-0.12);
      expect(Math.abs(q.lateral) - wall).toBeLessThan(0.35);
    }
  });

  it('높이 0.75m 안팎, 기둥은 4m마다 양쪽에', () => {
    expect(RAIL.top).toBeCloseTo(0.75, 1);
    const posts = pieces.reduce((sum, p) => sum + p.posts, 0);
    expect(posts / 2).toBeCloseTo(track.length / RAIL.postGap, -1);
  });

  it('노멀이 단위 길이다', () => {
    for (const { rail } of pieces) for (let k = 0, n = rail.getAttribute('normal'); k < n.count; k += 211) expect(Math.hypot(n.getX(k), n.getY(k), n.getZ(k))).toBeCloseTo(1, 3);
  });

  it('화면 밖 구간을 건너뛰게 코스를 따라 토막 내고, 토막 사이에 틈이 없다', () => {
    expect(pieces.length).toBeGreaterThanOrEqual(20);
    for (const [k, { rail, beam }] of pieces.entries()) {
      expect(rail.boundingSphere!.radius).toBeLessThan(140);
      // 왼쪽 레일의 끝 줄 = 다음 토막의 첫 줄.
      const p = rail.getAttribute('position');
      const q = pieces[(k + 1) % pieces.length]!.rail.getAttribute('position');
      const last = beam / 2 - 14;
      expect(Math.hypot(p.getX(last) - q.getX(0), p.getY(last) - q.getY(0), p.getZ(last) - q.getZ(0))).toBeLessThan(0.01);
    }
  });
});

describe('buildReflectors(가드레일 위 반사 표지)', () => {
  const { geometry, count } = buildReflectors(track);
  const p = geometry.getAttribute('position');
  const n = geometry.getAttribute('normal');

  it('기둥 두 개마다 하나씩, 레일 바로 위에 선다', () => {
    expect(count / 2).toBeCloseTo(track.length / (RAIL.postGap * 2), -1);
    const at = {} as TrackQuery;
    for (let k = 0; k < count; k += 13) {
      const q = track.query(p.getX(k * 4), p.getY(k * 4), p.getZ(k * 4), at);
      const i = Math.round(q.s / track.spacing) % track.count;
      expect(Math.abs(q.lateral)).toBeGreaterThan(q.lateral > 0 ? track.wallLeft[i]! : track.wallRight[i]!);
      expect(p.getY(k * 4) - track.py[i]!).toBeGreaterThan(RAIL.top - 0.1);
      expect(p.getY(k * 4) - track.py[i]!).toBeLessThan(RAIL.top + 0.3);
    }
  });

  it('달려오는 차를 마주 본다', () => {
    const at = {} as TrackQuery;
    for (let k = 0; k < count; k += 13) {
      const q = track.query(p.getX(k * 4), p.getY(k * 4), p.getZ(k * 4), at);
      const i = Math.round(q.s / track.spacing) % track.count;
      expect(n.getX(k * 4) * track.tx[i]! + n.getZ(k * 4) * track.tz[i]!).toBeLessThan(-0.95);
    }
  });
});
