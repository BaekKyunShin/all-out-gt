import { describe, expect, it } from 'vitest';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { CURB_WIDTH } from '../../../../sim/track/surfaces';
import { buildTrack } from '../../../../sim/track/track';
import { grassCells, GRASS, pavedGeometry } from './grass';
import { alpineSite } from './site';

describe('풀밭', () => {
  it('칸 번호는 겹치지 않고, 앞에서부터 반만 써도 고르게 흩어진다(중간 품질)', () => {
    const cells = grassCells();
    const n = GRASS.cells;
    expect(cells).toHaveLength(n * n * 2);
    const seen = new Set<number>();
    for (let k = 0; k < n * n; k++) seen.add(cells[k * 2]! * n + cells[k * 2 + 1]!);
    expect(seen.size).toBe(n * n);
    // 앞 반을 네 쪽으로 나눠 세면 저마다 4분의 1 언저리.
    const quarter = [0, 0, 0, 0];
    for (let k = 0; k < (n * n) / 2; k++) quarter[(cells[k * 2]! >= n / 2 ? 2 : 0) + (cells[k * 2 + 1]! >= n / 2 ? 1 : 0)]!++;
    for (const q of quarter) expect(q / ((n * n) / 8)).toBeCloseTo(1, 1);
  });

  it('풀 금지 띠: 도로와 연석을 모두 덮고 갓길 풀밭은 남긴다', () => {
    const track = buildTrack(ALPINE_CIRCUIT.layout);
    const p = pavedGeometry(track).getAttribute('position');
    expect(p.count).toBe((track.count + 1) * 2);
    for (let k = 0; k < track.count; k += 37) {
      for (const [c, side] of [[0, 1], [1, -1]] as const) {
        const d = ((p.getX(k * 2 + c) - track.px[k]!) * track.lx[k]! + (p.getZ(k * 2 + c) - track.pz[k]!) * track.lz[k]!) * side;
        const curb = (side > 0 ? track.curbLeft : track.curbRight)[k] ? CURB_WIDTH : 0;
        expect(d).toBeGreaterThanOrEqual(track.halfWidth[k]! + curb + GRASS.width / 2 - 0.05);
        expect(d).toBeLessThan(track.halfWidth[k]! + curb + 1.2);
      }
    }
  });

  it('관중석·피트 자리(벽 바깥 바닥)에도 풀이 서지 않는다', () => {
    const track = buildTrack(ALPINE_CIRCUIT.layout);
    const { floors } = alpineSite(track, ALPINE_CIRCUIT.startS);
    const p = pavedGeometry(track, floors).getAttribute('position');
    const first = (track.count + 1) * 2;
    for (const [v, out] of [[first, 0.3], [first + 1, floors[0]!.depth]] as const) {
      const k = floors[0]!.index0;
      const d = (p.getX(v) - track.px[k]!) * track.lx[k]! + (p.getZ(v) - track.pz[k]!) * track.lz[k]!;
      expect(-d - track.wallRight[k]!).toBeCloseTo(out, 3);
    }
  });
});
