// 땅의 색.
//   soilFar — 먼 땅(4m)을 같은 과정으로.
//   soil — 항공사진(0.3m)에서 촬영 때의 햇빛과 그늘을 걷고, 덤불과 옛 도로를 지워 메운 뒤 붉은 흙으로 맞춘다(soil05, 0.5m) · 덤불의 실제 자리(plants.f32: x·z·반지름·푸른 정도). 원리는 bake/soil.ts.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { blur, dilate } from '../../../src/render/track/scenery/canyon/bake/restore.ts';
import { bareAt } from '../../../src/render/track/scenery/canyon/bake/ledges.ts';
import { level, patchHoles, quiet, shadeRatio, tame, tone, unlight } from '../../../src/render/track/scenery/canyon/bake/soil.ts';
import { foldOf } from '../../../src/render/track/scenery/canyon/bake/strata.ts';
import { alongOf, bedPaint } from '../../../src/render/track/scenery/canyon/bake/wall.ts';
import { direction, sunScore } from '../../../src/render/track/scenery/land/bake/light.ts';
import { halve, makeRaster, sample, slopeAt } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { naip } from './fetch.mjs';
import { course } from './grade.mjs';
import { WORK } from './plan.mjs';
import { loadRaster, saveRaster } from './surface.mjs';

export const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
export const toSrgb = (v) => Math.round(255 * (v <= 0.0031308 ? Math.max(0, v) * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055));

/** 공원의 실제 도로(항공사진에서 짚은 가운데 줄, 세계 좌표 m): 지울 자리를 좁히는 데만 쓴다. */
const OLD_ROAD = [
  [[320, 0], [395, 50], [440, 110], [478, 165], [540, 285], [590, 380], [640, 500], [685, 610], [740, 665], [820, 705], [880, 775], [930, 870], [943, 930], [930, 985], [890, 1030], [780, 1083], [690, 1113], [620, 1100], [545, 1080], [495, 1095], [450, 1130], [430, 1200], [412, 1333]],
  [[890, 1030], [930, 1030], [985, 980], [1020, 940], [1015, 910], [1000, 903], [992, 915], [1005, 935]],
  // 주차장 둘.
  [[455, 108], [470, 122], [486, 158]],
  [[492, 1082], [515, 1068], [552, 1076]],
].map((line) => line.map(([a, b]) => [-900 + a * 1.5, -1000 + b * 1.5]));

/** 붉은 흙의 가운데 색(선형): 볕 아래에서 실제 사진 속 흙(sRGB 203·133·93)처럼 보이게 하늘빛의 푸른 몫을 뺀 값. */
const SOIL = [0.42, 0.197, 0.108];
const TONE = { light: 1.2, color: 1.45 };
/** 코스에서 이보다 가까운 덤불은 옅게 한다(게임이 세운다). 먼 덤불은 그림에 그대로 남는다(m). */
const BARE = [330, 420];

/** 넓이로 평균해 h의 칸(0.5m)에 맞춘다(선형). */
function fit(photo, h) {
  const k = h.step / photo.step;
  const out = new Float32Array(h.w * h.h * 4);
  for (let j = 0; j < h.h; j++) for (let i = 0; i < h.w; i++) {
    const [x0, x1, y0, y1] = [i * k, (i + 1) * k, j * k, (j + 1) * k];
    const o = (j * h.w + i) * 4;
    let s = 0;
    for (let y = Math.floor(y0); y < Math.min(photo.h, Math.ceil(y1)); y++) for (let x = Math.floor(x0); x < Math.min(photo.w, Math.ceil(x1)); x++) {
      const a = (Math.min(x + 1, x1) - Math.max(x, x0)) * (Math.min(y + 1, y1) - Math.max(y, y0));
      const q = (y * photo.w + x) * 4;
      for (let c = 0; c < 4; c++) out[o + c] += LINEAR[photo.data[q + c]] * a;
      s += a;
    }
    for (let c = 0; c < 4; c++) out[o + c] /= s;
  }
  return out;
}

const lumOf = (rgb, k) => 0.2126 * rgb[k * 3] + 0.7152 * rgb[k * 3 + 1] + 0.0722 * rgb[k * 3 + 2];
const like = (h, data) => makeRaster(h.w, h.h, h.step, h.x0, h.z0, 1, data);

