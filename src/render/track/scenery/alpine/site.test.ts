import { describe, expect, it } from 'vitest';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { buildTrack } from '../../../../sim/track/track';
import { buildVenue } from '../venue';
import { sideStrip, standDepth } from '../venueLayout';
import { ALPINE_SITE, alpineSite, padDepth } from './site';

const track = buildTrack(ALPINE_CIRCUIT.layout);
const startS = ALPINE_CIRCUIT.startS;
const site = alpineSite(track, startS);
const indexOf = (s: number): number => Math.round(s / track.spacing) % track.count;

describe('알프스 출발 직선 부지', () => {
  it('관중석은 산비탈 쪽(왼쪽)에, 피트는 골짜기 쪽(오른쪽) 벽에서 3m 뒤에 선다', () => {
    expect(site.grandstands.map((g) => g.side)).toEqual([1]);
    const i = indexOf(startS - 55);
    const right = -((site.pit.x - track.px[i]!) * track.lx[i]! + (site.pit.z - track.pz[i]!) * track.lz[i]!);
    expect(right - site.pit.w / 2 - track.wallRight[i]!).toBeCloseTo(3, 0);
  });

  it('피트는 출발선 앞에서 끝나고, 20m 더 가면 땅도 원래 비탈이다(정면과 골짜기의 산이 트인다)', () => {
    expect(ALPINE_SITE.pit.to).toBeLessThan(0);
    for (let s = 20; s < 200; s += 10) expect(padDepth(s, -1)).toBe(0);
  });

  it('고른 땅이 구조물을 모두 받치고, 양 끝은 서서히 좁아진다', () => {
    const g = site.grandstands[0]!;
    const length = sideStrip(track, g.index0, g.index1, g.side).length;
    for (let d = 0; d <= length; d += 5) expect(padDepth(g.index0 * track.spacing + d - startS, 1)).toBeGreaterThan(standDepth() + 1);
    for (let d = -45; d <= 45; d += 5) expect(padDepth(-55 + d, -1)).toBeGreaterThan(3 + site.pit.w + 1);
    for (let s = -400; s < 400; s++) for (const side of [1, -1] as const) expect(Math.abs(padDepth(s + 1, side) - padDepth(s, side))).toBeLessThan(2);
    expect(padDepth(-300, 1)).toBe(0);
  });

  it('고른 땅이 코스의 다른 구간에 닿지 않는다', () => {
    for (let s = -200; s <= 100; s += 10) {
      for (const side of [1, -1] as const) {
        const depth = padDepth(s, side);
        if (depth === 0) continue;
        const i = indexOf(startS + s);
        const out = ((side > 0 ? track.wallLeft : track.wallRight)[i]! + depth) * side;
        const [x, z] = [track.px[i]! + track.lx[i]! * out, track.pz[i]! + track.lz[i]! * out];
        for (let k = 0; k < track.count; k += 5) {
          const along = Math.abs(((k - i + track.count * 1.5) % track.count) - track.count / 2) * track.spacing;
          if (along > 150) expect(Math.hypot(track.px[k]! - x, track.pz[k]! - z)).toBeGreaterThan(40);
        }
      }
    }
  });

  it('구조물이 길 위 6m 아래로 들어오지 않는다', () => {
    const venue = buildVenue(track, { startS, title: 'ALPS', aprons: site.aprons }, site, 7);
    for (const m of venue.meshes) {
      if (m.name === 'venue:crowd' || m.name === 'venue:flags') continue;
      const p = m.geometry.getAttribute('position');
      let bad = 0;
      for (let v = 0; v < p.count; v++) {
        for (let s = -160; s <= 60; s += 2) {
          const i = indexOf(startS + s);
          const [dx, dz] = [p.getX(v) - track.px[i]!, p.getZ(v) - track.pz[i]!];
          if (Math.abs(dx * track.tx[i]! + dz * track.tz[i]!) > 1) continue;
          const lat = dx * track.lx[i]! + dz * track.lz[i]!;
          if (lat < track.wallLeft[i]! + 0.3 && lat > -track.wallRight[i]! - 0.3 && p.getY(v) < track.py[i]! + 6) bad++;
        }
      }
      expect(bad, m.name).toBe(0);
    }
    venue.dispose();
  });
});
