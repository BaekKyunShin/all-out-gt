import { BufferAttribute, BufferGeometry } from 'three';
import type { Track } from '../../../../sim/track/track';

/** 난간 밖으로 더 내미는 폭(m): 낮은 해에 난간 가까이 선 차의 지붕을 스친 햇빛은 난간 밖 이만큼에 떨어진다. */
const OVER = 10;

/**
 * 막을 해 쪽으로 미는 거리(m). 낮과 달밤에는 구조물의 높이까지 넘는다. 노을(7°)에는 더 멀리 민다 —
 * 협곡은 해를 등지고 내려가므로 막이 길에서 천천히 떠올라, 14m로는 지붕과 뒷날개가 막 위로 나와 그늘 속에서 햇빛에 물들었다.
 */
export const ribbonLift = (sunElevationDeg: number): number => (sunElevationDeg < 20 ? 28 : 14);

/** 노면과 갓길을 덮는 띠(가로 두 점). 차에 산그늘을 드리우는 막(hillShade)이 된다. */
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
