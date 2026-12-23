// 구운 것을 게임이 받는 파일로: public/assets/alps/* · src/data/alpsMeta.json · credits.json(© swisstopo).
//   far_<단계>.bin·ground_<단계>.bin — 꼭짓점·색인(meshopt). 단계: full(높음·중간) · lite(낮음) · probe(차에 비치는 풍경)
//   far_<층 묶음>_{color,day,sunset,night,snow}.webp — 2048² 층을 둘씩 세로로 이은 그림(webp는 한 변 16,383까지)
//   far_sky.webp — 모든 층의 하늘이 보이는 정도(절반 크기) · ground_{color,kind,lit}.webp
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { fillHoles } from '../../../src/render/track/scenery/alpine/bake/fill.ts';
import { buildGroundMesh, roadDistance } from '../../../src/render/track/scenery/alpine/bake/groundMesh.ts';
import { courseMark, packMesh } from '../../../src/render/track/scenery/alpine/bake/pack.ts';
import { OUT, ROOT, addCredit } from '../lib.mjs';
import { farGrid, farLite, farLow } from './far.mjs';
import { alpineSite, alpineDef, course, suns } from './ground.mjs';
import { NEAR, PIXEL } from './plan.mjs';
import { loadRaster, saveRaster, WORK } from './store.mjs';
import { parallel } from './workers.mjs';

const DIR = join(OUT, 'alps');
const STACK = 2;
/** WebP 화질: 산은 멀리서 보니 색 72, 빛은 결이 곱해지므로 조금 더. */
const Q = { color: 72, light: 62, sky: 70, ground: 78 };

const readMesh = (name) => {
  const meta = JSON.parse(readFileSync(join(WORK, `${name}.json`), 'utf8'));
  const bytes = readFileSync(join(WORK, `${name}.idx`));
  const index = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return { ...(meta.mesh ?? meta), vertices: new Uint8Array(readFileSync(join(WORK, `${name}.vtx`))), index };
};

async function bin(name, levels) {
  const out = {};
  for (const [level, m] of Object.entries(levels)) {
    const p = await packMesh(m);
    writeFileSync(join(DIR, `${name}_${level}.bin`), Buffer.concat([p.vertexBytes, p.indexBytes]));
    out[level] = {
      vertexCount: p.vertexCount, indexCount: p.indexCount, vertexBytes: p.vertexBytes.length, indexBytes: p.indexBytes.length,
      origin: m.origin, scale: m.scale, groups: m.groups.map((g) => [g.start, g.count, ...(g.min ? [...g.min, ...g.max].map((v) => Math.round(v * 10) / 10) : [])]),
    };
  }
  return out;
}

/** 메시만 다시 쓴다(그림은 그대로). */
async function meshes() {
  const h = loadRaster('near1');
  const away = roadDistance(h, await course(), 8);
  const grid = farGrid();
  return Promise.all([
    bin('far', { full: readMesh('far'), lite: farLite(grid), probe: farLow(grid) }),
    bin('ground', {
      full: readMesh('ground'),
      lite: buildGroundMesh(h, away, { pixel: PIXEL * 9, tile: 512, skirt: 10, fine: 4 }),
      probe: buildGroundMesh(h, away, { pixel: PIXEL * 30, tile: 2048, skirt: 30, coarse: true }),
    }),
  ]);
}

const META = join(ROOT, 'src', 'data', 'alpsMeta.json');

/** 메시 단계만 바꿨을 때: 그림은 두고 메시와 메타만. */
function groundImages() {
  return [['color', { quality: Q.ground, effort: 5 }], ['kind', { quality: 88, smartSubsample: true }], ['lit', { quality: 88, smartSubsample: true }]].map(([name, o]) => {
    const r = loadRaster(`ground_${name}`);
    return sharp(Buffer.from(r.data.buffer), { raw: { width: r.w, height: r.h, channels: 3 } }).webp(o).toFile(join(DIR, `ground_${name}.webp`));
  });
}

/** 가까운 땅만 다시(메시 + 그림): 산 그림은 그대로 둔다. */
export async function writeGround() {
  await Promise.all([writeMeshes(), ...groundImages()]);
}

export async function writeMeshes() {
  const [far, ground] = await meshes();
  const meta = JSON.parse(readFileSync(META, 'utf8'));
  meta.far.meshes = far;
  meta.ground.meshes = ground;
  writeFileSync(META, JSON.stringify(meta) + '\n');
  report(far, ground);
}

const report = (far, ground) => {
  for (const [name, m] of [['산', far], ['땅', ground]]) console.log(`${name} 삼각형 ${Object.entries(m).map(([l, v]) => `${l} ${(v.indexCount / 3000).toFixed(0)}k(${((v.vertexBytes + v.indexBytes) / 1e6).toFixed(2)}MB)`).join(' · ')}`);
};

