// 구운 것을 게임이 받는 파일로: public/assets/canyon/* · src/data/canyonMeta.json.
//   near_full.bin(높음·중간) · near_lite.bin(낮음) · far.bin(코스 둘레 밖) · floor.bin(그 밑을 받치는 겹) · probe.bin(차에 비치는 성긴 풍경) · under.bin(코스 둘레의 빠진 면 뒤를 받치는 겹) — 절벽과 땅의 겉면(canyon/landFile.ts)
//   wall_<k>.webp — 절벽 색 2048² 두 층씩 세로로 · ground_color.webp — 땅 색 4096²(0.5m) · far_color.webp — 먼 땅 색 2048² 두 층(4m · 9m 칸)
//   height.bin · height_far.bin — 그늘을 셈할 높이(1m · 8m 칸)
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { floorSkin } from '../../../src/render/track/scenery/canyon/bake/floor.ts';
import { isosurface } from '../../../src/render/track/scenery/canyon/bake/isosurface.ts';
import { normalsOf, pick, shrink } from '../../../src/render/track/scenery/canyon/bake/reduce.ts';
import { piecesOf, surfaceOf, thin, wedges } from '../../../src/render/track/scenery/canyon/bake/shell.ts';
import { noise2 } from '../../../src/render/track/scenery/canyon/bake/strata.ts';
import { pokes, tuck } from '../../../src/render/track/scenery/canyon/bake/tuck.ts';
import { thinShare } from '../../../src/render/track/scenery/canyon/bake/wall.ts';
import { skyShare } from '../../../src/render/track/scenery/canyon/bake/sky.ts';
import { packLand } from '../../../src/render/track/scenery/canyon/landFile.ts';
import { fillHoles } from '../../../src/render/track/scenery/land/bake/fill.ts';
import { courseMark } from '../../../src/render/track/scenery/land/bake/pack.ts';
import { halve, makeRaster, sample, slopeAt } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { packHeights } from '../../../src/render/track/scenery/land/heightCodec.ts';
import { OUT, ROOT } from '../lib.mjs';
import { sharedRaster } from '../land/store.mjs';
import { parallel } from '../land/workers.mjs';
import { canyonDef, course, game } from './grade.mjs';
import { LINEAR, toSrgb } from './ground.mjs';
import { knobShare, loadUnwrap, wholeSkin } from './paint.mjs';
import { ATLAS, FAR, FAR_SPOTS, PLACE, SHELL, SPOTS, WORK } from './plan.mjs';
import { loadRaster } from './surface.mjs';

const ME = import.meta.url;
const DIR = join(OUT, 'canyon');
const META = join(ROOT, 'src', 'data', 'canyonMeta.json');
const STACK = 2;
/** WebP 화질(게임이 다시 블록 압축을 한다). */
const Q = { wall: 66, ground: 74 };
const share = (a) => {
  const out = new a.constructor(new SharedArrayBuffer(a.byteLength));
  out.set(a);
  return out;
};

export function skyJob([a, b], { h, position, normal, out }) {
  for (let v = a; v < b; v++) out[v] = skyShare(h, [position[v * 3], position[v * 3 + 1], position[v * 3 + 2]], [normal[v * 3], normal[v * 3 + 1], normal[v * 3 + 2]]);
}

async function skies(m, h) {
  const n = m.need.length;
  const out = new Float32Array(new SharedArrayBuffer(n * 4));
  const jobs = [];
  for (let a = 0; a < n; a += 4000) jobs.push([a, Math.min(n, a + 4000)]);
  await parallel(ME, 'skyJob', jobs, { h, position: share(m.position), normal: share(m.normal), out }, 12);
  return out;
}

/** 조각의 촘촘한 쪽에 맞춘 어긋남(m). */
const errorIn = (px, least, most) => (part) => {
  const near = Float32Array.from(part.need).sort();
  return Math.min(most, Math.max(least, near[Math.floor(near.length * 0.15)] * px));
};

