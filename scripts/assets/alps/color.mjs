// 산의 색: 세 해 항공사진에서 햇빛·그늘을 걷어 낸 반사율(계산은 bake/albedo.ts). 단계마다 work/에 남긴다.
//   sun    — 비행 줄(500m 띠)마다 촬영 때 해 방향 → suns.json
//   shade  — 해마다 2m 그늘 정도(shade_<해>) · 하늘이 보이는 정도 8m(sky8)
//   canopy — 골짜기의 나무 높이(canopy)
//   albedo — 그늘 배율 재기(shadefit.json) → 반사율 2m 전체(albedo2) · 가까운 칸 0.25m · 그 밖 0.5m(albedo_<칸>)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanTint, evalCurve, fitShade, hazeByHeight, litLight, luminance as lum, mergeWeights, paintForest, photoShade, shadeMask, unlight } from '../../../src/render/track/scenery/alpine/bake/albedo.ts';
import { blur } from '../../../src/render/track/scenery/land/bake/blur.ts';
import { direction, shadowLine, skyShare, sunlit, sunScore } from '../../../src/render/track/scenery/land/bake/light.ts';
import { halve, sample } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { AREA, files, YEARS } from './fetch.mjs';
import { loadRaster, readTile, saveRaster, sharedRaster, WORK } from './store.mjs';
import { parallel } from '../land/workers.mjs';

const ME = import.meta.url;
const BAND = 500; // 비행 줄을 나누는 띠(m)
/** 사진 값 → 선형(사진의 톤 곡선은 모른다 — sRGB로 보고 남는 차이는 그늘 배율의 기울기가 받는다). */
export const LIN = Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
export const toSrgb = (l) => (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);

export const share = (r) => {
  if (r.data.buffer instanceof SharedArrayBuffer) return r;
  const s = sharedRaster(r.w, r.h, r.step, r.x0, r.z0, r.ch, r.data instanceof Uint8Array ? 'u8' : 'f32');
  s.data.set(r.data);
  return s;
};

/** 격자에서 네모만 떼어 낸다(칸 단위, 밖은 잘라 낸다). */
export function crop(r, i0, j0, i1, j1) {
  i0 = Math.max(0, i0);
  j0 = Math.max(0, j0);
  i1 = Math.min(r.w, i1);
  j1 = Math.min(r.h, j1);
  const w = i1 - i0;
  const h = j1 - j0;
  const data = new r.data.constructor(w * h * r.ch);
  for (let j = 0; j < h; j++) data.set(r.data.subarray(((j + j0) * r.w + i0) * r.ch, ((j + j0) * r.w + i1) * r.ch), j * w * r.ch);
  return { ...r, w, h, x0: r.x0 + i0 * r.step, z0: r.z0 + j0 * r.step, data };
}

/** 해마다 2m 사진 한 장(photo2_<해>, 없는 칸은 0). */
export async function photos() {
  const cols = AREA.e1 - AREA.e0 + 1;
  const h = loadRaster('h4');
  await Promise.all(YEARS.map(async (y) => {
    const r = sharedRaster(cols * 500, cols * 500, 2, h.x0 - 1, h.z0 - 1, 3, 'u8');
    const jobs = [];
    for (let e = AREA.e0; e <= AREA.e1; e++) for (let n = AREA.n0; n <= AREA.n1; n++) jobs.push([e, n]);
    await Promise.all(jobs.map(async ([e, n]) => {
      const f = files.p2(y, `${e}_${n}`);
      if (!existsSync(f)) return;
      const t = await readTile(f, `${e}_${n}`);
      for (let j = 0; j < 500; j++) r.data.set(t.data.subarray(j * 1500, (j + 1) * 1500), (((AREA.n1 - n) * 500 + j) * r.w + (e - AREA.e0) * 500) * 3);
    }));
    saveRaster(`photo2_${y}`, r);
  }));
}

// ── 해 ──────────────────────────────────────────────────────────────────────

/** 산이 많은 구역(동서)만 본다. */
const SUN_X = [-7000, 6000];