/** 선분까지의 거리. */
function toLine(x, z, [ax, az], [bx, bz]) {
  const [dx, dz] = [bx - ax, bz - az];
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

/** 사진(선형 rgb) → 햇빛과 그늘을 걷은 땅의 색. 돌려주는 것: 색 · 벽과 그늘 끝이라 못 쓰는 칸 · 그늘의 경계. */
function cleanse(h, px, sun) {
  const { w, h: rows } = h;
  const n = w * rows;
  let rgb = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) rgb[k * 3 + c] = px[k * 4 + c];
  const l = Float32Array.from({ length: n }, (_, k) => Math.log(lumOf(rgb, k) + 0.002));
  if (!sun) {
    // 촬영 때의 해: 음영과 밝기가 가장 잘 맞는 자리.
    const coarse = (r) => halve(halve(halve(r)));
    const [h4, l4] = [coarse(h), coarse(like(h, l))];
    let best = [-1, 0, 0];
    for (let az = 30; az <= 50; az += 2.5) for (let el = 32; el <= 48; el += 2) {
      const s = sunScore(h4, l4, az, el);
      if (s > best[0]) best = [s, az, el];
    }
    sun = best.slice(1);
  }
  const m = (v) => v / h.step; // m → 칸

  // 그늘: 이 사진의 그늘은 볕의 1할도 안 되게 어두워 흙의 색 차이(두세 배)와 헷갈리지 않는다 → 밝기로 가르고, 작은 것(덤불)은 뺀다.
  const mid = Float32Array.from(l.filter((_, k) => k % 37 === 0)).sort();
  const cut = mid[mid.length >> 1] + Math.log(0.3);
  const soft = blur(Float32Array.from(l, (v) => (v < cut ? 1 : 0)), w, rows, Math.max(0.6, m(0.8)));
  const shade = new Float32Array(n);
  lumps(Uint8Array.from(soft, (v) => (v > 0.5 ? 1 : 0)), w, rows, (cells) => {
    if (cells.length > m(10) * m(10)) for (const k of cells) shade[k] = 1;
  });
  const lit = new Uint8Array(n);
  lumps(Uint8Array.from(shade, (v) => (v ? 0 : 1)), w, rows, (cells) => {
    if (cells.length > m(7) * m(7)) for (const k of cells) lit[k] = 1;
  });
  for (let k = 0; k < n; k++) shade[k] = lit[k] ? 0 : 1;
  const rim = blur(shade, w, rows, Math.max(0.5, m(0.6)));
  const calm = blur(h.data, w, rows, Math.max(0.6, m(0.75)));
  const d = direction(sun[0], sun[1]);
  const facing = new Float32Array(n).fill(1);
  const bad = new Uint8Array(n);
  for (let j = 1; j < rows - 1; j++) for (let i = 1; i < w - 1; i++) {
    const k = j * w + i;
    const gx = (calm[k + 1] - calm[k - 1]) / (2 * h.step);
    const gz = (calm[k + w] - calm[k - w]) / (2 * h.step);
    facing[k] = Math.max(0, (-gx * d[0] + d[1] - gz * d[2]) / Math.sqrt(gx * gx + 1 + gz * gz)) / d[1];
    // 벽은 위에서 찍은 한 칸이 늘어난 것이라 쓰지 않는다(절벽은 제 그림이 있다).
    if (Math.hypot(gx, gz) > 1.15) bad[k] = 1;
  }
  const ratio = shadeRatio(rgb, rim, w, rows, Math.max(2, m(4)));
  rgb = unlight(rgb, rim, facing, ratio);
  // 벽과 그늘 끝에 붙은 너무 밝은 칸(빛 셈이 어긋난 자리)은 버린다.
  const wide = dilate(bad, w, rows, Math.ceil(m(4.5)));
  const bright = Math.exp(mid[mid.length >> 1]) * 1.55;
  for (let k = 0; k < n; k++) if (wide[k] && lumOf(rgb, k) > bright) bad[k] = 1;
  // 그늘 속에 든 작은 볕 자국은 그늘로 쳐서 밝히면 열 배로 튄다.
  const gap = dilate(Uint8Array.from(shade, (v, k) => (v && soft[k] < 0.5 ? 1 : 0)), w, rows, Math.ceil(m(0.9)));
  for (let k = 0; k < n; k++) if (gap[k]) bad[k] = 1;
  rgb = level(rgb, rim, dilate(bad, w, rows, 1), w, rows, m(18), 0.85);
  rgb = quiet(rgb, rim, w, rows, Math.max(1, m(2.2)));
  rgb = tame(rgb, w, rows, m(14), 1.45);
  console.log(`촬영 때의 해 방위 ${sun[0]}° 고도 ${sun[1]}° · 그늘/볕 ${ratio.map((v) => v.toFixed(3)).join(' ')}`);
  return { rgb, bad, rim, sun };
}