/** 삼각형 [from, to)만 떼어 낸다. */
function part(m, owner, from, to) {
  const cut = pick(m, m.index.subarray(from * 3, to * 3));
  return { skin: cut, owner: owner.slice(from, to) };
}

async function meshes() {
  await MeshoptSimplifier.ready;
  const { m, near } = wholeSkin();
  const { patches, owner } = loadUnwrap();
  const h = loadRaster('graded05');
  const land = loadRaster('land4');
  const close = part(m, owner, 0, near);
  const away = part(m, owner, near, owner.length);
  const full = wedges(close.skin, await skies(close.skin, h), close.owner);
  const far = wedges(away.skin, await skies(away.skin, land), away.owner);
  const lite = thin(full, SHELL.tile, errorIn(9, 0.25, 6));
  const probe = await coarse(h);
  const under = await backing(h);
  // 가까운 결을 고르는 표시: 절벽은 얇은 층, 땅은 벽 밑의 비탈(돌밭).
  const contact = loadRaster('contact');
  const knob = loadRaster('knob05');
  const calm = halve(halve(h));
  const mark = (x, y, z, wall) => {
    const rel = y - sample(contact, x, z);
    if (wall) return Math.max(thinShare(x, z, rel), knobShare(knob, x, z, rel)) > 0.5;
    const [gx, gz] = slopeAt(calm, x, z, 5);
    return Math.hypot(gx, gz) + 0.12 * noise2(x / 23, z / 23, 5) > 0.24 && rel < 4;
  };
  const save = (name, w, place, use) => {
    const { surface, pieces } = piecesOf(surfaceOf(w, place, use), patches);
    const file = join(DIR, `${name}.bin`);
    writeFileSync(file, packLand(surface, pieces, place));
    const triangles = surface.index.length / 3;
    const cliff = surface.patch ? surface.patch.reduce((a, q) => a + (q > 0 ? 1 : 0), 0) : 0;
    console.log(`  ${name} 삼각형 ${(triangles / 1e3).toFixed(0)}k(절벽 ${(cliff / 1e3).toFixed(0)}k) · 꼭짓점 ${(surface.sky.length / 1e3).toFixed(0)}k · 조각 ${pieces.length} · ${(statSync(file).size / 1e6).toFixed(2)}MB`);
    return { ...place, triangles, cliff };
  };
  return { full: save('near_full', full, PLACE.near, mark), lite: save('near_lite', lite, PLACE.near, mark), far: save('far', far, PLACE.far), floor: save('floor', floor(land), PLACE.far), probe: save('probe', probe, PLACE.near), under: save('under', under, PLACE.near) };
}

/** 먼 땅 밑을 받치는 성긴 겹(128m 칸 — 거의 모든 픽셀이 진짜 땅에 가려진다). 코스 둘레는 제 겹(under)이 있다. */
function floor(land) {
  const inside = 48;
  const full = floorSkin(land, 32, 4, { x0: SHELL.x0 + inside, z0: SHELL.z0 + inside, x1: SHELL.x1 - inside, z1: SHELL.z1 - inside });
  const m = shrink(pick(full, full.index), 22, 0);
  return wedges(m, new Float32Array(m.need.length).fill(1), new Int32Array(m.index.length / 3).fill(-1));
}

/** 보이지 않는 곳까지 한 벌로 이어진 성긴 겉면(어긋남 error m, bend = 면 방향을 지키는 정도). 절벽까지 땅 재질로 그린다(위에서 본 그림의 벽 자리에는 둘레의 바위색이 들어 있다). */
function hull(h, error, bend) {
  let low = h;
  for (let k = 0; k < 3; k++) low = halve(low);
  const s = isosurface(low, { x0: SHELL.x0, z0: SHELL.z0, x1: SHELL.x1, z1: SHELL.z1 }, 4, 4);
  return shrink({ ...s, normal: normalsOf(s), need: new Float32Array(s.position.length / 3).fill(3) }, error, bend);
}
const soilOnly = (m, sky) => wedges(m, sky, new Int32Array(m.index.length / 3).fill(-1));

