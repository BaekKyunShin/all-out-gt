// 덤불과 나무의 그림.  brush — 이 땅에 실제로 자라는 것(유타 향나무 · 피니언소나무 · 산쑥 · 키 작은 덤불 · 마른 풀)의 모델을 여러 방향에서 그려 한 장에 모은다
//   → public/assets/canyon/brush_color.webp(색 + 알파) · brush_normal.webp(절반 크기: RG 팔면체 노멀, B 하늘이 보이는 정도) · src/data/canyonBrush.json(칸의 자리와 크기)
// 원본: Sketchfab 「Mojave Desert Plants」(CC BY, 토큰은 .env.local). 굽는 법은 treeAtlas.mjs(알프스 나무와 같다).
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, join as merge, prune } from '@gltf-transform/functions';
import sharp from 'sharp';
import { OUT, ROOT, ensureDir } from '../lib.mjs';
import { sketchfabModel } from '../sketchfab.mjs';
import { bakeAtlas } from '../treeAtlas.mjs';
import { LINEAR, toSrgb } from './ground.mjs';
import { DIR as CACHE_DIR } from './plan.mjs';
import { SHAPES, scan } from './rocks.mjs';

/** 종마다: 묶음 속 이름 · 시점 수와 그린 칸의 가로(칸) · 잎 노멀을 수관 쪽으로 휘는 정도 · 줄기 밑동으로 치는 높이(m). */
const KINDS = [
  { key: 'juniper', name: 'Utah juniper', views: 18, frame: 340, bend: 0.75, base: 0.4 },
  { key: 'pinyon', name: 'Single-leaf pinyon', views: 18, frame: 340, bend: 0.6, base: 0.4 },
  { key: 'sage', name: 'Big sagebrush', views: 16, frame: 256, bend: 0.5, base: 0.2 },
  { key: 'bursage', name: 'White bursage', views: 16, frame: 256, bend: 0.5, base: 0.1 },
  { key: 'creosote', name: 'Creosote bush', views: 16, frame: 256, bend: 0.5, base: 0.2 },
  { key: 'rice', name: 'Indian ricegrass', views: 8, frame: 256, bend: 0.3, base: 0.1 },
  { key: 'galleta', name: 'Big galleta', views: 8, frame: 128, bend: 0.3, base: 0.1 },
  // 작은 바위(큰 것은 메시로 세운다 — rocks.mjs). 색은 밝기만 남기고 게임이 이곳의 바위색을 입힌다.
  { key: 'rubble', rock: 'rubble', views: 16, frame: 128 },
  { key: 'block', rock: 'block', views: 16, frame: 128 },
  { key: 'slab', rock: 'slab', views: 16, frame: 128 },
];
const WIDTH = 2048;
/** 위쪽 빈칸을 잘라 낼 때 남기는 여백(칸). */
const PAD = 4;

/** 묶음에서 식물 하나씩 떼어 낸다(함께 든 게임용 성긴 단계는 뺀다). */
async function split() {
  const src = await sketchfabModel('mojave_plants', '7465633264c9445bb96452f0ad26a371');
  const dir = ensureDir(join(CACHE_DIR, 'plants'));
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  await Promise.all(KINDS.filter((k) => k.name).map(async ({ key, name }) => {
    const file = join(dir, `${key}.glb`);
    if (existsSync(file)) return;
    const doc = await io.read(src);
    for (const plant of doc.getRoot().listNodes().find((n) => n.getName() === 'GLTF_SceneRootNode').listChildren()) {
      if (!plant.getName().startsWith(name)) plant.dispose();
      else for (const part of plant.listChildren()) if (/game LOD/.test(part.getName())) part.dispose();
    }
    await doc.transform(prune(), dedup(), flatten(), merge());
    await io.write(file, doc);
  }));
  return dir;
}

/** 스캔의 색에서 큰 얼룩과 붉은 기를 걷고 밝기만 남긴다(평균 = 중간 회색). */
function plainRock(color) {
  let [sum, n] = [0, 0];
  const lum = new Float32Array(color.length / 4);
  for (let k = 0; k < lum.length; k++) {
    lum[k] = 0.3 * LINEAR[color[k * 4]] + 0.6 * LINEAR[color[k * 4 + 1]] + 0.1 * LINEAR[color[k * 4 + 2]];
    if (color[k * 4 + 3] > 128) {
      sum += Math.log(lum[k] + 0.01);
      n++;
    }
  }
  const mean = Math.exp(sum / n);
  for (let k = 0; k < lum.length; k++) color.fill(toSrgb(0.3 * Math.min(2.2, ((lum[k] + 0.01) / mean) ** 0.75)), k * 4, k * 4 + 3);
}

