// 코스와 땅: 도로에 맞춰 깎은 가까운 땅(1m) · 코스에서 보이는 곳.
//   heights — 산 전체 높이 2m(h2)·4m(h4)
//   carve — 코스 둘레 2,048m 네모의 높이 1m(near1)·깎은 깊이(cut1)·벽까지 거리(away1), 그리고 깎은 땅을 끼운 4m 전체(g4)
//   lit   — 시간대마다 산 그림자(해가 닿는 정도 lit_<시간대> 2m)
//   view  — 코스와 시네마틱 자리에서 본 화면 한 픽셀의 크기(need4)·화면 몫(share4) → 자세한 원본을 받을 칸(view.json)
//   view-air — 출발 전 영상의 카메라 길(TrackDef.introAerial)에서 본 화면 한 픽셀의 크기(air4). 길에서는 안 보이는 능선 뒤가 드러난다
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { runnerImport } from 'vite';
import { crag, reliefOf } from '../../../src/render/track/scenery/alpine/bake/crag.ts';
import { carve as carveRoad } from '../../../src/render/track/scenery/alpine/bake/carve.ts';
import { halve, sample } from '../../../src/render/track/scenery/alpine/bake/raster.ts';
import { shadowLine, sunlit } from '../../../src/render/track/scenery/alpine/bake/light.ts';
import { viewshed } from '../../../src/render/track/scenery/alpine/bake/viewshed.ts';
import { CACHE, download } from '../lib.mjs';
import { files, YEARS } from './fetch.mjs';
import { FAR, NEAR, PIXEL } from './plan.mjs';
import { loadRaster, mosaicHeight, readTile, saveRaster, sharedRaster, WORK } from './store.mjs';
import { parallel } from './workers.mjs';

const ME = import.meta.url;
const ROOT = process.cwd();

/** 게임 코드의 import에는 확장자가 없어 Node가 바로 못 읽는다 → Vite로 부른다. */
export const game = async (f) => (await runnerImport(join(ROOT, f), { root: ROOT, configFile: false, logLevel: 'error' })).module;

export const alpineDef = async () => (await game('src/data/tracks/alpine.ts')).ALPINE_CIRCUIT;

/** 시간대마다 게임의 해(달) 방위·고도(맑은 날) — 굽는 빛과 게임의 빛이 같은 데서 온다. */
export async function suns() {
  const [{ ALPINE_CIRCUIT }, { resolveConditions }] = await Promise.all([game('src/data/tracks/alpine.ts'), game('src/data/conditions.ts')]);
  return Object.fromEntries(['day', 'sunset', 'night'].map((t) => {
    const c = resolveConditions(t, 'clear', ALPINE_CIRCUIT.look);
    return [t, { az: c.sunAzimuthDeg, el: c.sunElevationDeg }];
  }));
}

/** 코스(1m마다). */
/** 출발 직선의 관중석·피트가 앉는 부지(벽 바깥으로 평평하게 고른다). */
export const alpineSite = async () => game('src/render/track/scenery/alpine/site.ts');

/** 코스 1m마다. left·right는 땅을 노면 높이로 고르는 데까지(벽 + 부지)다. */
export async function course() {
  const [{ ALPINE_CIRCUIT }, { buildTrack }, { padDepth }] = await Promise.all([game('src/data/tracks/alpine.ts'), game('src/sim/track/track.ts'), alpineSite()]);
  const t = buildTrack(ALPINE_CIRCUIT.layout);
  return Array.from({ length: t.count }, (_, i) => {
    const l = Math.hypot(t.lx[i], t.lz[i]);
    const s = ((i * t.spacing - ALPINE_CIRCUIT.startS + t.length * 1.5) % t.length) - t.length / 2;
    return { x: t.px[i], y: t.py[i], z: t.pz[i], lx: t.lx[i] / l, lz: t.lz[i] / l, slope: t.ly[i] / l, half: t.halfWidth[i], left: t.wallLeft[i] + padDepth(s, 1), right: t.wallRight[i] + padDepth(s, -1) };
  });
}

export async function heights() {
  const h2 = await mosaicHeight();
  saveRaster('h2', h2);
  saveRaster('h4', halve(h2));
}

/** 바위 벽 스캔(결 텍스처와 같은 Poly Haven rock_face_03, CC0)의 높낮이. */
async function rockScan() {
  const file = await download('https://dl.polyhaven.org/file/ph-assets/Textures/png/1k/rock_face_03/rock_face_03_disp_1k.png', join(CACHE, 'polyhaven', 'tex', 'rock_face_03', 'disp_1k.png'));
  const { data, info } = await sharp(file).extractChannel(0).toColourspace('grey16').raw({ depth: 'ushort' }).toBuffer({ resolveWithObject: true });
  const px = new Uint16Array(data.buffer, data.byteOffset, info.width * info.height);
  return { n: info.width, data: Float32Array.from(px, (v) => v / 65535) };
}

