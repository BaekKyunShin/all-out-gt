// 가로수 임포스터: Poly Haven 나무(CC0) 고해상 모델 → 수평 링 시점별 색·노멀 프레임 아틀라스.
// 결과: public/assets/trees/trees_color.webp(바탕색 + 알파 = 덮임),
//       trees_normal.jpg(반 해상도: RG 팔면체 노멀, B 하늘 보임 정도 = 잎덩이 차폐),
//       src/data/treeMeta.json(종마다 프레임 크기·밑동 위치·게임 배율).
// 실행: node scripts/assets/trees.mjs [--preview]   (헤드리스 크로미움에서 three.js로 굽는다)
import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { CACHE, DELIVERY_Q, OUT, ROOT, addCredit, download, ensureDir, getJson, polyHavenAuthors } from './lib.mjs';
import { bakeAtlas } from './treeAtlas.mjs';

/** 게임 종 목록. scale = 원본 모델 → 게임 크기 배율(배치의 무작위 배율이 그 위에 곱해진다). */
const SPECIES = [
  { key: 'syringa', id: 'tree_small_02', res: '1k', scale: 1.85 },
  { key: 'jacaranda', id: 'jacaranda_tree', res: '1k', scale: 0.42 },
];
const VIEWS = 16;
const COLS = 4;
const FRAME = 512;
const BAKE = {
  ss: 3,
  margin: 0.02,
  baseBand: 0.3,
  bend: 0.55,
  // 차폐는 하늘 보임 정도 그대로(0~1) 저장하고, 곡선은 게임 셰이더에서 정한다.
  aoMin: 0,
  aoGamma: 1,
  ao: { cells: 64, dirs: 40, density: 0.5 },
};

async function fetchModel(s) {
  const files = await getJson(`https://api.polyhaven.com/files/${s.id}`);
  const e = files.gltf?.[s.res]?.gltf;
  if (!e) throw new Error(`${s.id}: gltf ${s.res} 없음`);
  const dir = join(CACHE, 'polyhaven', 'models', s.id, s.res);
  await download(e.url, join(dir, `${s.id}.gltf`));
  for (const [rel, v] of Object.entries(e.include ?? {})) await download(v.url, join(dir, rel));
  return dir;
}

for (const s of SPECIES) {
  await fetchModel(s);
  addCredit({ key: `model-${s.id}`, title: s.id, authors: await polyHavenAuthors(s.id), source: `https://polyhaven.com/a/${s.id}`, license: 'CC0' });
}
const atlas = await bakeAtlas({
  species: SPECIES.map((s) => ({ key: s.key, url: `/model/${s.id}/${s.res}/${s.id}.gltf` })),
  views: VIEWS, cols: COLS, frame: FRAME, bake: BAKE, roots: { '/model/': join(CACHE, 'polyhaven', 'models') },
});
const { W, H: Hpx } = atlas;
const meta = { views: VIEWS, cols: COLS, rows: atlas.rows, frame: FRAME, species: SPECIES.map((s, k) => { const { size, bottom, height, radius, row } = atlas.infos[k]; return { key: s.key, id: s.id, scale: s.scale, size, bottom, height, radius, row }; }) };

const outDir = ensureDir(join(OUT, 'trees'));
await sharp(atlas.color, { raw: { width: W, height: Hpx, channels: 4 } })
  .webp({ quality: DELIVERY_Q.treesColor, alphaQuality: 100, smartSubsample: true, effort: 6 })
  .toFile(join(outDir, 'trees_color.webp'));
// 노멀·차폐는 색보다 덜 세밀해도 되므로 반 해상도(용량 ↓). 채널끼리 섞이지 않게 색차 축소 없이.
await sharp(atlas.normal, { raw: { width: W / 2, height: Hpx / 2, channels: 3 } })
  .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
  .toFile(join(outDir, 'trees_normal.jpg'));
writeFileSync(join(ROOT, 'src', 'data', 'treeMeta.json'), JSON.stringify(meta, null, 2) + '\n');
if (process.argv.includes('--preview')) {
  await sharp(atlas.color, { raw: { width: W, height: Hpx, channels: 4 } }).png().toFile(join(ensureDir(join(CACHE, 'trees-preview')), 'color.png'));
}
for (const f of ['trees_color.webp', 'trees_normal.jpg']) console.log(f, (statSync(join(outDir, f)).size / 1e6).toFixed(2), 'MB');