const bytesOf = (rgb) => {
  const out = new Uint8Array(new SharedArrayBuffer(rgb.length));
  for (let k = 0; k < rgb.length; k++) out[k] = toSrgb(rgb[k]);
  return out;
};

export async function soil() {
  const h = loadRaster('rock05');
  const { w, h: rows } = h;
  const n = w * rows;
  const px = fit(await naip('near'), h);
  const { rgb, bad: steep, rim } = cleanse(h, px);

  // 덤불: 둘레의 흙보다 뚜렷이 어두운 점.
  const lum = Float32Array.from({ length: n }, (_, k) => lumOf(rgb, k));
  const edge = dilate(Uint8Array.from(rim, (v) => (v > 0.03 && v < 0.97 ? 1 : 0)), w, rows, 1);
  const local = blur(lum, w, rows, 11);
  const dark = Uint8Array.from(lum, (v, k) => (v < 0.72 * local[k] && !steep[k] && !edge[k] ? 1 : 0));
  const plants = lumps(dark, w, rows, (cells) => {
    if (cells.length < 3 || cells.length > 260) return undefined;
    let [x, z, g, a] = [0, 0, 0, 0];
    for (const k of cells) {
      x += k % w;
      z += Math.floor(k / w);
      const [r, ir] = [px[k * 4], px[k * 4 + 3]];
      g += (ir - r) / (ir + r + 1e-4);
      a++;
    }
    return [h.x0 + (x / a) * h.step, h.z0 + (z / a) * h.step, Math.sqrt((a * h.step * h.step) / Math.PI), g / a];
  });
  writeFileSync(join(WORK, 'plants.f32'), new Uint8Array(Float32Array.from(plants.flat()).buffer));

  // 옛 도로: 짚은 줄 둘레의 잿빛.
  const road = new Uint8Array(n);
  for (const path of OLD_ROAD) for (let s = 0; s + 1 < path.length; s++) {
    const [a, b] = [path[s], path[s + 1]];
    const at = (v, o) => Math.round((v - o) / h.step);
    for (let j = Math.max(0, at(Math.min(a[1], b[1]) - 17, h.z0)); j <= Math.min(rows - 1, at(Math.max(a[1], b[1]) + 17, h.z0)); j++) for (let i = Math.max(0, at(Math.min(a[0], b[0]) - 17, h.x0)); i <= Math.min(w - 1, at(Math.max(a[0], b[0]) + 17, h.x0)); i++) {
      const k = j * w + i;
      if (rgb[k * 3] / rgb[k * 3 + 2] < 1.62 && toLine(h.x0 + i * h.step, h.z0 + j * h.step, a, b) < 15) road[k] = 1;
    }
  }
  const lane = blur(road, w, rows, 2.5);
  const old = dilate(Uint8Array.from(lane, (v) => (v > 0.45 ? 1 : 0)), w, rows, 4);

  // 코스에서 먼 덤불은 남긴다.
  const spots = await course();
  const far = new Float32Array(Math.ceil(w / 16) * Math.ceil(rows / 16));
  const fw = Math.ceil(w / 16);
  for (let q = 0; q < far.length; q++) {
    const x = h.x0 + ((q % fw) * 16 + 8) * h.step;
    const z = h.z0 + (Math.floor(q / fw) * 16 + 8) * h.step;
    let b = Infinity;
    for (let i = 0; i < spots.length; i += 8) b = Math.min(b, (spots[i].x - x) ** 2 + (spots[i].z - z) ** 2);
    far[q] = Math.sqrt(b);
  }
  const away = (k) => {
    const i = k % w;
    return far[(((k - i) / w) >> 4) * fw + (i >> 4)];
  };
  const bush = dilate(dark, w, rows, 1);
  const hole = Uint8Array.from(bush, (v, k) => (steep[k] || old[k] || edge[k] || v ? 1 : 0));
  const clean = patchHoles(rgb, hole, w, rows, 9);
  // 덤불 자리의 어두운 점은 옅게 남긴다: 가까이는 그 위에 게임의 덤불이 서고(발밑의 그늘이 된다), 멀리는 그대로 덤불로 보인다.
  for (let k = 0; k < n; k++) {
    if (!bush[k] || steep[k] || old[k] || edge[k]) continue;
    const keep = Math.min(1, Math.max(0.42, 0.42 + ((away(k) - BARE[0]) / (BARE[1] - BARE[0])) * 0.58));
    for (let c = 0; c < 3; c++) clean[k * 3 + c] += (rgb[k * 3 + c] - clean[k * 3 + c]) * keep;
  }
  const out = bytesOf(tone(clean, SOIL, TONE));
  const done = makeRaster(w, rows, h.step, h.x0, h.z0, 3, out);
  layBeds(done);
  saveRaster('soil05', done);
  console.log(`덤불 ${plants.length}그루 · 메운 자리 ${((hole.reduce((a, v) => a + v, 0) / n) * 100).toFixed(0)}%`);
  await sharp(Buffer.from(out), { raw: { width: w, height: rows, channels: 3 } }).resize(1300).jpeg({ quality: 88 }).toFile(join(WORK, 'soil_preview.jpg'));
}

