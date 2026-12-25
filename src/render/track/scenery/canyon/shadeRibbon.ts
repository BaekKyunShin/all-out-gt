import { BufferAttribute, BufferGeometry } from 'three';
import type { Track } from '../../../../sim/track/track';

/** 난간 밖으로 더 내미는 폭(m): 난간에 붙은 차의 그늘까지. */
const OVER = 2;

/** 노면과 갓길을 덮는 띠(가로 두 점). 차에 산그늘을 드리우는 막(hillShade)이 된다 — 절벽이 들지 않아 볕 드는 벽을 가리지 않는다. */
export function shadeRibbon(track: Track): BufferGeometry {
  const rings = track.count + 1;
  const position = new Float32Array(rings * 6);
  const index = new Uint32Array(track.count * 6);
  for (let r = 0; r < rings; r++) {
    const i = r % track.count;
    [track.wallLeft[i]! + OVER, -(track.wallRight[i]! + OVER)].forEach((d, k) => {
      position.set([track.px[i]! + track.lx[i]! * d, track.py[i]! + track.ly[i]! * d, track.pz[i]! + track.lz[i]! * d], (r * 2 + k) * 3);
    });
    if (r < track.count) index.set([r * 2, r * 2 + 2, r * 2 + 1, r * 2 + 1, r * 2 + 2, r * 2 + 3], r * 6);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}
