// 알프스 밸리 서킷의 땅·산을 실제 지형에서 굽는다 → public/assets/alps/ + src/data/alpsMeta.json. 설계: docs/plans/2026-12-23-alpine-track-design.md 4절.
// 원본(swisstopo)과 중간 결과는 .assets-cache/alps/에만 둔다. 계산은 src/render/track/scenery/alpine/bake/*.ts(단위 시험), 여기는 파일을 읽고 쓰고 일꾼에게 나눠 준다.
// 실행: node scripts/assets/alps.mjs <단계…>   처음부터: 아래 STAGES 차례 그대로(중간 결과가 남아 있으면 바꾼 단계부터만)
import { readFile } from 'node:fs/promises';
import { albedo, canopy, photos, shade, sun } from './alps/color.mjs';
import { detail } from './alps/detail.mjs';
import { farMesh, farPaint } from './alps/far.mjs';
import { nearMesh, nearPaint } from './alps/near.mjs';
import { DIR, fetchBase, fetchDetail } from './alps/fetch.mjs';
import { carve, heights, lit, viewAir, viewTiles } from './alps/ground.mjs';
import { boulders } from './alps/boulders.mjs';
import { grass } from './alps/grass.mjs';
import { chalets } from './alps/chalets.mjs';
import { houses } from './alps/houses.mjs';
import { trees } from './alps/trees.mjs';
import { write, writeGround, writeMeshes } from './alps/write.mjs';

const STAGES = {
  'fetch-base': fetchBase,
  heights,
  carve,
  view: viewTiles,
  'view-air': viewAir,
  'fetch-detail': async () => fetchDetail(JSON.parse(await readFile(`${DIR}/work/view.json`, 'utf8')).tiles),
  photos,
  sun,
  shade,
  canopy,
  albedo,
  lit,
  'far-mesh': farMesh,
  'far-paint': farPaint,
  'near-mesh': nearMesh,
  'near-paint': nearPaint,
  write,
  'write-meshes': writeMeshes,
  'write-ground': writeGround,
  detail,
  houses,
  chalets: () => chalets(),
  trees,
  grass,
  boulders,
};

const wanted = process.argv.slice(2);
if (wanted.length === 0 || wanted.some((s) => !(s in STAGES))) {
  console.error(`단계를 고른다: ${Object.keys(STAGES).join(' ')}`);
  process.exit(1);
}
for (const s of wanted) {
  const t0 = Date.now();
  await STAGES[s]();
  console.log(`[${s}] ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