/** 얇은 층이 드러나는 비탈: 층마다의 색과 줄을 땅에도 잇는다. 그 아래 돌비탈은 위에서 굴러 내린 흙이라 더 붉다. */
function layBeds(r) {
  const h = loadRaster('graded05');
  const contact = loadRaster('contact');
  const calm = halve(h);
  const tone = [0, 0, 0];
  for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) {
    const k = j * r.w + i;
    const x = r.x0 + i * r.step;
    const z = r.z0 + j * r.step;
    const rel = h.data[k] - sample(contact, x, z);
    if (rel > 4 || rel < -70) continue;
    const [gx, gz] = slopeAt(calm, x, z, 2);
    const slope = Math.hypot(gx, gz);
    const red = Math.min(1, Math.max(0, (slope - 0.1) / 0.25)) * Math.min(1, (rel + 70) / 30);
    const bed = bareAt(x, z, rel) * Math.min(1, Math.max(0, (slope - 0.16) / 0.3));
    if (red <= 0 && bed <= 0) continue;
    const line = bed > 0 ? bedPaint(alongOf(x, z), rel + foldOf(x, z), r.step, tone) : 1;
    for (let c = 0; c < 3; c++) {
      let v = LINEAR[r.data[k * 3 + c]] * (1 - red * [0.05, 0.2, 0.28][c]);
      v += (tone[c] - v) * bed * 0.55;
      r.data[k * 3 + c] = toSrgb(v * (1 + (line - 1) * bed * 0.9));
    }
  }
}

/** 먼 땅의 색(soilFar, 4m): 덤불과 길은 한 칸보다 작아 그대로 둔다. */
export async function soilFar() {
  const land = loadRaster('land4');
  const photo = await naip('far');
  const px = new Float32Array(photo.w * photo.h * 4);
  for (let k = 0; k < px.length; k++) px[k] = LINEAR[photo.data[k]];
  const { rgb, bad } = cleanse(land, px);
  const out = bytesOf(tone(patchHoles(rgb, bad, land.w, land.h, 5), SOIL, TONE));
  saveRaster('soilFar', makeRaster(land.w, land.h, land.step, land.x0, land.z0, 3, out));
  await sharp(Buffer.from(out), { raw: { width: land.w, height: land.h, channels: 3 } }).resize(1300).jpeg({ quality: 88 }).toFile(join(WORK, 'soilfar_preview.jpg'));
}

/** 이어진 덩어리마다 use(칸 번호들) — 돌려준 것이 있으면 모은다. */
export function lumps(mask, w, h, use) {
  const seen = new Uint8Array(mask.length);
  const out = [];
  const stack = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    const cells = [];
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const c = stack.pop();
      cells.push(c);
      const i = c % w;
      const j = (c - i) / w;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [x, y] = [i + a, j + b];
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const q = y * w + x;
        if (!mask[q] || seen[q]) continue;
        seen[q] = 1;
        stack.push(q);
      }
    }
    const v = use(cells);
    if (v) out.push(v);
  }
  return out;
}