export function sunJob({ y, row }, { h8, h16, logs }) {
  const run = (h, photo, guesses) => {
    const j0 = Math.round((row * BAND) / h.step);
    const j1 = Math.round(((row + 1) * BAND) / h.step);
    const i0 = Math.round((SUN_X[0] - h.x0) / h.step);
    const i1 = Math.round((SUN_X[1] - h.x0) / h.step);
    const m = Math.round(2800 / h.step);
    const p = crop(photo, i0, j0, i1, j1);
    const g = crop(h, i0 - m, j0 - m, i1 + m, j1 + m);
    let best = { c: -2 };
    for (const [az, el] of guesses(best)) {
      const c = sunScore(g, p, az, el);
      if (c > best.c) best = { az, el, c };
    }
    return best;
  };
  const coarse = [];
  for (let az = -60; az <= 100; az += 10) for (let el = 25; el <= 63; el += 7.5) coarse.push([az, el]);
  let best = run(h16, logs[y].l16, () => coarse);
  for (const s of [4, 2, 1]) {
    const { az, el } = best;
    const near = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) near.push([az + a * s, el + b * s]);
    best = run(s > 2 ? h16 : h8, s > 2 ? logs[y].l16 : logs[y].l8, () => near);
  }
  return best;
}

export async function sun() {
  const h8 = share(halve(loadRaster('h4')));
  const h16 = share(halve(h8));
  const logs = {};
  for (const y of YEARS) {
    const p = halve(halve(loadRaster(`photo2_${y}`)));
    const l8 = sharedRaster(p.w, p.h, p.step, p.x0, p.z0);
    for (let k = 0; k < l8.data.length; k++) {
      const v = lum(LIN[p.data[k * 3]], LIN[p.data[k * 3 + 1]], LIN[p.data[k * 3 + 2]]);
      l8.data[k] = v > 0 ? Math.log(v + 0.003) : NaN;
    }
    logs[y] = { l8, l16: share(halve(l8)) };
  }
  const rows = Math.floor((h8.h * h8.step) / BAND);
  const jobs = YEARS.flatMap((y) => Array.from({ length: rows - 4 }, (_, k) => ({ y, row: k + 2 })));
  const res = await parallel(ME, 'sunJob', jobs, { h8, h16, logs });
  const suns = Object.fromEntries(YEARS.map((y) => [y, new Array(rows).fill(null)]));
  jobs.forEach((j, k) => (suns[j.y][j.row] = res[k]));
  // 맞지 않은 띠(산이 적어 상관이 낮은 곳)는 가장 가까운 맞은 띠를 따른다.
  for (const y of YEARS) {
    const ok = suns[y].map((s, k) => (s && s.c > 0.62 ? k : -1)).filter((k) => k >= 0);
    suns[y] = suns[y].map((s, k) => {
      const q = ok.reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a));
      return { az: suns[y][q].az, el: suns[y][q].el, c: s?.c ?? 0 };
    });
    console.log(y, suns[y].map((s, k) => `${k}:${s.az}/${s.el}(${s.c.toFixed(2)})`).join(' '));
  }
  writeFileSync(join(WORK, 'suns.json'), JSON.stringify(suns));
}

// ── 그늘 정도 ───────────────────────────────────────────────────────────────

/** 해 자리·높이의 오차(라디안) — 그늘을 드리운 능선까지의 거리에 비례해 경계를 못 믿는 폭. */
const EDGE_ERROR = 0.03;

