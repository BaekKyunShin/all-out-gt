// 덤불의 자리.
//   plantsFar — 코스 둘레 밖 3km까지의 나무와 큰 덤불을 1m 항공사진에서 찾아 심는다 → plants_far.bin
//   plants — 항공사진에서 찾은 자리(plants.f32 — ground.mjs)에 크기에 맞는 것을 심고, 사진에 안 찍힌 작은 덤불과 풀로 그 사이를 채운다 → public/assets/canyon/plants.bin
//   코스에서 보이는 것만 남긴다. 규칙은 bake/plants.ts, 담는 꼴은 spotFile.ts.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLANTS, plantBrush } from '../../../src/render/track/scenery/canyon/bake/plants.ts';
import { blur } from '../../../src/render/track/scenery/canyon/bake/restore.ts';
import { Sight } from '../../../src/render/track/scenery/canyon/bake/sight.ts';
import { packSpots } from '../../../src/render/track/scenery/canyon/spotFile.ts';
import { sample, slopeAt } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { OUT } from '../lib.mjs';
import { sharedRaster } from '../land/store.mjs';
import { parallel } from '../land/workers.mjs';
import { naip } from './fetch.mjs';
import { course } from './grade.mjs';
import { LINEAR, lumps } from './ground.mjs';
import { eyes } from './mesh.mjs';
import { FAR_SPOTS, NEAR, PIXEL, SPOTS, WORK } from './plan.mjs';
import { loadRaster } from './surface.mjs';

/** 식생이 덮은 정도(3m 칸): 회색 덤불이 깔린 곳은 붉은 기가 옅고 결이 거칠다. */
export async function coverOf() {
  const p = await naip('near');
  const F = 10;
  const w = Math.floor(p.w / F);
  const h = Math.floor(p.h / F);
  const out = sharedRaster(w, h, F * p.step, p.x0 + ((F - 1) / 2) * p.step, p.z0 + ((F - 1) / 2) * p.step);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let [r, b, sum, square] = [0, 0, 0, 0];
    for (let y = 0; y < F; y++) for (let x = 0; x < F; x++) {
      const o = ((j * F + y) * p.w + i * F + x) * 4;
      const [R, G, B] = [0, 1, 2].map((c) => LINEAR[p.data[o + c]]);
      r += R;
      b += B;
      const l = Math.log(0.3 * R + 0.6 * G + 0.1 * B + 0.004);
      sum += l;
      square += l * l;
    }
    const n = F * F;
    const bright = Math.exp(sum / n);
    const rough = Math.sqrt(Math.max(0, square / n - (sum / n) ** 2));
    const grey = Math.min(1, Math.max(0, (2.35 - r / b) / 0.55));
    const grain = Math.min(1, Math.max(0, (rough - 0.045) / 0.13));
    // 그늘에 든 곳은 사진으로 알 수 없다.
    out.data[j * w + i] = bright < 0.12 ? 0.35 : grain * (0.35 + 0.65 * grey);
  }
  // 둘레 9m의 평균으로 고른다.
  const soft = sharedRaster(w, h, out.step, out.x0, out.z0);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let [s, n] = [0, 0];
    for (let y = Math.max(0, j - 1); y <= Math.min(h - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(w - 1, i + 1); x++, n++) s += out.data[y * w + x];
    soft.data[j * w + i] = s / n;
  }
  return soft;
}

/** 길 벽 바깥면까지의 거리(4m 칸). 60m 안은 away05가 더 잘다. */
export async function distance() {
  const road = await course();
  const near = loadRaster('away05');
  const f = 4;
  const w = Math.ceil((NEAR.x1 - NEAR.x0) / f);
  const h = Math.ceil((NEAR.z1 - NEAR.z0) / f);
  const far = sharedRaster(w, h, f, NEAR.x0 + f / 2, NEAR.z0 + f / 2);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [x, z] = [far.x0 + i * f, far.z0 + j * f];
    let best = Infinity;
    for (let k = 0; k < road.length; k += 4) {
      const p = road[k];
      const [dx, dz] = [x - p.x, z - p.z];
      best = Math.min(best, Math.hypot(dx, dz) - (dx * p.lx + dz * p.lz > 0 ? p.left : p.right));
    }
    far.data[j * w + i] = Math.max(0, best);
  }
  return (x, z) => {
    const d = sample(near, x, z);
    return d < 58 ? d : Math.max(58, sample(far, x, z));
  };
}

let sight;
/** 코스에서 보이고, 가장 가까이서 볼 때 least픽셀보다 큰 것만. */
export function seenJob(list, { low, look, least }) {
  sight ??= new Sight(low, look, PIXEL);
  const out = [];
  let order;
  let at = '';
  for (const p of list) {
    const key = `${Math.floor(p.x / 8)}_${Math.floor(p.z / 8)}`;
    if (key !== at) {
      at = key;
      order = sight.order([p.x, p.y, p.z]);
    }
    const need = Math.min(...[0.35, 0.95].map((f) => sight.need([p.x, p.y + p.h * f, p.z], [0, 0, 0], order)));
    if (p.h / need > least) out.push(p);
  }
  return out;
}

