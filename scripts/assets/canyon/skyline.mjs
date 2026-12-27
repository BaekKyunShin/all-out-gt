// 먼 산.  skyline — 남동쪽 38km의 라살 산맥을 코스 가운데에서 본 띠로 굽는다 → public/assets/canyon/skyline.webp(위 = 색, 아래 = 볕: R 낮, G 노을, B 하늘) · src/data/canyonSkyline.json(방위·앙각의 범위와 능선)
//   모양은 3DEP 지형(60m), 색은 NAIP 항공사진에 봄눈을 얹은 것. 볕은 이 서킷의 해 자리(src/data/tracks/canyon.ts)로 셈하므로 해를 옮기면 다시 굽는다. 원리는 bake/skyline.ts.
import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { panorama } from '../../../src/render/track/scenery/canyon/bake/skyline.ts';
import { noise2 } from '../../../src/render/track/scenery/canyon/bake/strata.ts';
import { OUT, ROOT } from '../lib.mjs';
import { dem, naip } from './fetch.mjs';
import { canyonDef, course, game } from './grade.mjs';
import { LINEAR, toSrgb } from './ground.mjs';

/** 방위(0° = 남, 90° = 동)와 앙각의 범위(도), 그림의 크기(칸)와 능선의 마디 수. */
const VIEW = { from: 10, to: 118, low: -0.7, high: 4.1, columns: 2560, rows: 176, near: 9000, ridge: 1280 };
/** 양 끝은 코스 둘레의 땅에 가려지는 곳이다. 그래도 끝이 칼로 자른 듯 드러나지 않게 이만큼(도)에 걸쳐 낮춘다. */
const TAPER = 5;
/** 게임의 높이 0 = 해발 1,320m. */
const SEA = 1320;

/** 이 자리에서 해가 앞산에 가리지 않는가. */
function sunny(h, i, j, dir) {
  const { data, w, step } = h;
  let y = data[j * w + i] + 25;
  const run = Math.hypot(dir[0], dir[2]);
  for (let t = 1.5; t < 260; t += 1) {
    const x = Math.round(i + (dir[0] / run) * t);
    const z = Math.round(j + (dir[2] / run) * t);
    if (x < 0 || z < 0 || x >= w || z >= h.h) return 1;
    if (data[z * w + x] > y + (dir[1] / run) * t * step) return 0;
  }
  return 1;
}

export async function skyline() {
  const [h, photo, def, road, { resolveConditions }] = await Promise.all([dem('laSal'), naip('laSal'), canyonDef(), course(), game('src/data/conditions.ts')]);
  for (let k = 0; k < h.data.length; k++) h.data[k] -= SEA;
  const mid = (c) => road.reduce((a, p) => a + p[c], 0) / road.length;
  const eye = { x: mid('x'), y: mid('y') + 2, z: mid('z') };
  const p = panorama(h, eye, VIEW);
  const suns = ['day', 'sunset'].map((t) => {
    const c = resolveConditions(t, 'clear', def.look);
    const [a, e] = [(c.sunAzimuthDeg * Math.PI) / 180, (c.sunElevationDeg * Math.PI) / 180];
    return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
  });
  const { columns: W, rows: H } = VIEW;
  const out = Buffer.alloc(W * H * 2 * 3);
  const smooth = (a, b, v) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const cache = new Map();
  const look = (k) => {
    if (cache.has(k)) return cache.get(k);
    const i = k % h.w;
    const j = (k - i) / h.w;
    const at = (a, b) => h.data[Math.min(h.h - 1, Math.max(0, j + b)) * h.w + Math.min(h.w - 1, Math.max(0, i + a))];
    const gx = (at(1, 0) - at(-1, 0)) / (2 * h.step);
    const gz = (at(0, 1) - at(0, -1)) / (2 * h.step);
    const l = Math.hypot(gx, 1, gz);
    const n = [-gx / l, 1 / l, -gz / l];
    const y = h.data[k] + SEA;
    // 봄눈: 북쪽 비탈은 낮은 데까지 남고, 가파른 바위와 숲에는 덜 남는다.
    const ragged = 260 * noise2(i / 9, j / 9, 301) + 120 * noise2(i / 3, j / 3, 302);
    const snow = smooth(2780, 3230, y + ragged - 340 * n[2]) * (1 - 0.55 * smooth(0.75, 1.3, Math.hypot(gx, gz)));
    const q = k * 4;
    const green = photo.data[q + 1] > photo.data[q] ? 1 : 0;
    const rgb = [0, 1, 2].map((c) => {
      const base = LINEAR[photo.data[q + c]] * (y > 2300 ? 0.72 - 0.12 * green : 0.85);
      return base + ([0.66, 0.68, 0.72][c] - base) * snow * (y < 3150 ? 0.72 : 1);
    });
    const light = suns.map((d) => Math.max(0, n[0] * d[0] + n[1] * d[1] + n[2] * d[2]) * sunny(h, i, j, d));
    const v = { rgb, light: [...light, 0.5 + 0.5 * n[1]] };
    cache.set(k, v);
    return v;
  };
  for (let x = 0; x < W; x++) {
    // 능선 위의 빈 칸은 바로 아래 색으로 채운다(능선에서 하늘색이 섞이지 않게).
    let last;
    for (let y = H - 1; y >= 0; y--) {
      const k = p.hit[y * W + x];
      if (k >= 0) last = look(k);
      if (!last) continue;
      for (let c = 0; c < 3; c++) {
        out[(y * W + x) * 3 + c] = toSrgb(last.rgb[c]);
        out[((H + y) * W + x) * 3 + c] = Math.round(255 * Math.min(1, last.light[c]));
      }
    }
  }
  const file = join(OUT, 'canyon', 'skyline.webp');
  // 60m 칸이 두세 화소로 보인다 → 계단만 풀릴 만큼 흐린다.
  await sharp(out, { raw: { width: W, height: H * 2, channels: 3 } }).blur(0.75).webp({ quality: 76, smartSubsample: true, effort: 6 }).toFile(file);
  // 능선: 마디마다 앙각(1/100도).
  const ridge = Array.from({ length: VIEW.ridge + 1 }, (_, k) => {
    const c = Math.min(W - 1, Math.max(0, (k / VIEW.ridge) * W - 0.5));
    const i = Math.floor(c);
    const f = c - i;
    const up = p.ridge[i] * (1 - f) + p.ridge[Math.min(W - 1, i + 1)] * f;
    const end = Math.min(1, (Math.min(k, VIEW.ridge - k) / VIEW.ridge) * ((VIEW.to - VIEW.from) / TAPER));
    return Math.round(100 * (VIEW.low + (up - VIEW.low) * end * end * (3 - 2 * end)));
  });
  const { from, to, low, high } = VIEW;
  writeFileSync(join(ROOT, 'src', 'data', 'canyonSkyline.json'), JSON.stringify({ from, to, low, high, suns: suns.map((d) => d.map((v) => Math.round(v * 1000) / 1000)), ridge }) + '\n');
  const top = Math.max(...ridge);
  console.log(`먼 산 ${W} × ${H * 2} · 가장 높은 능선 ${(top / 100).toFixed(2)}°(방위 ${(from + (ridge.indexOf(top) / VIEW.ridge) * (to - from)).toFixed(1)}°) · ${(statSync(file).size / 1024).toFixed(0)}KB`);
}