export function shadeJob({ y, row }, { h2, photos: ps, suns, outs }) {
  const { az, el } = suns[y][row];
  const s = h2.step;
  const j0 = Math.round((row * BAND) / s);
  const n = Math.round(BAND / s);
  const halo = Math.round(120 / s);
  const m = Math.round(3000 / s);
  const d = direction(az, el);
  const top = d[2] < 0 ? m : halo;
  const bottom = d[2] > 0 ? m : halo;
  const g = crop(h2, 0, j0 - top, h2.w, j0 + n + bottom);
  const { line, away } = shadowLine(g, az, el);
  const from = Math.round((g.z0 - h2.z0) / s);
  const a = Math.max(0, j0 - halo);
  const b = Math.min(h2.h, j0 + n + halo);
  const w = h2.w;
  const rows = b - a;
  const mk = () => ({ w, h: rows, ch: 1, step: s, x0: h2.x0, z0: h2.z0 + a * s, data: new Float32Array(w * rows) });
  const geo = mk();
  const band = mk();
  const log = mk();
  const P = ps[y].data;
  const clash = new Float32Array(w * rows);
  const sure = new Int8Array(w * rows);
  for (let j = 0; j < rows; j++) {
    const jj = Math.min(h2.h - 2, Math.max(1, j + a));
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const q = (j + a - from) * w + i;
      const H = g.data[q];
      const v = sunlit(H, line.data[q], away.data[q]);
      const ii = Math.min(w - 2, Math.max(1, i));
      const c = jj * w + ii;
      const dx = (h2.data[c + 1] - h2.data[c - 1]) / (2 * s);
      const dz = (h2.data[c + w] - h2.data[c - w]) / (2 * s);
      const ndl = (-dx * d[0] + d[1] - dz * d[2]) / Math.hypot(dx, 1, dz);
      const face = Math.min(1, Math.max(0, ndl / 0.08));
      geo.data[k] = 1 - v * face;
      const edge = Math.max(4, away.data[q] * EDGE_ERROR);
      band.data[k] = Math.abs(H - line.data[q]) < edge * d[1] || (ndl > -0.12 && ndl < 0.2 && v > 0) ? 1 : 0;
      const p = ((j + a) * w + i) * 3;
      const L = lum(LIN[P[p]], LIN[P[p + 1]], LIN[P[p + 2]]);
      log.data[k] = L > 0 ? Math.log(L + 0.002) : NaN;
      sure[k] = L > 0 ? photoShade(LIN[P[p]], LIN[P[p + 1]], LIN[P[p + 2]]) : -1;
      if (sure[k] >= 0 && Math.abs(geo.data[k] - sure[k]) > 0.5) clash[k] = 1;
    }
  }
  // 사진이 계산과 넓게 어긋나는 곳(비행 줄이 바뀐 자리)은 계산을 믿지 않고 사진으로 가른다. 사진만으로 확실한 화소는 그대로 쓴다.
  const wide = blur(clash, w, rows, 12);
  for (let k = 0; k < w * rows; k++) {
    if (wide[k] > 0.08) band.data[k] = 1;
    if (sure[k] >= 0 && band.data[k]) {
      geo.data[k] = sure[k];
      band.data[k] = 0;
    }
  }
  const mask = shadeMask(log, geo, band, { reach: 70 });
  const O = outs[y];
  for (let j = j0; j < j0 + n && j < h2.h; j++) {
    for (let i = 0; i < w; i++) {
      const k = (j - a) * w + i;
      O.shade.data[j * w + i] = Math.round(mask.data[k] * 255);
      O.band.data[j * w + i] = band.data[k] * 255;
    }
  }
}

export function skyJob({ j0, j1 }, { h, sky }) {
  for (let j = j0; j < j1; j++) {
    for (let i = 0; i < sky.w; i++) {
      const x = sky.x0 + i * sky.step;
      const z = sky.z0 + j * sky.step;
      const e = sky.step;
      const dx = (sample(h, x + e, z) - sample(h, x - e, z)) / (2 * e);
      const dz = (sample(h, x, z + e) - sample(h, x, z - e)) / (2 * e);
      const l = Math.hypot(dx, 1, dz);
      sky.data[j * sky.w + i] = Math.round(255 * Math.min(1, skyShare(h, x, z, [-dx / l, 1 / l, -dz / l], { dirs: 16, reach: 2500, first: 8 })));
    }
  }
}

export async function shade() {
  const h2 = loadRaster('h2');
  const suns = JSON.parse(readFileSync(join(WORK, 'suns.json'), 'utf8'));
  const ps = Object.fromEntries(YEARS.map((y) => [y, loadRaster(`photo2_${y}`)]));
  const mk = () => sharedRaster(h2.w, h2.h, 2, h2.x0, h2.z0, 1, 'u8');
  const outs = Object.fromEntries(YEARS.map((y) => [y, { shade: mk(), band: mk() }]));
  const jobs = YEARS.flatMap((y) => suns[y].map((_, row) => ({ y, row })));
  const h4 = loadRaster('h4');
  const h8 = share(halve(h4));
  const sky = sharedRaster(h8.w, h8.h, 8, h8.x0, h8.z0, 1, 'u8');
  await parallel(ME, 'shadeJob', jobs, { h2, photos: ps, suns, outs }, 8);
  await parallel(ME, 'skyJob', Array.from({ length: Math.ceil(sky.h / 24) }, (_, k) => ({ j0: k * 24, j1: Math.min(sky.h, k * 24 + 24) })), { h: h8, sky });
  for (const y of YEARS) {
    saveRaster(`shade_${y}`, outs[y].shade);
    saveRaster(`band_${y}`, outs[y].band);
  }
  saveRaster('sky8', sky);
}

