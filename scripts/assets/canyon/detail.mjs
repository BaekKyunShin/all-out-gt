// 가까이에서 보이는 결(매끈한 바위 · 돌 섞인 흙 · 모래 · 층진 바위): 사진을 제 평균으로 나눠 「둘레보다 얼마나 밝은가」만 남긴다 → 색은 언제나 구운 그림의 것.
//   detail_ratio.webp(512 × 층 4, 128 = 1배) · detail_normal.webp(xy). 층 차례 = src/render/track/scenery/canyon/detail.ts의 DETAIL.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { flatten } from '../../../src/render/track/scenery/canyon/bake/photo.ts';
import { blur } from '../../../src/render/track/scenery/canyon/bake/restore.ts';
import { OUT } from '../lib.mjs';
import { LINEAR } from './ground.mjs';
import { SOURCES } from './photos.mjs';
import { DIR } from './plan.mjs';

const N = 512;

const crop = (file, box) => {
  const img = sharp(join(DIR, file), { limitInputPixels: false });
  return box ? img.extract({ left: box[0], top: box[1], width: box[2] - box[0], height: box[3] - box[1] }) : img;
};

/** 사진 한 네모 → 이음매 없는 무늬: 끝의 띠를 맞은편과 겹쳐 잇는다. */
async function rock(box) {
  const M = N + 96;
  const { data } = await crop(SOURCES.babel.file, box).resize(M, M, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rgb = new Float32Array(M * M * 3);
  for (let k = 0; k < rgb.length; k++) rgb[k] = LINEAR[data[k]];
  const flat = flatten(rgb, M, M, 26, 1);
  const wrap = (src, get) => {
    const out = new Float32Array(N * N * 3);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) out[(j * N + i) * 3 + c] = get(src, i, j, c);
    return out;
  };
  const ramp = (t) => t * t * (3 - 2 * t);
  return wrap(flat, (s, i, j, c) => {
    const at = (x, y) => s[(y * M + x) * 3 + c];
    const u = i < M - N ? ramp(i / (M - N)) : 1;
    const v = j < M - N ? ramp(j / (M - N)) : 1;
    const row = (y) => at(i, y) * u + (u < 1 ? at(i + N, y) * (1 - u) : 0);
    return row(j) * v + (v < 1 ? row(j + N) * (1 - v) : 0);
  });
}

async function scan(id, res = '2k') {
  const [c, n] = await Promise.all(['diff', 'nor_gl'].map((k) => crop(`scans/${id}/${id}_${k}_${res}.jpg`).resize(N, N).removeAlpha().raw().toBuffer()));
  const rgb = new Float32Array(N * N * 3);
  for (let k = 0; k < rgb.length; k++) rgb[k] = LINEAR[c[k]];
  return { ratio: flatten(rgb, N, N, 60, 0.8), normal: n };
}

/** 밝기에서 요철을 어림한다(바위 사진에는 노멀 그림이 없다). */
function relief(ratio, k) {
  const l = Float32Array.from({ length: N * N }, (_, q) => Math.log(Math.max(0.05, 0.3 * ratio[q * 3] + 0.5 * ratio[q * 3 + 1] + 0.2 * ratio[q * 3 + 2])));
  const a = blur(l, N, N, 0.8);
  const b = blur(l, N, N, 7);
  const h = a.map((v, q) => v - 0.6 * b[q]);
  const out = Buffer.alloc(N * N * 3);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const at = (x, y) => h[((y + N) % N) * N + ((x + N) % N)];
    const gx = (at(i + 1, j) - at(i - 1, j)) * k;
    const gy = (at(i, j + 1) - at(i, j - 1)) * k;
    const s = Math.hypot(gx, gy, 1);
    out.set([127.5 - (gx / s) * 127.5, 127.5 + (gy / s) * 127.5, 255], (j * N + i) * 3);
  }
  return out;
}

export async function detail() {
  const wall = await rock([1900, 900, 3350, 2350]);
  const layers = [{ ratio: wall, normal: relief(wall, 1.6) }, await scan('red_laterite_soil_stones'), await scan('red_sand'), await scan('cliff_side', '4k')];
  const ratio = Buffer.alloc(N * N * 3 * layers.length);
  layers.forEach((l, q) => l.ratio.forEach((v, k) => (ratio[q * N * N * 3 + k] = Math.min(255, Math.max(0, Math.round(128 * v))))));
  const normal = Buffer.concat(layers.map((l) => l.normal));
  const dir = join(OUT, 'canyon');
  mkdirSync(dir, { recursive: true });
  const save = (b, name, quality) => sharp(b, { raw: { width: N, height: N * layers.length, channels: 3 } }).webp({ quality, smartSubsample: true, effort: 5 }).toFile(join(dir, name));
  const [a, b] = await Promise.all([save(ratio, 'detail_ratio.webp', 76), save(normal, 'detail_normal.webp', 80)]);
  console.log(`결 ${(a.size / 1e6).toFixed(2)} + ${(b.size / 1e6).toFixed(2)}MB`);
}