export async function carve() {
  const h2 = loadRaster('h2');
  // 1m 격자점의 높이 = 0.5m 원본의 둘레 네 칸 평균.
  const near = sharedRaster(NEAR.cells + 1, NEAR.cells + 1, 1, NEAR.x0, NEAR.z0);
  const tiles = new Map();
  const tileOf = (x, z) => `${Math.floor((x + 2647211.97) / 1000)}_${Math.floor((1165171.06 - z) / 1000)}`;
  for (let z = near.z0; z <= near.z0 + near.h; z += 100) for (let x = near.x0; x <= near.x0 + near.w; x += 100) tiles.set(tileOf(x, z), null);
  await Promise.all([...tiles.keys()].map(async (t) => existsSync(files.h05(t)) && tiles.set(t, await readTile(files.h05(t), t))));
  for (let j = 0; j < near.h; j++) {
    for (let i = 0; i < near.w; i++) {
      const x = near.x0 + i;
      const z = near.z0 + j;
      let v = 0;
      for (let k = 0; k < 4; k++) {
        const a = x + (k & 1 ? 0.25 : -0.25);
        const b = z + (k & 2 ? 0.25 : -0.25);
        const t = tiles.get(tileOf(a, b));
        v += t ? t.data[Math.min(t.h - 1, Math.max(0, Math.round((b - t.z0) / t.step))) * t.w + Math.min(t.w - 1, Math.max(0, Math.round((a - t.x0) / t.step)))] - 1240 : sample(h2, a, b);
      }
      near.data[j * near.w + i] = v / 4;
    }
  }
  const c = carveRoad(near, await course());
  crag(c, reliefOf(await rockScan()));
  saveRaster('near1', c.height);
  saveRaster('cut1', c.cut);
  saveRaster('away1', c.away);
  const h4 = loadRaster('h4');
  for (let j = 0; j < h4.h; j++) {
    const z = h4.z0 + j * 4;
    if (z <= near.z0 + 2 || z >= near.z0 + near.h - 3) continue;
    for (let i = 0; i < h4.w; i++) {
      const x = h4.x0 + i * 4;
      if (x > near.x0 + 2 && x < near.x0 + near.w - 3) h4.data[j * h4.w + i] = sample(c.height, x, z);
    }
  }
  saveRaster('g4', h4);
  let deep = 0;
  let high = 0;
  for (const v of c.cut.data) {
    deep = Math.max(deep, v);
    high = Math.min(high, v);
  }
  console.log(`깎음 최대 ${deep.toFixed(1)}m · 돋움 최대 ${(-high).toFixed(1)}m · 원본 칸 ${[...tiles.values()].filter(Boolean).length}/${tiles.size}`);
}

export function litJob({ az, el, out }, { h }) {
  const { line, away } = shadowLine(h, az, el);
  for (let k = 0; k < out.data.length; k++) out.data[k] = Math.round(255 * sunlit(h.data[k] + 0.3, line.data[k], away.data[k]));
}

export async function lit() {
  const h = loadRaster('h2');
  // 코스 둘레는 깎은 땅으로(길이 비탈 속에 묻힌 채 재면 그늘로 나온다).
  const near = loadRaster('near1');
  for (let j = 0; j < h.h; j++) {
    const z = h.z0 + j * h.step;
    if (z < near.z0 || z > near.z0 + near.h - 1) continue;
    for (let i = 0; i < h.w; i++) {
      const x = h.x0 + i * h.step;
      if (x >= near.x0 && x <= near.x0 + near.w - 1) h.data[j * h.w + i] = sample(near, x, z);
    }
  }
  const s = await suns();
  const jobs = Object.entries(s).map(([t, { az, el }]) => ({ t, az, el, out: sharedRaster(h.w, h.h, 2, h.x0, h.z0, 1, 'u8') }));
  await parallel(ME, 'litJob', jobs, { h }, 3);
  for (const { t, az, el, out } of jobs) {
    saveRaster(`lit_${t}`, out);
    console.log(`${t} 방위 ${az}° 고도 ${el}°`);
  }
}

export function viewJob({ eyes, need, share }, { h }) {
  const v = viewshed(h, eyes, { azimuths: 5400, near: 12, far: 13500, pixel: PIXEL });
  need.data.set(v.need.data);
  share.data.set(v.share.data);
}