// ── 반사율 ──────────────────────────────────────────────────────────────────

const SKY_FLOOR = 0.25; // 하늘이 거의 안 보이는 골에서도 맞은편 땅에 튕긴 빛이 있다
export const ambient = (sky) => SKY_FLOOR + (1 - SKY_FLOOR) * sky;

const sampleInside = (r, x, z) => (x < r.x0 || z < r.z0 || x > r.x0 + (r.w - 1) * r.step || z > r.z0 + (r.h - 1) * r.step ? 0 : sample(r, x, z));

/** 골짜기(5 × 4km)의 나무 높이 1m(표면 높이 − 땅 높이, 0~60m → 0~240). */
export async function canopy() {
  const { x0, x1, z0, z1 } = files.surfaceArea();
  const h2 = loadRaster('h2');
  const r = sharedRaster((x1 - x0) * 1000, (z1 - z0) * 1000, 1, 0, 0, 1, 'u8');
  await Promise.all(files.surfaceTiles().map(async ({ tile, i, j }) => {
    const [s, g] = await Promise.all([readTile(files.surface(tile), tile, 2), existsSync(files.h05(tile)) ? readTile(files.h05(tile), tile, 2) : null]);
    if (i === 0 && j === 0) {
      r.x0 = s.x0;
      r.z0 = s.z0;
    }
    for (let b = 0; b < 1000; b++) {
      for (let a = 0; a < 1000; a++) {
        const y = g ? g.data[b * 1000 + a] : sample(h2, s.x0 + a, s.z0 + b) + 1240;
        r.data[(j * 1000 + b) * r.w + i * 1000 + a] = Math.min(240, Math.max(0, (s.data[b * 1000 + a] - y) * 4));
      }
    }
  }));
  saveRaster('canopy', r);
}

/** 한 네모를 되찾는다: 사진(해마다 같은 격자) → 반사율 sRGB 세 채널 + 믿음. */
export function recover({ w, h, step, x0, z0, photo, height, slopeStep, shades, bands, sky, suns, fits, floor, canopy, z2row }) {
  const out = new Uint8Array(w * h * 3);
  const vals = YEARS.map(() => 0);
  const trust = YEARS.map(() => 0);
  const wts = YEARS.map(() => 0);
  const rgb = YEARS.map(() => [0, 0, 0]);
  const raw = [0, 0, 0];
  const light = [0, 0, 0];
  const mix = [0, 0, 0];
  for (let j = 0; j < h; j++) {
    const z = z0 + j * step;
    const dirs = YEARS.map((y) => {
      const s = suns[y][z2row(z)];
      return direction(s.az, s.el);
    });
    for (let i = 0; i < w; i++) {
      const x = x0 + i * step;
      const e = slopeStep;
      const dx = (sample(height, x + e, z) - sample(height, x - e, z)) / (2 * e);
      const dz = (sample(height, x, z + e) - sample(height, x, z - e)) / (2 * e);
      const l = Math.sqrt(dx * dx + 1 + dz * dz);
      const amb = ambient(sample(sky, x, z) / 255);
      const y = sample(height, x, z);
      for (let q = 0; q < YEARS.length; q++) {
        const p = photo[q];
        const k = (j * w + i) * 3;
        const r = p[k];
        const g = p[k + 1];
        const b = p[k + 2];
        if (r + g + b === 0) {
          trust[q] = 0;
          vals[q] = 1e-3;
          continue;
        }
        const m = sample(shades[q], x, z) / 255;
        const d = dirs[q];
        const ndl = (-dx * d[0] + d[1] - dz * d[2]) / l;
        for (let c = 0; c < 3; c++) {
          raw[c] = Math.max(1e-4, LIN[p[k + c]] - hazeAt(floor[YEARS[q]][c], y));
          light[c] = litLight(ndl, amb, c);
        }
        const t = unlight(raw, m, light, amb, fits[YEARS[q]], rgb[q]);
        vals[q] = lum(rgb[q][0], rgb[q][1], rgb[q][2]);
        trust[q] = t * (1 - 0.8 * (sample(bands[q], x, z) / 255));
      }
      mergeWeights(vals, trust, wts);
      for (let c = 0; c < 3; c++) {
        mix[c] = 0;
        for (let q = 0; q < YEARS.length; q++) mix[c] += wts[q] * rgb[q][c];
      }
      cleanTint(mix);
      if (canopy) paintForest(mix, sampleInside(canopy, x, z) / 4);
      for (let c = 0; c < 3; c++) out[(j * w + i) * 3 + c] = Math.min(255, Math.max(0, Math.round(255 * toSrgb(Math.min(1, mix[c])))));
    }
  }
  return out;
}

