// 절벽과 땅의 메시.  mesh — 칸(96m)마다 겉면을 0.5m로 뽑아 턱을 넣고, 코스에서 보이는 것만 남겨 화면 오차로 줄인다 → skin.{pos,nor,need,idx}(코스 둘레 전체 한 벌). 원리는 bake/isosurface·ledges·sight·reduce.
import { readFileSync, writeFileSync } from 'node:fs';
import { join as path } from 'node:path';
import { MeshoptSimplifier } from 'meshoptimizer';
import { isosurface } from '../../../src/render/track/scenery/canyon/bake/isosurface.ts';
import { bareAt, steepAt, wallSetback } from '../../../src/render/track/scenery/canyon/bake/ledges.ts';
import { group, join, normalsOf, pick, rim, settle, shrink, solid } from '../../../src/render/track/scenery/canyon/bake/reduce.ts';
import { cliffsOf } from '../../../src/render/track/scenery/canyon/bake/patches.ts';
import { Sight } from '../../../src/render/track/scenery/canyon/bake/sight.ts';
import { foldOf, seamAt } from '../../../src/render/track/scenery/canyon/bake/strata.ts';
import { sample } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { sharedRaster } from '../land/store.mjs';
import { parallel } from '../land/workers.mjs';
import { course } from './grade.mjs';
import { PIXEL, SHELL, WORK } from './plan.mjs';
import { loadRaster } from './surface.mjs';

const ME = import.meta.url;

/** 이 자리에서 절벽으로 치는 기울기(층의 경계 높이를 아는 쪽에서 묻는다). */
export const steepOn = (contact) => (x, y, z) => steepAt(x, z, y - sample(contact, x, z));

/** 코스에서 보는 눈: 달리는 차의 카메라(낮고 높은 것)와, 출발 전 영상·메뉴의 높은 카메라. */
export async function eyes() {
  const road = await course();
  const out = [];
  const at = (k, y, side = 0) => {
    const p = road[Math.floor(k) % road.length];
    out.push({ x: p.x + p.lx * side, y: p.y + y, z: p.z + p.lz * side });
  };
  for (let k = 0; k < road.length; k += 14) at(k, 1.7, ((k / 14) % 3) * 4 - 4);
  for (let k = 0; k < road.length; k += 180) at(k, 14);
  for (let k = 0; k < road.length; k += 380) at(k, 32);
  return out;
}

/** 2m 격자로 줄인 가장 높은 땅(시선을 가리는 것). */
function ceiling(h) {
  const f = 1 / h.step;
  const r = sharedRaster(Math.floor(h.w / f), Math.floor(h.h / f), 1, h.x0 + (f - 1) * h.step / 2, h.z0 + (f - 1) * h.step / 2);
  for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) {
    let v = -Infinity;
    for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) v = Math.max(v, h.data[(j * f + b) * h.w + i * f + a]);
    r.data[j * r.w + i] = v;
  }
  return r;
}

/** 벽에서 이만큼(m) 안쪽의 땅은 그리지 않는다. 그 앞에서부터 SINK만큼 내려 둔다 — 줄인 메시가 노면을 뚫고 올라오지 않게. */
const HIDDEN = 2;
const SINK = 0.5;

let sight;
export async function shellJob({ x0, z0 }, { h, cut, contact, under, low, look }) {
  await MeshoptSimplifier.ready;
  sight ??= new Sight(low, look, PIXEL);
  const size = SHELL.tile;
  const s = isosurface(h, { x0, z0, x1: x0 + size, z1: z0 + size }, SHELL.voxel);
  // 벽을 앞뒤로 민다. 칸의 가장자리 꼭짓점도 이웃 칸과 같은 값이 나오게, 방향은 높이 격자의 기울기에서 얻는다(제 칸의 삼각형만 보면 이음매가 어긋난다).
  const p = s.position;
  const slope = (x, z) => [sample(h, x - 1, z) - sample(h, x + 1, z), sample(h, x, z - 1) - sample(h, x, z + 1)];
  for (let v = 0; v < p.length; v += 3) {
    const [x, y, z] = [p[v], p[v + 1], p[v + 2]];
    let [gx, gz] = [0, 0];
    for (const [a, b, w] of [[0, 0, 2], [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1]]) {
      const [q, r] = slope(x + a, z + b);
      gx += q * w;
      gz += r * w;
    }
    const steep = Math.hypot(gx, gz) / 12;
    if (steep < 0.5) continue;
    const l = Math.hypot(gx, gz);
    const up = 1 / Math.hypot(steep, 1);
    const [dx, dz] = [gx / l, gz / l];
    const above = y - sample(contact, x, z);
    const rel = above + foldOf(x, z);
    const sawn = Math.min(1, Math.max(0, (sample(cut, x, z) - 0.8) / 1.5));
    const push = wallSetback(up, x * dz - z * dx + 0.13 * (x + z), rel, sawn, seamAt(x, z, above, 0.35), bareAt(x, z, above));
    p[v] += dx * push;
    p[v + 2] += dz * push;
  }
  const normal = normalsOf(s);
  // 보이는 정도는 4m 덩어리마다 몇 점씩 본다.
  const n = p.length / 3;
  const need = new Float32Array(n).fill(Infinity);
  const lumps = new Map();
  for (let v = 0; v < n; v++) {
    const key = `${Math.floor(p[v * 3] / 3)}_${Math.floor(p[v * 3 + 1] / 3)}_${Math.floor(p[v * 3 + 2] / 3)}`;
    (lumps.get(key) ?? lumps.set(key, []).get(key)).push(v);
  }
  const found = new Map();
  for (const [key, list] of lumps) {
    const a = list[0] * 3;
    const order = sight.order([p[a], p[a + 1], p[a + 2]]);
    let best = Infinity;
    for (let q = 0; q < 5; q++) {
      const v = list[Math.floor((q + 0.5) * list.length / 5)] * 3;
      best = Math.min(best, sight.need([p[v], p[v + 1], p[v + 2]], [normal[v], normal[v + 1], normal[v + 2]], order));
    }
    found.set(key, best);
  }
  for (const [key, list] of lumps) {
    let best = found.get(key);
    // 표본 몇 개로 놓친 덩어리(좁은 틈의 속): 보이는 덩어리와 맞닿아 있으면 남긴다 — 빼면 그 틈으로 하늘이 비친다.
    if (best === Infinity) {
      const [i, j, k] = key.split('_').map(Number);
      const r = normal[list[0] * 3 + 1] < 0.6 ? 2 : 1;
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) best = Math.min(best, found.get(`${i + a}_${j + b}_${k + c}`) ?? Infinity);
    }
    // 도로와 길옆이 덮는 땅은 보이지 않는다.
    for (const v of list) need[v] = sample(under, p[v * 3], p[v * 3 + 2]) > HIDDEN ? Infinity : best;
  }
  const m = { ...s, normal, need, lock: rim(s) };
  const seen = [];
  for (let t = 0; t < s.index.length; t += 3) if (Math.min(need[s.index[t]], need[s.index[t + 1]], need[s.index[t + 2]]) < Infinity) seen.push(s.index[t], s.index[t + 1], s.index[t + 2]);
  const kept = pick(m, seen);
  return { ...shrink(kept, errorIn(kept.need)), raw: s.index.length / 3 };
}

