// 집 자리: swissBUILDINGS3D 2.0의 건물 가운데 코스에서 보이는 집 → public/assets/alps/houses.bin + src/data/alpsHouses.json. 자리·방향·크기·높이가 실제 그대로다.
// 원본(DXF, 건물마다 다면체)은 .assets-cache/alps/buildings/에만 둔다. 집 모델은 chalets.mjs.
// 실행: node scripts/assets/alps/houses.mjs   (heights·carve·lit 단계의 중간 결과가 있어야 한다)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { houseOf, packHouses, parseBuildings, placeHouses, sees } from '../../../src/render/track/scenery/alpine/bake/houses.ts';
import { sample } from '../../../src/render/track/scenery/alpine/bake/raster.ts';
import { addCredit, download, OUT, ROOT } from '../lib.mjs';
import { DIR } from './fetch.mjs';
import { course } from './ground.mjs';
import { NEAR } from './plan.mjs';
import { loadRaster } from './store.mjs';

/** 코스 둘레 1.5km에 걸리는 도엽(2020-03 판). */
const SHEETS = ['1229-12', '1229-14', '1229-21', '1229-23', '1229-32', '1229-41'];
const COLLECTION = 'https://data.geo.admin.ch/ch.swisstopo.swissbuildings3d_2';

async function buildings() {
  const files = await Promise.all(SHEETS.map((s) => {
    const id = `swissbuildings3d_2_2020-03_${s}`;
    return download(`${COLLECTION}/${id}/${id}_2056_5728.dxf.zip`, join(DIR, 'buildings', `${id}.zip`));
  }));
  return files.flatMap((f) => parseBuildings(execFileSync('unzip', ['-p', f], { maxBuffer: 1 << 28 }).toString('latin1')));
}

export async function houses() {
  const [found, road] = await Promise.all([buildings(), course()]);
  const [near, g4, h2] = ['near1', 'g4', 'h2'].map(loadRaster);
  const lit = ['day', 'sunset', 'night'].map((t) => loadRaster(`lit_${t}`));
  const inNear = (x, z) => x > NEAR.x0 + 2 && z > NEAR.z0 + 2 && x < NEAR.x0 + NEAR.cells - 2 && z < NEAR.z0 + NEAR.cells - 2;
  const wall = (x, z) => {
    let best = Infinity;
    let at = road[0];
    for (let k = 0; k < road.length; k += 2) {
      const d = (road[k].x - x) ** 2 + (road[k].z - z) ** 2;
      if (d < best) {
        best = d;
        at = road[k];
      }
    }
    return Math.sqrt(best) - ((x - at.x) * at.lx + (z - at.z) * at.lz > 0 ? at.left : at.right);
  };
  // 달리는 카메라 높이의 눈 120개. 지붕 꼭대기와 처마 높이의 양 끝 가운데 하나라도 보이면 세운다.
  const eyes = Array.from({ length: 120 }, (_, k) => road[Math.floor((k * road.length) / 120)]).map((p) => ({ x: p.x, y: p.y + 2.5, z: p.z }));
  const seen = (h) => {
    const s = Math.sin(h.yaw) * h.length * 0.5;
    const c = Math.cos(h.yaw) * h.length * 0.5;
    const spots = [{ x: h.x, y: h.ridge, z: h.z }, { x: h.x + s, y: h.ridge - 2, z: h.z + c }, { x: h.x - s, y: h.ridge - 2, z: h.z - c }];
    return eyes.some((e) => spots.some((p) => sees(g4, e, p)));
  };
  const real = found.map(houseOf).filter(Boolean);
  const list = placeHouses(real, { ground: (x, z) => sample(inNear(x, z) ? near : g4, x, z), land: (x, z) => sample(h2, x, z), away: wall, seen, lit: lit.map((r) => (x, z) => sample(r, x, z) / 255) });
  const { bytes, meta } = packHouses(list);
  writeFileSync(join(OUT, 'alps', 'houses.bin'), bytes);
  const file = join(ROOT, 'src', 'data', 'alpsHouses.json');
  let models = {};
  try {
    ({ models } = JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    // 처음 굽는다.
  }
  writeFileSync(file, `${JSON.stringify({ spots: meta, models })}\n`);
  addCredit({ key: 'terrain-swissbuildings3d', title: 'swissBUILDINGS3D 2.0 (Grindelwald)', authors: ['© swisstopo'], source: 'https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-2-0', license: 'swisstopo OGD (free use, source reference required)' });
  const kinds = {};
  for (const h of list) kinds[h.kind] = (kinds[h.kind] ?? 0) + 1;
  console.log(`건물 ${found.length} → 집 ${real.length} → 세울 집 ${list.length}채(120m 안 ${meta.near}) ${JSON.stringify(kinds)} · ${(bytes.length / 1000).toFixed(1)}KB`);
  return list;
}

if (import.meta.url === `file://${process.argv[1]}`) await houses();