const z2row = (h) => (z) => Math.min(Math.floor((h.h * h.step) / BAND) - 1, Math.max(0, Math.floor((z - h.z0 + h.step / 2) / BAND)));

export function albedo2Job({ j0, j1 }, s) {
  const { h2, photos: ps, out } = s;
  const w = h2.w;
  const a = recover({
    w, h: j1 - j0, step: 2, x0: h2.x0, z0: h2.z0 + j0 * 2, photo: YEARS.map((y) => ps[y].data.subarray(j0 * w * 3, j1 * w * 3)), height: h2, slopeStep: 2,
    shades: YEARS.map((y) => s.shades[y]), bands: YEARS.map((y) => s.bands[y]), sky: s.sky, suns: s.suns, fits: s.fits, floor: s.floor, canopy: s.canopy, z2row: z2row(h2),
  });
  out.data.set(a, j0 * w * 3);
}

export async function albedoTileJob({ tile, scale }, s) {
  const [height, ...photo] = await Promise.all([readTile(files.h05(tile), tile), ...YEARS.map((y) => (existsSync(files.p025(y, tile)) ? readTile(files.p025(y, tile), tile, scale) : null))]);
  for (let k = 0; k < height.data.length; k++) height.data[k] -= 1240;
  const p = photo.find(Boolean);
  const data = recover({
    w: p.w, h: p.h, step: p.step, x0: p.x0, z0: p.z0, photo: photo.map((q) => q?.data ?? new Uint8Array(p.w * p.h * 3)), height, slopeStep: 1.5,
    shades: YEARS.map((y) => s.shades[y]), bands: YEARS.map((y) => s.bands[y]), sky: s.sky, suns: s.suns, fits: s.fits, floor: s.floor, canopy: s.canopy, z2row: z2row(s.h2),
  });
  saveRaster(`albedo_${tile}`, { w: p.w, h: p.h, ch: 3, step: p.step, x0: p.x0, z0: p.z0, data });
}

const HAZE = { y0: -400, step: 250, bins: 14 };
/** 해발(월드 y) → 공기빛 표의 자리. */
const hazeAt = (table, y) => {
  const t = Math.min(HAZE.bins - 1.001, Math.max(0, (y - HAZE.y0) / HAZE.step));
  const k = Math.floor(t);
  return table[k] + (table[k + 1] - table[k]) * (t - k);
};

/** 해·채널마다 사진에 깔린 공기빛(선형, 해발 표). */
export function floors({ h2, photos: ps, shades, bands }) {
  return Object.fromEntries(YEARS.map((y) => {
    const at = [];
    const v = [[], [], []];
    for (let k = 3; k < h2.w * h2.h; k += 61) {
      if (shades[y].data[k] < 253 || bands[y].data[k] || ps[y].data[k * 3 + 1] === 0) continue;
      at.push(h2.data[k]);
      for (let c = 0; c < 3; c++) v[c].push(LIN[ps[y].data[k * 3 + c]]);
    }
    return [y, v.map((q) => hazeByHeight(at, q, HAZE))];
  }));
}

