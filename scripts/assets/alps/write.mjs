// 구운 것을 게임이 받는 파일로: public/assets/alps/* · src/data/alpsMeta.json · credits.json(© swisstopo).
//   far_<단계>.bin·ground_<단계>.bin — 꼭짓점·색인(meshCodec.ts, deflate). 단계: full(높음·중간) · lite(낮음) · probe(차에 비치는 풍경)
//   far_<층 묶음>_{color,day,sunset,night,snow}.webp — 2048² 층을 둘씩 세로로 이은 그림(webp는 한 변 16,383까지)
//   far_sky.webp — 모든 층의 하늘이 보이는 정도(절반 크기) · ground_{color,kind,lit}.webp
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { fillHoles } from '../../../src/render/track/scenery/land/bake/fill.ts';
import { buildGroundMesh, roadDistance } from '../../../src/render/track/scenery/alpine/bake/groundMesh.ts';
import { courseMark, orderMesh } from '../../../src/render/track/scenery/land/bake/pack.ts';
import { meshFile } from '../../../src/render/track/scenery/alpine/bake/meshFile.ts';
import { usedTexels } from '../../../src/render/track/scenery/land/bake/used.ts';
import { CHART_FLOATS, chartRows } from '../../../src/render/track/scenery/alpine/meshCodec.ts';
import { OUT, ROOT, addCredit } from '../lib.mjs';
import { farGrid, farLite, farLow } from './far.mjs';
import { alpineSite, alpineDef, course, suns } from './ground.mjs';
import { NEAR, PIXEL } from './plan.mjs';
import { loadRaster, WORK } from './store.mjs';
import { parallel } from '../land/workers.mjs';

const DIR = join(OUT, 'alps');
const STACK = 2;
/** WebP 화질. 게임이 다시 블록 압축(BC)을 하므로 이보다 올려도 화면은 같다. */
const Q = { color: 66, light: 56, sky: 70, ground: 74, kind: 76, lit: 80 };

const readMesh = (name) => {
  const meta = JSON.parse(readFileSync(join(WORK, `${name}.json`), 'utf8'));
  const bytes = readFileSync(join(WORK, `${name}.idx`));
  const index = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return { ...(meta.mesh ?? meta), vertices: new Uint8Array(readFileSync(join(WORK, `${name}.vtx`))), index };
};

async function bin(name, levels, charts) {
  const out = {};
  for (const [level, m] of Object.entries(levels)) {
    const p = await orderMesh(m);
    writeFileSync(join(DIR, `${name}_${level}.bin`), meshFile(p, m, charts));
    out[level] = {
      vertexCount: p.vertexCount, indexCount: p.indexCount, ...(charts && { charts: charts.table.length / CHART_FLOATS }), origin: m.origin, scale: m.scale, groups: m.groups.map((g) => [g.start, g.count, ...(g.min ? [...g.min, ...g.max].map((v) => Math.round(v * 10) / 10) : [])]),
    };
  }
  return out;
}

const farPlan = () => JSON.parse(readFileSync(join(WORK, 'far.json'), 'utf8'));

let levels;
const farMeshes = () => {
  if (levels) return levels;
  const grid = farGrid();
  return (levels = { full: readMesh('far'), lite: farLite(grid), probe: farLow(grid) });
};

/** 메시만 다시 쓴다(그림은 그대로). */
async function meshes() {
  const h = loadRaster('near1');
  const away = roadDistance(h, await course(), 8);
  const { side, charts } = farPlan();
  return Promise.all([
    bin('far', farMeshes(), { table: chartRows(charts), side }),
    bin('ground', {
      full: readMesh('ground'),
      lite: buildGroundMesh(h, away, { pixel: PIXEL * 9, tile: 512, skirt: 10, fine: 4 }),
      probe: buildGroundMesh(h, away, { pixel: PIXEL * 30, tile: 2048, skirt: 30, coarse: true }),
    }),
  ]);
}

const META = join(ROOT, 'src', 'data', 'alpsMeta.json');

function groundImages() {
  return [['color', { quality: Q.ground, effort: 6 }], ['kind', { quality: Q.kind, smartSubsample: true, effort: 6 }], ['lit', { quality: Q.lit, smartSubsample: true, effort: 6 }]].map(([name, o]) => {
    const r = loadRaster(`ground_${name}`);
    return sharp(Buffer.from(r.data.buffer), { raw: { width: r.w, height: r.h, channels: 3 } }).webp(o).toFile(join(DIR, `ground_${name}.webp`));
  });
}

/** 가까운 땅만 다시(메시 + 그림): 산 그림은 그대로 둔다. */
export async function writeGround() {
  await Promise.all([writeMeshes(), ...groundImages()]);
}

/** 메시 단계만 바꿨을 때: 그림은 두고 메시와 메타만. */
export async function writeMeshes() {
  const [far, ground] = await meshes();
  const meta = JSON.parse(readFileSync(META, 'utf8'));
  const changed = JSON.stringify(far) !== JSON.stringify(meta.far.meshes);
  meta.far.meshes = far;
  meta.ground.meshes = ground;
  writeFileSync(META, JSON.stringify(meta) + '\n');
  report(far, ground);
  // 그림은 메시가 읽는 칸만 남아 있다(fillUnused).
  if (changed) console.warn('산 메시가 바뀌었다 → 그림도 다시 쓴다: node scripts/assets/alps.mjs write');
}

