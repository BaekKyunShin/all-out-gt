// 알프스의 나무 그림: 노르웨이 가문비나무 3종 + 활엽수 1종(Sketchfab PlantCatalog, CC BY) → 시점별 색·노멀 아틀라스.
// 결과: public/assets/alps/tree_<종>_color.webp(색 + 알파) · tree_<종>_normal.webp(절반 크기: RG 팔면체 노멀, B 하늘이 보이는 정도) · src/data/alpsTrees.json
// 실행: node scripts/assets/conifers.mjs [--preview]   (원본은 .assets-cache/sketchfab, 토큰은 .env.local)
import { statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { CACHE, OUT, ROOT, ensureDir } from './lib.mjs';
import { sketchfabModel } from './sketchfab.mjs';
import { bakeAtlas } from './treeAtlas.mjs';

const SPECIES = [
  { key: 'spruce_a', uid: 'dcc2eae5908d44e39eecc1e90bc54f0c' },
  { key: 'spruce_b', uid: '8bb75d9faa3e46a184019ee639a08ef9' },
  { key: 'spruce_c', uid: '9391e9fda97f4efa98e075442291a17b' },
  { key: 'broadleaf', uid: 'ee719728c1a745d5baa9f1a883dc5e29', grid: { views: 24, cols: 8, frame: 512, width: 320 } },
];
/** 종마다 층 한 장(2560 × 1536). 넓은 잎은 폭이 넓어 낮은 프레임을 더 많은 시점으로. */
const GRID = { views: 16, cols: 8, frame: 768, width: 320 };

const files = await Promise.all(SPECIES.map((s) => sketchfabModel(s.key, s.uid)));
const dir = ensureDir(join(OUT, 'alps'));
const raw = (width, height, channels) => ({ raw: { width, height, channels } });
const r = (v) => Math.round(v * 1000) / 1000;
const species = await Promise.all(SPECIES.map(async (s, k) => {
  const grid = s.grid ?? GRID;
  const { W, H, rows, color, normal, infos: [i] } = await bakeAtlas({
    ...grid,
    species: [{ key: s.key, url: `/model/${s.key}/${basename(files[k])}` }],
    bake: { ss: 3, margin: 0.015, baseBand: 0.4, bend: 0.5, aoMin: 0, aoGamma: 1, leaf: 'fol|leaf', trunk: 'bark', ao: { cells: 72, dirs: 40, density: 0.5 } },
    roots: { '/model/': join(CACHE, 'sketchfab') },
  });
  if (W !== 2560 || H !== 1536) throw new Error(`${s.key}: 층 크기 ${W} × ${H}`);
  await Promise.all([
    sharp(color, raw(W, H, 4)).webp({ quality: 74, alphaQuality: 80, smartSubsample: true, effort: 5 }).toFile(join(dir, `tree_${k}_color.webp`)),
    sharp(normal, raw(W / 2, H / 2, 3)).webp({ quality: 80, smartSubsample: true, effort: 5 }).toFile(join(dir, `tree_${k}_normal.webp`)),
    ...(process.argv.includes('--preview') ? [sharp(color, raw(W, H, 4)).png().toFile(join(ensureDir(join(CACHE, 'trees-preview')), `alps_${k}.png`))] : []),
  ]);
  return { key: s.key, views: grid.views, cols: grid.cols, rows, aspect: r(grid.width / grid.frame), size: r(i.size), bottom: r(i.bottom), height: r(i.height), radius: r(i.radius) };
}));
writeFileSync(join(ROOT, 'src', 'data', 'alpsTrees.json'), JSON.stringify({ width: 2560, height: 1536, species }, null, 2) + '\n');
let total = 0;
for (let k = 0; k < SPECIES.length; k++) for (const f of ['color', 'normal']) total += statSync(join(dir, `tree_${k}_${f}.webp`)).size;
console.log('나무 그림', (total / 1e6).toFixed(2), 'MB');