/** 이 조각에서 허용하는 어긋남(m): 촘촘해야 하는 쪽 15%에 맞춘다(화면 px픽셀, 하한과 상한 m). */
export function errorIn(need, px = SHELL.px, least = SHELL.least, most = SHELL.most) {
  const near = need.filter((v) => v < Infinity).sort();
  return near.length ? Math.min(most, Math.max(least, near[Math.floor(near.length * 0.15)] * px)) : 1;
}

/** 벽만 모인 묶음인가(묶음은 벽과 땅으로 갈려 있다). */
export const isWall = (q) => {
  let up = 0;
  for (let k = 1; k < q.normal.length; k += 3) up += q.normal[k];
  return up / (q.normal.length / 3) < 0.6;
};

export async function mesh() {
  const h = loadRaster('graded05');
  const under = loadRaster('under05');
  const low = ceiling(h);
  const contact = loadRaster('contact');
  for (let k = 0; k < h.data.length; k++) h.data[k] -= SINK * Math.min(1, under.data[k] / HIDDEN);
  const look = await eyes();
  const jobs = [];
  for (let z0 = SHELL.z0; z0 < SHELL.z1; z0 += SHELL.tile) for (let x0 = SHELL.x0; x0 < SHELL.x1; x0 += SHELL.tile) jobs.push({ x0, z0 });
  const parts = await parallel(ME, 'shellJob', jobs, { h, cut: loadRaster('cut05'), contact, under, low, look }, 12);
  const raw = parts.reduce((a, q) => a + q.raw, 0);
  await MeshoptSimplifier.ready;
  let m = join(parts.filter((q) => q.index.length > 0));
  const first = m.index.length / 3;
  m.need = settle(m, 9);
  // 칸을 비켜 가며 테두리를 줄이고, 칸을 좁혀 멀고 가까움에 맞춘다.
  for (const [size, offset] of [[SHELL.tile, SHELL.tile / 2], [SHELL.tile / 2, 0], [SHELL.tile / 2, SHELL.tile / 4], [SHELL.tile / 3, 0]]) m = join(group(m, size, offset).map((q) => shrink(q, errorIn(q.need))));
  // 하늘과 만나는 절벽의 윤곽은 촘촘히 두고, 땅만 더 줄인다.
  for (const offset of [0, SHELL.tile / 4]) {
    const cliff = cliffsOf(m, steepOn(contact));
    const kinds = group(m, SHELL.tile / 2, offset, (t) => cliff[t]);
    m = join(kinds.map((q) => (isWall(q) ? q : shrink(q, errorIn(q.need, SHELL.soil, 0.12, 4), 0.14))));
  }
  m = solid(m);
  for (const [k, a] of Object.entries({ pos: m.position, nor: m.normal, need: m.need, idx: m.index })) writeFileSync(path(WORK, `skin.${k}`), new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  console.log(`삼각형 ${(raw / 1e6).toFixed(1)}백만 → 보이는 것을 줄여 ${(first / 1e3).toFixed(0)}k → 테두리까지 ${(m.index.length / 3e3).toFixed(0)}k · 꼭짓점 ${(m.need.length / 1e3).toFixed(0)}k`);
}

export function loadSkin(name = 'skin') {
  const read = (k, Type) => {
    const b = readFileSync(path(WORK, `${name}.${k}`));
    return new Type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  return { position: read('pos', Float32Array), normal: read('nor', Float32Array), need: read('need', Float32Array), index: read('idx', Uint32Array) };
}
