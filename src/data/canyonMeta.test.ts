import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { landParts } from '../render/track/scenery/canyon/landFile';
import { CANYON_META, LAND_CELL } from '../render/track/scenery/canyon/meta';
import { CANYON_SITE } from '../render/track/scenery/canyon/site';
import { courseMark } from '../render/track/scenery/land/bake/pack';
import { unpackHeights } from '../render/track/scenery/land/heightCodec';
import { CANYON_CIRCUIT } from './tracks/canyon';

const REBAKE = '코스 모양이나 출발 직선 부지(site.ts)를 바꿨으면 땅과 절벽을 다시 굽는다: node scripts/assets/canyon.mjs grade mesh land ring soil soilFar unwrap paint plants plantsFar rocks write';
const DIR = 'public/assets/canyon';
const files = readdirSync(DIR);
const size = (list: readonly string[]): number => list.reduce((a, f) => a + statSync(`${DIR}/${f}`).size, 0);

describe('구운 붉은 협곡(scripts/assets/canyon.mjs)', () => {
  it('지금 코스 모양과 부지로 구운 것이다(해 자리는 게임이 그때그때 셈하므로 바꿔도 된다)', () => {
    expect(CANYON_META.mark, REBAKE).toBe(courseMark(CANYON_CIRCUIT.layout, undefined, CANYON_SITE));
  });

  it('게임이 받는 파일이 모두 있고, 받지 않는 파일은 없다', () => {
    const { layers, stack } = CANYON_META.wall;
    const wanted = ['near_full.bin', 'near_lite.bin', 'far.bin', 'floor.bin', 'probe.bin', 'height.bin', 'height_far.bin', 'plants.bin', 'plants_far.bin', 'rocks.bin', 'brush_color.webp', 'brush_normal.webp', 'skyline.webp', 'ground_color.webp', 'far_color.webp', 'detail_ratio.webp', 'detail_normal.webp'];
    for (let k = 0; k < Math.ceil(layers / stack); k++) wanted.push(`wall_${k}.webp`);
    for (const f of wanted) expect(existsSync(`${DIR}/${f}`), f).toBe(true);
    expect([...files].sort()).toEqual(wanted.sort());
  });

  it('한 품질로 달릴 때 받는 협곡 자료는 12MB를 넘지 않는다(시간대와 날씨는 더 받지 않는다)', () => {
    expect(size(files.filter((f) => !f.includes('_lite')))).toBeLessThan(12e6);
    expect(size(files.filter((f) => !f.includes('_full')))).toBeLessThan(12e6);
  });

  it('낮음 품질의 절벽과 땅은 더 성기고, 차에 비치는 풍경은 그보다 더 성기다', () => {
    const { full, lite, probe } = CANYON_META.land;
    expect(lite.triangles).toBeLessThan(full.triangles * 0.55);
    expect(probe.triangles).toBeLessThan(lite.triangles / 2);
    expect(probe.cliff).toBe(0);
  });

  it('빠진 면 뒤를 받치는 성긴 겹은 진짜 땅과 벽 앞으로 나오지 않는다(나오면 벽에 얼룩이 지고 난간이 묻힌다)', () => {
    const { soil } = landParts(readFileSync(`${DIR}/probe.bin`), CANYON_META.land.probe, LAND_CELL.probe, CANYON_META.wall.side);
    const h = unpackHeights(readFileSync(`${DIR}/height.bin`), CANYON_META.height);
    const { origin, scale } = CANYON_META.land.probe;
    /** 둘레 3 × 3칸(1m)에서 가장 높은 땅. 높이 자료의 네모 밖은 묻지 않는다. */
    const top = (x: number, z: number): number => {
      const [i, j] = [Math.round((x - h.x0) / h.step), Math.round((z - h.z0) / h.step)];
      if (i < 0 || j < 0 || i >= h.w || j >= h.h) return Infinity;
      let v = -Infinity;
      for (let b = Math.max(0, j - 1); b <= Math.min(h.h - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(h.w - 1, i + 1); a++) v = Math.max(v, h.data[b * h.w + a]!);
      return v;
    };
    const at = (v: number, c: number): number => origin[c]! + soil.position[v * 4 + c]! * scale[c]!;
    let out = 0;
    for (let t = 0; t < soil.index.length; t += 3) {
      const [x, y, z] = [0, 1, 2].map((c) => (at(soil.index[t]!, c) + at(soil.index[t + 1]!, c) + at(soil.index[t + 2]!, c)) / 3) as [number, number, number];
      if (y > top(x, z) + 0.1) out++;
    }
    expect(soil.index.length / 3).toBeGreaterThan(20_000);
    expect(out).toBe(0);
  });
});