/** 코스 둘레의 땅을 1m 칸으로 줄인 것(칸의 가장 높은 곳): 시선을 가린다. */
function ceiling() {
  const h = loadRaster('graded05');
  const f = 2;
  const low = sharedRaster(Math.floor(h.w / f), Math.floor(h.h / f), 1, h.x0 + 0.25, h.z0 + 0.25);
  for (let j = 0; j < low.h; j++) for (let i = 0; i < low.w; i++) low.data[j * low.w + i] = Math.max(h.data[j * f * h.w + i * f], h.data[j * f * h.w + i * f + 1], h.data[(j * f + 1) * h.w + i * f], h.data[(j * f + 1) * h.w + i * f + 1]);
  return { h, low };
}

/** 자리마다 땅 높이(h)를 붙여, low 너머로 보이는 것만 고른다. */
export async function visible(list, least, { h, low } = ceiling()) {
  const bins = new Map();
  for (const p of list) {
    const key = Math.floor(p.z / 64) * 1024 + Math.floor(p.x / 64);
    (bins.get(key) ?? bins.set(key, []).get(key)).push({ ...p, y: sample(h, p.x, p.z) });
  }
  const jobs = [...bins.values()].map((l) => l.sort((a, b) => Math.floor(a.z / 8) - Math.floor(b.z / 8) || a.x - b.x));
  return (await parallel(import.meta.url, 'seenJob', jobs, { low, look: await eyes(), least }, 12)).flat();
}

export async function plants() {
  const h = loadRaster('graded05');
  const cover = await coverOf();
  const away = await distance();
  const raw = readFileSync(join(WORK, 'plants.f32'));
  const f = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const blobs = Array.from({ length: f.length / 4 }, (_, k) => ({ x: f[k * 4], z: f[k * 4 + 1], r: f[k * 4 + 2], green: f[k * 4 + 3] }));
  const steep = (x, z, s) => Math.hypot(...slopeAt(h, x, z, s));
  const all = plantBrush(blobs, { away, slope: (x, z) => steep(x, z, 2.5), rock: (x, z) => steep(x, z, 1) > 0.95, cover: (x, z) => sample(cover, x, z) }, SPOTS);
  const list = await visible(all, 2.2);
  writeFileSync(join(OUT, 'canyon', 'plants.bin'), packSpots(list, SPOTS));
  const count = PLANTS.map((k, i) => `${k} ${list.filter((p) => p.kind === i).length}`).join(' · ');
  const near = (d) => list.filter((p) => away(p.x, p.z) < d).length;
  console.log(`심은 것 ${all.length} → 보이는 것 ${list.length}(${count}) · 벽에서 40m 안 ${near(40)} · 100m 안 ${near(100)} · ${(readFileSync(join(OUT, 'canyon', 'plants.bin')).length / 1024).toFixed(0)}KB`);
}

/** 1m 사진에서 둘레보다 뚜렷이 어두운 점 = 나무와 큰 덤불. 절벽과 넓은 그늘은 뺀다. */
export async function plantsFar() {
  const photo = await naip('ring');
  const { w, h: rows, step } = photo;
  const ground = loadRaster('ring2');
  const lum = new Float32Array(w * rows);
  for (let k = 0; k < lum.length; k++) lum[k] = 0.2126 * LINEAR[photo.data[k * 4]] + 0.7152 * LINEAR[photo.data[k * 4 + 1]] + 0.0722 * LINEAR[photo.data[k * 4 + 2]];
  const local = blur(lum, w, rows, 9);
  const dark = Uint8Array.from(lum, (v, k) => (v < 0.7 * local[k] && local[k] > 0.13 ? 1 : 0));
  const at = (k) => [photo.x0 + (k % w) * step, photo.z0 + Math.floor(k / w) * step];
  const inside = (x, z) => x > SPOTS.x0 && x < SPOTS.x1 && z > SPOTS.z0 && z < SPOTS.z1;
  const blobs = lumps(dark, w, rows, (cells) => {
    if (cells.length < 2 || cells.length > 60) return undefined;
    let [x, z, g] = [0, 0, 0];
    for (const k of cells) {
      const [a, b] = at(k);
      x += a / cells.length;
      z += b / cells.length;
      const [r, ir] = [LINEAR[photo.data[k * 4]], LINEAR[photo.data[k * 4 + 3]]];
      g += (ir - r) / (ir + r + 1e-4) / cells.length;
    }
    if (inside(x, z) || x < FAR_SPOTS.x0 || x >= FAR_SPOTS.x1 || z < FAR_SPOTS.z0 || z >= FAR_SPOTS.z1) return undefined;
    return { x, z, r: Math.sqrt((cells.length * step * step) / Math.PI), green: g };
  });
  const steep = (x, z, s) => Math.hypot(...slopeAt(ground, x, z, s));
  const all = plantBrush(blobs, { away: () => 1e3, slope: (x, z) => steep(x, z, 4), rock: (x, z) => steep(x, z, 3) > 0.9, cover: () => 0 }, FAR_SPOTS);
  const list = await visible(all, 2.6, { h: ground, low: loadRaster('land4') });
  const file = join(OUT, 'canyon', 'plants_far.bin');
  writeFileSync(file, packSpots(list, FAR_SPOTS));
  console.log(`먼 덤불: 찾은 것 ${blobs.length} → 보이는 것 ${list.length} · ${(readFileSync(file).length / 1024).toFixed(0)}KB`);
}