const raw = (width, height, channels) => ({ raw: { width, height, channels } });
const r3 = (v) => Math.round(v * 1000) / 1000;

export async function brush() {
  const dir = await split();
  for (const k of KINDS) if (k.rock) await scan(SHAPES[k.rock][0]);
  const baked = await Promise.all(KINDS.map(async (k) => {
    const cols = Math.floor(WIDTH / k.frame);
    const id = k.rock && SHAPES[k.rock][0];
    const { color, normal, infos: [i] } = await bakeAtlas({
      views: k.views, cols: k.views, frame: k.frame,
      species: [{ key: k.key, url: id ? `/model/${id}/${id}.gltf` : `/model/${k.key}.glb` }],
      // 바위는 줄기도 잎도 아니다: 노멀을 휘지 않고, 속이 차 있어 부피로 셈하는 가림도 쓰지 않는다.
      bake: { ss: 3, margin: 0.015, baseBand: k.base, bend: k.bend ?? 0, aoMin: 0, aoGamma: 1, leaf: 'foliage', trunk: 'bark', ao: { cells: 72, dirs: 40, density: k.rock ? 0 : 0.5 } },
      roots: { '/model/': k.rock ? join(ROOT, CACHE_DIR, 'scans') : dir },
    });
    if (k.rock) plainRock(color);
    // 넓은 덤불은 정사각 칸의 위가 비어 있다 → 잘라 낸다(8칸 단위: 노멀 그림은 절반이고 압축 블록이 4칸이다).
    const tall = Math.min(k.frame, Math.ceil(((i.height / i.size) * k.frame + PAD) / 8) * 8);
    return { ...k, cols, color, normal, info: i, tall, rows: Math.ceil(k.views / cols) };
  }));
  // 위에서부터 줄줄이. 짧은 줄(풀) 옆은 비워 둔다.
  let y = 0;
  for (const k of baked) {
    k.y = y;
    y += k.rows * k.tall;
  }
  const height = Math.ceil(y / 64) * 64;
  const color = Buffer.alloc(WIDTH * height * 4);
  const normal = Buffer.alloc((WIDTH / 2) * (height / 2) * 3, 128);
  for (const k of baked) for (let v = 0; v < k.views; v++) {
    const [cx, cy] = [(v % k.cols) * k.frame, k.y + Math.floor(v / k.cols) * k.tall];
    const W = k.views * k.frame;
    for (let row = 0; row < k.tall; row++) k.color.copy(color, ((cy + row) * WIDTH + cx) * 4, ((k.frame - k.tall + row) * W + v * k.frame) * 4, ((k.frame - k.tall + row) * W + (v + 1) * k.frame) * 4);
    for (let row = 0; row < k.tall / 2; row++) k.normal.copy(normal, ((cy / 2 + row) * (WIDTH / 2) + cx / 2) * 3, (((k.frame - k.tall) / 2 + row) * (W / 2) + (v * k.frame) / 2) * 3, (((k.frame - k.tall) / 2 + row) * (W / 2) + ((v + 1) * k.frame) / 2) * 3);
  }
  const out = join(OUT, 'canyon');
  await Promise.all([
    sharp(color, raw(WIDTH, height, 4)).webp({ quality: 74, alphaQuality: 80, smartSubsample: true, effort: 6 }).toFile(join(out, 'brush_color.webp')),
    sharp(normal, raw(WIDTH / 2, height / 2, 3)).webp({ quality: 78, smartSubsample: true, effort: 6 }).toFile(join(out, 'brush_normal.webp')),
  ]);
  // 칸의 자리(칸)와, 그 칸이 덮는 크기(m, 밑동 = 0).
  const kinds = baked.map((k) => ({ key: k.key, ...(k.rock && { rock: true }), views: k.views, cols: k.cols, y: k.y, w: k.frame, h: k.tall, wide: r3(k.info.size), tall: r3((k.info.size * k.tall) / k.frame), bottom: r3(k.info.bottom), height: r3(k.info.height), radius: r3(k.info.radius) }));
  writeFileSync(join(ROOT, 'src', 'data', 'canyonBrush.json'), JSON.stringify({ width: WIDTH, height, kinds }, null, 2) + '\n');
  const size = (f) => (statSync(join(out, f)).size / 1024).toFixed(0);
  console.log(`덤불 그림 ${WIDTH} × ${height} · 색 ${size('brush_color.webp')}KB · 노멀 ${size('brush_normal.webp')}KB`);
}