export function gutterJob({ l, name }, { charts, side, maps }) {
  const r = maps[name];
  const n = side * side;
  const keep = new Float32Array(n);
  for (const c of charts) if (c.layer === l) for (let j = 0; j < c.h; j++) keep.fill(1, (c.py + j) * side + c.px, (c.py + j) * side + c.px + c.w);
  const part = r.data.subarray(l * n * r.ch, (l + 1) * n * r.ch);
  const rgb = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) rgb[k * 3 + c] = part[k * r.ch + (c % r.ch)];
  const out = fillHoles(rgb, keep, side, side);
  for (let k = 0; k < n; k++) if (keep[k] === 0) for (let c = 0; c < r.ch; c++) part[k * r.ch + c] = Math.round(out[k * 3 + c]);
}

/** 조각 사이 빈칸을 둘레 색으로 메운다: 밉맵으로 줄여 읽을 때 검은 테두리가 번지지 않는다. */
async function gutters(charts, side, layers) {
  const maps = Object.fromEntries(['color', 'day', 'sunset', 'night', 'snow', 'sky'].map((n) => [n, loadRaster(`far_${n}`)]));
  const jobs = [];
  for (let l = 0; l < layers; l++) for (const name of Object.keys(maps)) jobs.push({ l, name });
  await parallel(import.meta.url, 'gutterJob', jobs, { charts, side, maps }, 10);
  for (const [n, r] of Object.entries(maps)) saveRaster(`far_${n}`, r);
}

export async function write() {
  mkdirSync(DIR, { recursive: true });
  for (const f of readdirSync(DIR)) if (/^(far|ground)_/.test(f) && !f.startsWith('ground_detail')) rmSync(join(DIR, f));
  const { side, layers, charts } = JSON.parse(readFileSync(join(WORK, 'far.json'), 'utf8'));
  await gutters(charts, side, layers);
  const jobs = [];
  for (const kind of ['color', 'day', 'sunset', 'night', 'snow']) {
    const r = loadRaster(`far_${kind}`);
    for (let l = 0; l < layers; l += STACK) {
      const n = Math.min(STACK, layers - l);
      const part = Buffer.from(r.data.buffer, l * side * side * r.ch, n * side * side * r.ch);
      jobs.push(sharp(part, { raw: { width: side, height: side * n, channels: r.ch } }).webp({ quality: kind === 'color' ? Q.color : Q.light, effort: 5 }).toFile(join(DIR, `far_${l / STACK}_${kind}.webp`)));
    }
  }
  const sky = loadRaster('far_sky');
  const half = [];
  for (let l = 0; l < layers; l++) half.push(sharp(Buffer.from(sky.data.buffer, l * side * side, side * side), { raw: { width: side, height: side, channels: 1 } }).resize(side / 2, side / 2).extractChannel(0).raw().toBuffer());
  jobs.push(Promise.all(half).then((h) => sharp(Buffer.concat(h), { raw: { width: side / 2, height: (side / 2) * layers, channels: 1 } }).webp({ quality: Q.sky, effort: 5 }).toFile(join(DIR, 'far_sky.webp'))));
  jobs.push(...groundImages());
  const [[far, ground], def, sunAt, { ALPINE_SITE }] = await Promise.all([meshes(), alpineDef(), suns(), alpineSite(), ...jobs]);
  const meta = { mark: courseMark(def.layout, def.look, ALPINE_SITE), suns: sunAt, far: { side, layers, stack: STACK, meshes: far }, ground: { x0: NEAR.x0, z0: NEAR.z0, size: NEAR.cells, meshes: ground } };
  writeFileSync(META, JSON.stringify(meta) + '\n');
  addCredit({ key: 'terrain-swissalti3d', title: 'swissALTI3D · swissSURFACE3D (Grindelwald)', authors: ['© swisstopo'], source: 'https://www.swisstopo.admin.ch/en/height-model-swissalti3d', license: 'swisstopo OGD (free use, source reference required)' });
  addCredit({ key: 'terrain-swissimage', title: 'SWISSIMAGE 2018 · 2021 · 2024 (Grindelwald)', authors: ['© swisstopo'], source: 'https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10', license: 'swisstopo OGD (free use, source reference required)' });
  const size = (re) => readdirSync(DIR).filter((f) => re.test(f)).reduce((a, f) => a + statSync(join(DIR, f)).size, 0);
  report(far, ground);
  for (const [name, re] of [['메시', /bin$/], ['산 색', /far_\d_color/], ['낮 빛', /far_\d_day/], ['노을 빛', /far_\d_sunset/], ['밤 빛', /far_\d_night/], ['눈', /far_\d_snow/], ['하늘 보임', /far_sky/], ['땅', /ground_.*webp/]]) console.log(`${name} ${(size(re) / 1e6).toFixed(2)}MB`);
}
