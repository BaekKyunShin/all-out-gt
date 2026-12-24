import { existsSync, readdirSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { courseMark } from '../render/track/scenery/alpine/bake/pack';
import { ALPS_META, MESH_LEVELS } from '../render/track/scenery/alpine/meta';
import { ALPINE_SITE } from '../render/track/scenery/alpine/site';
import { resolveConditions, TIMES_OF_DAY } from './conditions';
import { ALPINE_CIRCUIT } from './tracks/alpine';

const REBAKE = '코스 모양·출발 직선 부지(site.ts)·해 자리를 바꿨으면 땅·산을 다시 굽는다: node scripts/assets/alps.mjs carve lit view-air far-mesh far-paint near-mesh near-paint write houses trees boulders';

describe('구운 알프스 땅·산(scripts/assets/alps.mjs)', () => {
  it('지금 코스 모양과 부지, 해 자리로 구운 것이다', () => {
    expect(ALPS_META.mark, REBAKE).toBe(courseMark(ALPINE_CIRCUIT.layout, ALPINE_CIRCUIT.look, ALPINE_SITE));
    for (const t of TIMES_OF_DAY) {
      const c = resolveConditions(t, 'clear', ALPINE_CIRCUIT.look);
      expect(ALPS_META.suns[t], REBAKE).toEqual({ az: c.sunAzimuthDeg, el: c.sunElevationDeg });
    }
  });

  it('지금 출발 전 영상의 카메라 길로 구운 것이다(그 높이에서만 보이는 땅도 있어야 산에 구멍이 나지 않는다)', () => {
    const { from, to } = ALPINE_CIRCUIT.introAerial!;
    expect(ALPS_META.air, '영상의 카메라 길을 바꿨으면 다시 굽는다: node scripts/assets/alps.mjs view-air far-mesh far-paint write').toEqual({ from, to });
  });

  it('게임이 받는 파일이 모두 있다', () => {
    const { layers, stack } = ALPS_META.far;
    const files = [...MESH_LEVELS.flatMap((l) => [`far_${l}.bin`, `ground_${l}.bin`]), 'far_sky.webp', 'ground_color.webp', 'ground_kind.webp', 'ground_lit.webp', 'ground_detail_ratio.webp', 'ground_detail_normal.webp'];
    for (let k = 0; k < Math.ceil(layers / stack); k++) for (const kind of ['color', 'day', 'sunset', 'night', 'snow']) files.push(`far_${k}_${kind}.webp`);
    for (const f of files) expect(existsSync(`public/assets/alps/${f}`), f).toBe(true);
  });

  it('한 조건으로 달릴 때 받는 알프스 자료는 12MB를 넘지 않는다', () => {
    const dir = 'public/assets/alps';
    const lights = ['day', 'sunset', 'night', 'snow'];
    // 산의 빛은 조건마다 한 벌, 메시는 품질마다 한 벌(높음이 가장 크다)만 받는다.
    const shared = readdirSync(dir).filter((f) => !f.endsWith('_lite.bin') && !lights.some((l) => f.endsWith(`_${l}.webp`)));
    for (const light of lights) {
      const files = [...shared, ...readdirSync(dir).filter((f) => f.endsWith(`_${light}.webp`))];
      expect(files.reduce((a, f) => a + statSync(`${dir}/${f}`).size, 0), light).toBeLessThan(12e6);
    }
  });

  it('낮음 품질의 산·땅은 삼각형이 절반 밑이다', () => {
    for (const { meshes } of [ALPS_META.far, ALPS_META.ground]) expect(meshes.lite.indexCount).toBeLessThan(meshes.full.indexCount / 2);
  });
});
