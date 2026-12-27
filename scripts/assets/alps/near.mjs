// 가까운 땅(코스 둘레 2,048m 네모): 메시 · 색(0.5m) · 땅 종류와 빛(2m).
//   near-mesh  — ground.vtx · ground.idx · ground.json
//   near-paint — ground_color(4096² RGB, 코스 곁의 길·집·나무 그늘은 둘레 풀로 메운다)
//                ground_kind(1024²: R 바위 · G 숲바닥 · B 하늘이 보이는 정도) · ground_lit(1024²: R 낮 · G 노을 · B 밤 산 그림자)
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gradeRock } from '../../../src/render/track/scenery/alpine/bake/albedo.ts';
import { fillHoles } from '../../../src/render/track/scenery/land/bake/fill.ts';
import { buildGroundMesh, roadDistance } from '../../../src/render/track/scenery/alpine/bake/groundMesh.ts';
import { skyShare } from '../../../src/render/track/scenery/land/bake/light.ts';
import { sample, slopeAt } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { LIN, toSrgb } from './color.mjs';
import { finest, sources } from './far.mjs';
import { course } from './ground.mjs';
import { NEAR, PIXEL } from './plan.mjs';
import { loadRaster, saveRaster, sharedRaster, WORK } from './store.mjs';
import { parallel } from '../land/workers.mjs';

const ME = import.meta.url;

export async function nearMesh() {
  const h = loadRaster('near1');
  const away = roadDistance(h, await course(), 8);
  const { vertices, index, ...meta } = buildGroundMesh(h, away, { pixel: PIXEL * 3, tile: 512, skirt: 10 });
  writeFileSync(join(WORK, 'ground.vtx'), vertices);
  writeFileSync(join(WORK, 'ground.idx'), new Uint8Array(index.buffer));
  writeFileSync(join(WORK, 'ground.json'), JSON.stringify(meta));
  console.log(`꼭짓점 ${vertices.length / 16} · 삼각형 ${index.length / 3}`);
}

const ss = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function colorJob({ j0, j1 }, { src, away, cut, rgb, keep }) {
  const albedo = finest(src.colors, src.albedo2);
  const px = [0, 0, 0];
  for (let j = j0; j < j1; j++) {
    for (let i = 0; i < rgb.w; i++) {
      const x = rgb.x0 + i * rgb.step;
      const z = rgb.z0 + j * rgb.step;
      px.fill(0);
      for (let q = 0; q < 4; q++) for (let c = 0; c < 3; c++) px[c] += LIN[Math.round(albedo(x + (q & 1 ? 0.125 : -0.125), z + (q & 2 ? 0.125 : -0.125), c))] / 4;
      gradeRock(px);
      const k = j * rgb.w + i;
      rgb.data.set(px, k * 3);
      // 풀인 정도: 초록이 빨강·파랑보다 뚜렷하고, 나무 꼭대기처럼 어둡지 않다.
      const l = 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2];
      const grass = ss(0.06, 0.18, (px[1] - Math.max(px[0], px[2] * 1.25)) / Math.max(px[1], 0.01)) * ss(0.035, 0.07, l);
      const near = 1 - ss(35, 70, sample(away, x, z));
      // 깎거나 돋운 땅에는 사진의 옛 모습이 맞지 않는다.
      const moved = ss(0.6, 2, Math.abs(sample(cut, x, z)));
      keep.data[k] = 1 - Math.max(near * (1 - grass), moved * (1 - grass));
    }
  }
}