/** 차에 비치는 풍경. 땅 위에 있어야 한다: 땅속에 들면 그늘로 셈해져 차 아래쪽이 검게 비친다. */
async function coarse(h) {
  const m = hull(h, 2.4);
  return soilOnly(m, await skies(m, h));
}

/** 빠진 면 뒤를 받치는 겹. 진짜 벽과 땅 앞으로 나오면 얼룩으로 보이고 난간이 묻힌다 → 어디서나 그 속으로 밀어 넣는다(길에서 멀수록 그리는 땅도 성기므로 더 깊이). */
async function backing(h) {
  const m = hull(h, 3, 0);
  const sky = await skies(m, h);
  // 길에서의 거리로 정한 깊이(8m 칸).
  const road = (await course()).filter((_, k) => k % 6 === 0);
  const deep = makeRaster((SHELL.x1 - SHELL.x0) / 8 + 1, (SHELL.z1 - SHELL.z0) / 8 + 1, 8, SHELL.x0, SHELL.z0);
  for (let j = 0; j < deep.h; j++) for (let i = 0; i < deep.w; i++) {
    const [x, z] = [deep.x0 + i * 8, deep.z0 + j * 8];
    deep.data[j * deep.w + i] = Math.min(4, 0.5 + 0.01 * Math.sqrt(road.reduce((d, p) => Math.min(d, (p.x - x) ** 2 + (p.z - z) ** 2), Infinity)));
  }
  const before = pokes(m, h, () => 0);
  const position = tuck(m, h, (x, z) => sample(deep, x, z));
  console.log(`  받치는 겹: 튀어나온 면 ${before} → ${pokes({ ...m, position }, h, () => 0)}`);
  return soilOnly({ ...m, position }, sky);
}

export function fillJob(l, { px, side }) {
  const n = side * side;
  const at = l * n * 4;
  const keep = new Float32Array(n);
  const rgb = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    keep[k] = px[at + k * 4 + 3] ? 1 : 0;
    for (let c = 0; c < 3; c++) rgb[k * 3 + c] = LINEAR[px[at + k * 4 + c]];
  }
  const out = fillHoles(rgb, keep, side, side);
  const bytes = Buffer.alloc(n * 3);
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) bytes[k * 3 + c] = keep[k] ? px[at + k * 4 + c] : toSrgb(out[k * 3 + c]);
  return bytes;
}

async function wallImages(layers) {
  const { side } = ATLAS;
  const px = share(new Uint8Array(readFileSync(join(WORK, 'wall.u8'))));
  const parts = await parallel(ME, 'fillJob', Array.from({ length: layers }, (_, l) => l), { px, side }, 10);
  const jobs = [];
  for (let l = 0; l < layers; l += STACK) {
    const n = Math.min(STACK, layers - l);
    jobs.push(sharp(Buffer.concat(parts.slice(l, l + n).map((p) => Buffer.from(p))), { raw: { width: side, height: side * n, channels: 3 } }).webp({ quality: Q.wall, effort: 5 }).toFile(join(DIR, `wall_${l / STACK}.webp`)));
  }
  await Promise.all(jobs);
}

/** 땅 그림의 네모: 0.5m × 4096칸. */
const GROUND = { x0: -900, z0: -1000, size: 2048 };
async function groundImage() {
  const r = loadRaster('soil05');
  const N = GROUND.size * 2;
  await sharp(Buffer.from(r.data), { raw: { width: r.w, height: r.h, channels: 3 } }).extend({ right: N - r.w, bottom: N - r.h, extendWith: 'copy' }).webp({ quality: Q.ground, effort: 5 }).toFile(join(DIR, 'ground_color.webp'));
}

