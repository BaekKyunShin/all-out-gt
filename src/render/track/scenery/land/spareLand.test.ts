import { describe, expect, it } from 'vitest';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { buildTrack } from '../../../../sim/track/track';
import { spareLand } from './spareLand';

describe('대신 까는 땅(상세한 땅을 받지 못했을 때)', () => {
  const track = buildTrack(ALPINE_CIRCUIT.layout);
  const land = spareLand(track);

  it('도로와 벽 안쪽 어디에서도 노면 위로 솟지 않고, 벽 바로 바깥이 거의 어디서나 노면에서 3m 안이다', () => {
    let over = -Infinity;
    const deep: number[] = [];
    for (let i = 0; i < track.count; i += 2) {
      for (const [side, wall] of [[1, track.wallLeft[i]!], [-1, track.wallRight[i]!]] as const) {
        for (const d of [0, 0.5, 1, 1.2]) {
          const x = track.px[i]! + track.lx[i]! * side * wall * d;
          const z = track.pz[i]! + track.lz[i]! * side * wall * d;
          const h = land.height(x, z);
          if (d <= 1) over = Math.max(over, h - track.py[i]!);
          else deep.push(track.py[i]! - h);
        }
      }
    }
    expect(over).toBeLessThan(-0.1);
    deep.sort((a, b) => a - b);
    expect(deep[Math.floor(deep.length * 0.9)]).toBeLessThan(3);
    expect(deep.at(-1)).toBeLessThan(9);
  });

  it('지평선까지 이어진다(코스 밖 4km)', () => {
    const p = land.geometry.getAttribute('position');
    let far = 0;
    for (let k = 0; k < p.count; k++) far = Math.max(far, Math.hypot(p.getX(k) - track.px[0]!, p.getZ(k) - track.pz[0]!));
    expect(far).toBeGreaterThan(4000);
    expect(land.geometry.getIndex()!.count / 3).toBeLessThan(40_000);
  });
});