/** 같은 땅이 한 해는 확실한 그늘, 다른 해는 확실한 볕인 화소 짝: 그 해 그늘 사진(선형 RGB) · 다른 해에서 되찾은 반사율 × 하늘빛. */
export function pairs({ h2, photos: ps, shades, bands, sky, suns, floor }) {
  const row = z2row(h2);
  const xs = Object.fromEntries(YEARS.map((y) => [y, []]));
  const ys = Object.fromEntries(YEARS.map((y) => [y, []]));
  const w = h2.w;
  for (let j = 1500; j < 8000; j += 5) {
    const z = h2.z0 + j * 2;
    const dirs = Object.fromEntries(YEARS.map((y) => [y, direction(suns[y][row(z)].az, suns[y][row(z)].el)]));
    for (let i = 1200; i < 7500; i += 5) {
      const k = j * w + i;
      const dark = YEARS.filter((y) => shades[y].data[k] > 252 && !bands[y].data[k]);
      const lit = YEARS.filter((y) => shades[y].data[k] < 3 && !bands[y].data[k]);
      if (dark.length === 0 || lit.length === 0) continue;
      const dx = (h2.data[k + 1] - h2.data[k - 1]) / 4;
      const dz = (h2.data[k + w] - h2.data[k - w]) / 4;
      const l = Math.hypot(dx, 1, dz);
      const amb = ambient(sample(sky, h2.x0 + i * 2, z) / 255);
      for (const b of lit) {
        const d = dirs[b];
        const ndl = (-dx * d[0] + d[1] - dz * d[2]) / l;
        if (ndl < 0.35) continue;
        const pb = ps[b].data;
        if (pb[k * 3 + 1] === 0 || photoShade(LIN[pb[k * 3]], LIN[pb[k * 3 + 1]], LIN[pb[k * 3 + 2]]) === 1) continue;
        for (const a of dark) {
          const pa = ps[a].data;
          if (pa[k * 3 + 1] === 0 || photoShade(LIN[pa[k * 3]], LIN[pa[k * 3 + 1]], LIN[pa[k * 3 + 2]]) === 0) continue;
          for (let c = 0; c < 3; c++) {
            xs[a].push(Math.max(1e-4, LIN[pa[k * 3 + c]] - hazeAt(floor[a][c], h2.data[k])));
            ys[a].push((Math.max(1e-4, LIN[pb[k * 3 + c]] - hazeAt(floor[b][c], h2.data[k])) / litLight(ndl, amb, c)) * amb);
          }
        }
      }
    }
  }
  return { xs, ys };
}

export function fits(s) {
  const { xs, ys } = pairs(s);
  const out = {};
  for (const y of YEARS) {
    const f = (out[y] = fitShade(xs[y], ys[y]));
    const gain = [0.002, 0.008, 0.02, 0.05, 0.2].map((v) => `${v}→×${(Math.exp(evalCurve(f.curve, Math.log(v))) / v).toFixed(1)}`).join(' ');
    console.log(y, `짝 ${xs[y].length / 3}개 · 밝기 ${gain} · 색(어두움·밝음) ${[0, -1].map((q) => f.gain.map((g) => Math.exp(g.y.at(q)).toFixed(2)).join('/')).join(' · ')}`);
  }
  return out;
}

export async function albedo(only) {
  let t0 = Date.now();
  const lap = (what) => {
    console.log(`  ${what} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    t0 = Date.now();
  };
  const load = (n) => Object.fromEntries(YEARS.map((y) => [y, loadRaster(`${n}_${y}`)]));
  const s = { h2: loadRaster('h2'), photos: load('photo2'), shades: load('shade'), bands: load('band'), sky: loadRaster('sky8'), suns: JSON.parse(readFileSync(join(WORK, 'suns.json'), 'utf8')) };
  s.canopy = loadRaster('canopy');
  lap('읽기');
  s.floor = floors(s);
  console.log('공기빛', Object.entries(s.floor).map(([y, f]) => `${y} ${[1, 4, 8, 12].map((k) => f.map((t) => (t[k] * 1000).toFixed(1)).join('/')).join(' ')}`).join(' · '));
  s.fits = fits(s);
  lap('배율');
  writeFileSync(join(WORK, 'shadefit.json'), JSON.stringify(s.fits));
  const { tiles } = JSON.parse(readFileSync(join(WORK, 'view.json'), 'utf8'));
  const photo = tiles.filter((t) => t.photo && (!only || only.includes(t.tile)));
  s.out = sharedRaster(s.h2.w, s.h2.h, 2, s.h2.x0, s.h2.z0, 3, 'u8');
  await parallel(ME, 'albedo2Job', Array.from({ length: 95 }, (_, k) => ({ j0: k * 100, j1: k * 100 + 100 })), s);
  saveRaster('albedo2', s.out);
  lap('2m 전체');
  await parallel(ME, 'albedoTileJob', photo.map((t) => ({ tile: t.tile, scale: t.share > 0.03 ? 1 : 2 })), s, 12);
  lap(`자세한 칸 ${photo.length}개`);
}