/** 먼 땅의 그림: 4m 칸과 9m 칸 두 층(가운데는 원점). */
async function farImage() {
  const r = loadRaster('soilFar');
  const N = FAR.side;
  const parts = await Promise.all(FAR.cells.map(async (cell) => {
    const half = Math.round((N * cell) / r.step / 2);
    const mid = Math.round(-r.x0 / r.step + 0.5);
    const [from, size] = [Math.max(0, mid - half), Math.min(r.w, mid + half) - Math.max(0, mid - half)];
    // 네모가 받은 사진보다 크면(9m × 2048 = 18.4km) 가장자리를 늘인다.
    const short = half * 2 - size;
    const img = sharp(Buffer.from(r.data), { raw: { width: r.w, height: r.h, channels: 3 }, limitInputPixels: false }).extract({ left: from, top: from, width: size, height: size });
    const wide = short > 0 ? sharp(await img.extend({ left: short >> 1, top: short >> 1, right: short - (short >> 1), bottom: short - (short >> 1), extendWith: 'copy' }).raw().toBuffer(), { raw: { width: half * 2, height: half * 2, channels: 3 }, limitInputPixels: false }) : img;
    return wide.resize(N, N, { kernel: 'lanczos3' }).raw().toBuffer();
  }));
  await sharp(Buffer.concat(parts), { raw: { width: N, height: N * parts.length, channels: 3 } }).webp({ quality: 55, effort: 5 }).toFile(join(DIR, 'far_color.webp'));
}

/** 먼 산과 절벽이 드리우는 그늘을 셈할 높이(8m). */
function farHeights() {
  const h = halve(loadRaster('land4'));
  const N = FAR.shadeSide;
  const low = sharedRaster(N, N, FAR.shade, (-N / 2 + 0.5) * FAR.shade, (-N / 2 + 0.5) * FAR.shade);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) low.data[j * N + i] = sample(h, low.x0 + i * FAR.shade, low.z0 + j * FAR.shade);
  const { bytes, meta } = packHeights(low, 1);
  writeFileSync(join(DIR, 'height_far.bin'), bytes);
  return meta;
}

function heights() {
  const h = loadRaster('graded05');
  const w = h.w >> 1;
  const n = h.h >> 1;
  const low = sharedRaster(w, n, 1, h.x0 + 0.25, h.z0 + 0.25);
  for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) {
    const k = (j * 2 * h.w + i * 2);
    low.data[j * w + i] = Math.max(h.data[k], h.data[k + 1], h.data[k + h.w], h.data[k + h.w + 1]);
  }
  const { bytes, meta } = packHeights(low, 0.5);
  writeFileSync(join(DIR, 'height.bin'), bytes);
  return meta;
}

const size = (re) => readdirSync(DIR).filter((f) => re.test(f)).reduce((a, f) => a + statSync(join(DIR, f)).size, 0) / 1e6;

export async function write() {
  mkdirSync(DIR, { recursive: true });
  for (const f of readdirSync(DIR)) if (/^(wall|ground|near|far|floor|probe|under|height)/.test(f)) rmSync(join(DIR, f));
  const { layers } = loadUnwrap();
  const [land, def, { CANYON_SITE }] = await Promise.all([meshes(), canyonDef(), game('src/render/track/scenery/canyon/site.ts'), wallImages(layers), groundImage(), farImage()]);
  const height = heights();
  const heightFar = farHeights();
  writeFileSync(META, JSON.stringify({ mark: courseMark(def.layout, undefined, CANYON_SITE), land, wall: { side: ATLAS.side, layers, stack: STACK }, ground: GROUND, far: { side: FAR.side, cells: FAR.cells }, height, heightFar, spots: SPOTS, spotsFar: FAR_SPOTS }) + '\n');
  console.log(`메시 ${size(/bin$/).toFixed(2)}MB(높이 ${size(/^height/).toFixed(2)}) · 절벽 색 ${size(/^wall.*webp/).toFixed(2)}MB · 땅 색 ${size(/^ground.*webp/).toFixed(2)}MB · 먼 땅 색 ${size(/^far.*webp/).toFixed(2)}MB · 결 ${size(/^detail/).toFixed(2)}MB · 합 ${size(/./).toFixed(1)}MB`);
}