const report = (far, ground) => {
  for (const [name, m] of [['far', far], ['ground', ground]]) console.log(`${name === 'far' ? '산' : '땅'} 삼각형 ${Object.entries(m).map(([l, v]) => `${l} ${(v.indexCount / 3000).toFixed(0)}k(${(statSync(join(DIR, `${name}_${l}.bin`)).size / 1e6).toFixed(2)}MB)`).join(' · ')}`);
};

export function gutterJob({ l, name }, { side, maps, used }) {
  const r = maps[name];
  const n = side * side;
  const keep = Float32Array.from(used.subarray(l * n, (l + 1) * n));
  const part = r.data.subarray(l * n * r.ch, (l + 1) * n * r.ch);
  const rgb = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) rgb[k * 3 + c] = part[k * r.ch + (c % r.ch)];
  const out = fillHoles(rgb, keep, side, side);
  for (let k = 0; k < n; k++) if (keep[k] === 0) for (let c = 0; c < r.ch; c++) part[k * r.ch + c] = Math.round(out[k * 3 + c]);
}

/** 읽는 칸 둘레로 남기는 폭(칸). 그 밖은 둘레 색이라 더 작은 밉맵에 번져도 티가 나지 않는다. */
const PAD = 4;

/** 어느 삼각형도 읽지 않는 자리(조각 사이 + 조각 안의 절반 넘는 칸)를 둘레 색으로 메운다: 밉맵에 엉뚱한 색이 번지지 않고, 파일이 40% 준다. */
async function fillUnused(side, layers) {
  const maps = Object.fromEntries(['color', 'day', 'sunset', 'night', 'snow', 'sky'].map((n) => [n, loadRaster(`far_${n}`)]));
  const used = new Uint8Array(new SharedArrayBuffer(side * side * layers));
  used.set(usedTexels(Object.values(farMeshes()), side, layers, PAD));
  const jobs = [];
  for (let l = 0; l < layers; l++) for (const name of Object.keys(maps)) jobs.push({ l, name });
  await parallel(import.meta.url, 'gutterJob', jobs, { side, maps, used }, 10);
  return maps;
}

export async function write() {
  mkdirSync(DIR, { recursive: true });
  for (const f of readdirSync(DIR)) if (/^(far|ground)_/.test(f) && !f.startsWith('ground_detail')) rmSync(join(DIR, f));
  const { side, layers } = farPlan();
  const maps = await fillUnused(side, layers);
  const jobs = [];
  for (const kind of ['color', 'day', 'sunset', 'night', 'snow']) {
    const r = maps[kind];
    for (let l = 0; l < layers; l += STACK) {
      const n = Math.min(STACK, layers - l);
      const part = Buffer.from(r.data.buffer, l * side * side * r.ch, n * side * side * r.ch);
      jobs.push(sharp(part, { raw: { width: side, height: side * n, channels: r.ch } }).webp({ quality: kind === 'color' ? Q.color : Q.light, effort: 6 }).toFile(join(DIR, `far_${l / STACK}_${kind}.webp`)));
    }
  }
  const { sky } = maps;
  const half = [];
  for (let l = 0; l < layers; l++) half.push(sharp(Buffer.from(sky.data.buffer, l * side * side, side * side), { raw: { width: side, height: side, channels: 1 } }).resize(side / 2, side / 2).extractChannel(0).raw().toBuffer());
  jobs.push(Promise.all(half).then((h) => sharp(Buffer.concat(h), { raw: { width: side / 2, height: (side / 2) * layers, channels: 1 } }).webp({ quality: Q.sky, effort: 6 }).toFile(join(DIR, 'far_sky.webp'))));
  jobs.push(...groundImages());
  const [[far, ground], def, sunAt, { ALPINE_SITE }] = await Promise.all([meshes(), alpineDef(), suns(), alpineSite(), ...jobs]);
  const meta = { mark: courseMark(def.layout, def.look, ALPINE_SITE), suns: sunAt, air: { from: def.introAerial.from, to: def.introAerial.to }, far: { side, layers, stack: STACK, meshes: far }, ground: { x0: NEAR.x0, z0: NEAR.z0, size: NEAR.cells, meshes: ground } };
  writeFileSync(META, JSON.stringify(meta) + '\n');
  addCredit({ key: 'terrain-swissalti3d', title: 'swissALTI3D · swissSURFACE3D (Grindelwald)', authors: ['© swisstopo'], source: 'https://www.swisstopo.admin.ch/en/height-model-swissalti3d', license: 'swisstopo OGD (free use, source reference required)' });
  addCredit({ key: 'terrain-swissimage', title: 'SWISSIMAGE 2018 · 2021 · 2024 (Grindelwald)', authors: ['© swisstopo'], source: 'https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10', license: 'swisstopo OGD (free use, source reference required)' });
  const size = (re) => readdirSync(DIR).filter((f) => re.test(f)).reduce((a, f) => a + statSync(join(DIR, f)).size, 0);
  report(far, ground);
  for (const [name, re] of [['메시', /bin$/], ['산 색', /far_\d_color/], ['낮 빛', /far_\d_day/], ['노을 빛', /far_\d_sunset/], ['밤 빛', /far_\d_night/], ['눈', /far_\d_snow/], ['하늘 보임', /far_sky/], ['땅', /ground_.*webp/]]) console.log(`${name} ${(size(re) / 1e6).toFixed(2)}MB`);
}