export function kindJob({ j0, j1 }, { src, cut, h, canopy, kind, lit }) {
  const height = finest(src.heights, src.h2);
  const ground = (x, z) => (x > h.x0 && z > h.z0 && x < h.x0 + h.w - 1 && z < h.z0 + h.h - 1 ? sample(h, x, z) : height(x, z));
  const albedo = finest(src.colors, src.albedo2);
  for (let j = j0; j < j1; j++) {
    for (let i = 0; i < kind.w; i++) {
      const x = kind.x0 + i * kind.step;
      const z = kind.z0 + j * kind.step;
      const [dx, dz] = slopeAt(h, x, z, 1.5);
      const ny = 1 / Math.hypot(dx, 1, dz);
      let r = 0;
      let g = 0;
      let b = 0;
      let tree = 0;
      for (let q = 0; q < 9; q++) {
        const a = x + ((q % 3) - 1) * 0.7;
        const e = z + (Math.floor(q / 3) - 1) * 0.7;
        r += LIN[Math.round(albedo(a, e, 0))];
        g += LIN[Math.round(albedo(a, e, 1))];
        b += LIN[Math.round(albedo(a, e, 2))];
        tree += ss(2, 5, sample(canopy, a, e)) / 9;
      }
      // 나무 높이 자료에는 지붕도 들어 있다 → 푸른 것만 숲.
      tree *= ss(0, 0.06, (g - Math.max(r, b)) / Math.max(g, 0.01));
      const grey = 1 - ss(0.02, 0.14, (g - Math.max(r, b)) / Math.max(g, 0.01));
      const steep = 1 - ss(0.6, 0.78, ny);
      const carved = ss(0.8, 2.5, sample(cut, x, z));
      const k = (j * kind.w + i) * 3;
      const n = [-dx * ny, ny, -dz * ny];
      const sky = Math.min(1, skyShare(ground, x, z, n, { dirs: 16, reach: 5000, first: 2 }));
      kind.data[k] = Math.round(255 * Math.min(1, steep * Math.max(grey, carved) + grey * 0.35 * (1 - ss(0.8, 0.92, ny))));
      kind.data[k + 1] = Math.round(255 * tree);
      kind.data[k + 2] = Math.round(255 * sky);
      for (let c = 0; c < 3; c++) lit.data[k + c] = Math.round(sample(src.suns[c].lit, x, z));
    }
  }
}

/** 지울 자리를 r칸 넓힌다(지붕·길의 흐린 가장자리까지). */
function widen(keep, r) {
  const { w, h, data } = keep;
  for (const [stride, count, lines, hop] of [[1, w, h, w], [w, h, w, 1]]) {
    const line = new Float32Array(count);
    for (let l = 0; l < lines; l++) {
      for (let i = 0; i < count; i++) line[i] = data[l * hop + i * stride];
      for (let i = 0; i < count; i++) {
        let m = 1;
        for (let q = Math.max(0, i - r); q <= Math.min(count - 1, i + r); q++) if (line[q] < m) m = line[q];
        data[l * hop + i * stride] = m;
      }
    }
  }
}

const rows = (h, n) => Array.from({ length: n }, (_, k) => ({ j0: Math.floor((k * h) / n), j1: Math.floor(((k + 1) * h) / n) }));

export async function nearPaint() {
  const src = await sources();
  const cut = loadRaster('cut1');
  const N = NEAR.cells * 2;
  const M = NEAR.cells / 2;
  const at = (n, step, ch, type) => sharedRaster(n, n, step, NEAR.x0 + step / 2, NEAR.z0 + step / 2, ch, type);
  const rgb = at(N, 0.5, 3, 'f32');
  const keep = at(N, 0.5, 1, 'f32');
  const kind = at(M, 2, 3, 'u8');
  const lit = at(M, 2, 3, 'u8');
  await parallel(ME, 'colorJob', rows(N, 24), { src, away: loadRaster('away1'), cut, rgb, keep }, 12);
  await parallel(ME, 'kindJob', rows(M, 24), { src, cut, h: loadRaster('near1'), canopy: loadRaster('canopy'), kind, lit }, 12);
  widen(keep, 3);
  const full = fillHoles(rgb.data, keep.data, N, N);
  const color = at(N, 0.5, 3, 'u8');
  for (let k = 0; k < full.length; k++) color.data[k] = Math.round(255 * toSrgb(Math.min(1, full[k])));
  saveRaster('ground_color', color);
  saveRaster('ground_kind', kind);
  saveRaster('ground_lit', lit);
}