export async function view() {
  const h = loadRaster('g4');
  const road = await course();
  const eyes = [];
  for (let k = 0; k < 96; k++) {
    const p = road[Math.floor((k * road.length) / 96)];
    eyes.push({ x: p.x, y: p.y + 2.2, z: p.z });
  }
  // 시네마틱(드론)·메뉴 카메라: 높은 자리 열둘.
  for (let k = 0; k < 12; k++) {
    const p = road[Math.floor((k * road.length) / 12)];
    eyes.push({ x: p.x, y: p.y + 30, z: p.z });
  }
  const groups = 9;
  const mk = () => sharedRaster(h.w, h.h, 4, h.x0, h.z0);
  const jobs = Array.from({ length: groups }, (_, g) => ({ eyes: eyes.filter((_, k) => k % groups === g), need: mk(), share: mk() }));
  await parallel(ME, 'viewJob', jobs, { h }, groups);
  const [{ need, share }, ...rest] = jobs;
  for (const r of rest) {
    for (let k = 0; k < need.data.length; k++) {
      if (r.need.data[k] < need.data[k]) need.data[k] = r.need.data[k];
      share.data[k] += r.share.data[k];
    }
  }
  saveRaster('need4', need);
  saveRaster('share4', share);

  const tile = new Map();
  let total = 0;
  let outside = 0;
  for (let j = 0; j < h.h; j++) {
    const z = h.z0 + j * 4;
    for (let i = 0; i < h.w; i++) {
      const s = share.data[j * h.w + i];
      if (s === 0) continue;
      const x = h.x0 + i * 4;
      total += s;
      if (x < FAR.x0 || x > FAR.x0 + FAR.size || z < FAR.z0 || z > FAR.z0 + FAR.size) outside += s;
      if (x > NEAR.x0 && x < NEAR.x0 + NEAR.cells && z > NEAR.z0 && z < NEAR.z0 + NEAR.cells) continue;
      const id = `${Math.floor((x + 2647211.97) / 1000)}_${Math.floor((1165171.06 - z) / 1000)}`;
      tile.set(id, (tile.get(id) ?? 0) + s);
    }
  }
  const far = [...tile.values()].reduce((a, b) => a + b, 0);
  const mid = road[0];
  const tiles = [...tile].map(([id, s]) => {
    const [e, n] = id.split('_').map(Number);
    return { tile: id, share: s / far, dist: Math.hypot(e * 1000 + 500 - 2647211.97 - mid.x, 1165171.06 - n * 1000 - 500 - mid.z) };
  }).filter((t) => t.share > 0.001).sort((a, b) => b.share - a.share);
  console.log(`보이는 땅의 화면 몫: 먼 산 ${((far / total) * 100).toFixed(1)}% · 굽는 네모 밖 ${((outside / total) * 100).toFixed(3)}%`);
  const lacking = tiles.filter((t) => t.share > 0.002 && !existsSync(files.h05(t.tile))).map((t) => `${t.tile}(${(t.share * 100).toFixed(2)}%)`);
  const photoless = tiles.filter((t) => t.share > 0.006 && !YEARS.some((y) => existsSync(files.p025(y, t.tile)))).map((t) => `${t.tile}(${(t.share * 100).toFixed(2)}%)`);
  console.log(`칸 ${tiles.length}개 · 0.5m 높이가 없는 칸 ${lacking.join(' ') || '없음'} · 0.25m 사진이 없는 칸 ${photoless.join(' ') || '없음'}`);
  return tiles;
}

export async function viewAir() {
  const { introAerial: a } = await alpineDef();
  const mix = (k, u) => a.from[k] + (a.to[k] - a.from[k]) * u;
  const eyes = Array.from({ length: 6 }, (_, k) => ({ x: mix(0, k / 5), y: mix(1, k / 5), z: mix(2, k / 5) }));
  // 21:9 화면의 가로 화각(±54°)까지.
  const arc = { az: Math.atan2(a.lookTo[0] - a.from[0], a.lookTo[2] - a.from[2]), half: 1 };
  saveRaster('air4', viewshed(loadRaster('g4'), eyes, { azimuths: 5400, near: 12, far: 13500, pixel: PIXEL, arc }).need);
}

/** 자세한 원본을 받을 칸 목록을 쓴다(view 다음). */
export async function viewTiles() {
  const tiles = (await view()).map((t) => ({ ...t, photo: t.share > 0.006 }));
  // 가까운 땅의 칸은 언제나 자세히.
  for (let z = NEAR.z0; z <= NEAR.z0 + NEAR.cells; z += NEAR.cells / 8) {
    for (let x = NEAR.x0; x <= NEAR.x0 + NEAR.cells; x += NEAR.cells / 8) {
      const id = `${Math.floor((x + 2647211.97) / 1000)}_${Math.floor((1165171.06 - z) / 1000)}`;
      const have = tiles.find((t) => t.tile === id);
      if (have) have.photo = true;
      else tiles.push({ tile: id, share: 0, dist: 0, photo: true });
    }
  }
  writeFileSync(join(WORK, 'view.json'), JSON.stringify({ tiles }));
}
