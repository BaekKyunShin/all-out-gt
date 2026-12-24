// 가까이에서 보이는 땅의 결(풀·들풀 얼룩·숲바닥·바위): 스캔 텍스처를 제 평균으로 나눠 「둘레보다 얼마나 밝은가」만 남긴다 → 색은 언제나 항공사진 것.
//   ground_detail_ratio.webp(512 × 층 4, 128 = 1배) · ground_detail_normal.webp(OpenGL 방식 xy, b = 높이)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { CACHE, OUT, addCredit, download, ensureDir, polyHavenAuthors } from '../lib.mjs';
import { LIN } from './color.mjs';

const N = 512;
/** 층 차례 = src/render/track/scenery/alpine/ground.ts의 DETAIL. */
const LAYERS = [
  { from: 'ambientcg', id: 'Grass004' },
  { from: 'polyhaven', id: 'aerial_grass_rock' },
  { from: 'polyhaven', id: 'forest_ground_04' },
  { from: 'polyhaven', id: 'rock_face_03' },
];

async function source({ from, id }) {
  if (from === 'ambientcg') {
    const dir = join(CACHE, 'ambientcg', `${id}_1K`);
    if (!existsSync(dir)) {
      const zip = await download(`https://ambientcg.com/get?file=${id}_1K-JPG.zip`, join(CACHE, 'ambientcg', `${id}_1K-JPG.zip`));
      execFileSync('unzip', ['-oq', zip, '-d', ensureDir(dir)]);
    }
    addCredit({ key: `texture-alps-${id}`, title: id, authors: ['ambientCG (Lennart Demes)'], source: `https://ambientcg.com/a/${id}`, license: 'CC0' });
    return [join(dir, `${id}_1K-JPG_Color.jpg`), join(dir, `${id}_1K-JPG_NormalGL.jpg`)];
  }
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  const get = (map) => download(files[map]['1k'].jpg.url, join(CACHE, 'polyhaven', 'tex', id, `${map}_1k.jpg`));
  addCredit({ key: `texture-alps-${id}`, title: id, authors: await polyHavenAuthors(id), source: `https://polyhaven.com/a/${id}`, license: 'CC0' });
  return Promise.all([get('Diffuse'), get('nor_gl')]);
}

export async function detail() {
  const ratio = Buffer.alloc(N * N * 3 * LAYERS.length);
  const normal = Buffer.alloc(N * N * 3 * LAYERS.length);
  for (const [l, layer] of LAYERS.entries()) {
    const [c, n] = await Promise.all((await source(layer)).map((f) => sharp(f).resize(N, N).removeAlpha().raw().toBuffer()));
    const mean = [0, 0, 0];
    for (let k = 0; k < N * N * 3; k++) mean[k % 3] += LIN[c[k]] / (N * N);
    const at = l * N * N * 3;
    for (let k = 0; k < N * N * 3; k++) ratio[at + k] = Math.min(255, Math.round((128 * LIN[c[k]]) / mean[k % 3]));
    n.copy(normal, at);
  }
  const out = ensureDir(join(OUT, 'alps'));
  const save = (b, name, quality) => sharp(b, { raw: { width: N, height: N * LAYERS.length, channels: 3 } }).webp({ quality, smartSubsample: true, effort: 5 }).toFile(join(out, name));
  const [a, b] = await Promise.all([save(ratio, 'ground_detail_ratio.webp', 76), save(normal, 'ground_detail_normal.webp', 80)]);
  console.log(`결 ${(a.size / 1e6).toFixed(2)} + ${(b.size / 1e6).toFixed(2)}MB`);
}
