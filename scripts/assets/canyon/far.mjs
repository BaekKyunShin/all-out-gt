// 코스 둘레 밖의 땅.
//   land — 고리(2m, 레이저 점에서 되살린 바위탑)와 9km까지의 지형을 한 격자로(land4, 4m) · 고리의 높이(ring2)와 층 경계(contactRing)
//   ring — 고리(2m 부피)와 그 너머(16m 부피)의 겉면을 코스에서 보이는 것만 → far.{pos,nor,need,idx}
import { writeFileSync } from 'node:fs';
import { join as path } from 'node:path';
import { MeshoptSimplifier } from 'meshoptimizer';
import { isosurface } from '../../../src/render/track/scenery/canyon/bake/isosurface.ts';
import { group, join, normalsOf, pick, rim, settle, shrink, solid } from '../../../src/render/track/scenery/canyon/bake/reduce.ts';
import { lowSurface, restoreRock, topSurface } from '../../../src/render/track/scenery/canyon/bake/restore.ts';
import { cliffsOf } from '../../../src/render/track/scenery/canyon/bake/patches.ts';
import { Sight } from '../../../src/render/track/scenery/canyon/bake/sight.ts';
import { wallFoot } from '../../../src/render/track/scenery/canyon/bake/strata.ts';
import { halve, peakIn, sample } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { sharedRaster } from '../land/store.mjs';
import { parallel } from '../land/workers.mjs';
import { points } from './ept.mjs';
import { errorIn, eyes, isWall, steepOn } from './mesh.mjs';
import { DEM, PIXEL, POINTS, RING, SHELL, WORK } from './plan.mjs';
import { groundOf, loadRaster, saveRaster } from './surface.mjs';

const ME = import.meta.url;
const inside = (x, z, pad = 0) => x > SHELL.x0 + pad && x < SHELL.x1 - pad && z > SHELL.z0 + pad && z < SHELL.z1 - pad;

export async function land() {
  const far = await groundOf('far');
  const at = points('ring', POINTS.ring.box, POINTS.ring.depth);
  const { box } = POINTS.ring;
  const s = RING.voxel;
  const grid = () => sharedRaster((box.x1 - box.x0) / s, (box.z1 - box.z0) / s, s, box.x0 + s / 2, box.z0 + s / 2);
  const { height, rock } = restoreRock(topSurface(await at, grid()), (x, z) => sample(far, x, z), lowSurface(await at, grid()));
  const near = loadRaster('graded05');
  // 코스 둘레는 깎고 돋운 땅으로 바꾼다(가림을 셈할 때 쓴다).
  for (let j = 0; j < height.h; j++) for (let i = 0; i < height.w; i++) {
    const [x, z] = [height.x0 + i * s, height.z0 + j * s];
    const v = inside(x, z) ? peakIn(near, x, z, s) : undefined;
    if (v !== undefined) height.data[j * height.w + i] = v;
  }
  for (let j = 0; j < far.h; j++) for (let i = 0; i < far.w; i++) {
    const v = peakIn(height, far.x0 + i * far.step, far.z0 + j * far.step, far.step);
    if (v !== undefined) far.data[j * far.w + i] = v;
  }
  saveRaster('land4', far);
  saveRaster('ring2', { ...height, data: Float32Array.from(height.data) });
  saveRaster('contactRing', wallFoot(height));
  console.log(`고리에서 되살린 바위 ${((rock.reduce((a, v) => a + v, 0) * s * s) / 1e4).toFixed(0)}ha`);
}

let sight;
export async function ringJob({ x0, z0, x1, z1, s, wide }, { ring, rough, low, look }) {
  await MeshoptSimplifier.ready;
  sight ??= new Sight(low, look, PIXEL);
  const h = wide ? rough : ring;
  const m = isosurface(h, { x0, z0, x1, z1 }, s, wide ? 12 : 1.6);
  const normal = normalsOf(m);
  const p = m.position;
  const n = p.length / 3;
  const need = new Float32Array(n).fill(Infinity);
  const lumps = new Map();
  // 보이는 곳의 가장자리가 들쭉날쭉하면 줄여도 삼각형이 남는다 → 크게 묶어 본다.
  const lump = s * 18;
  const off = wide ? 26 : 9;
  for (let v = 0; v < n; v++) {
    const key = `${Math.floor(p[v * 3] / lump)}_${Math.floor(p[v * 3 + 1] / lump)}_${Math.floor(p[v * 3 + 2] / lump)}`;
    (lumps.get(key) ?? lumps.set(key, []).get(key)).push(v);
  }
  const found = new Map();
  for (const [key, list] of lumps) {
    const a = list[0] * 3;
    const order = sight.order([p[a], p[a + 1], p[a + 2]]);
    let best = Infinity;
    for (let q = 0; q < 14; q++) {
      const v = list[Math.floor((q + 0.5) * list.length / 14)] * 3;
      // 가림을 보는 격자(4m)가 성겨 벽의 면은 그 칸 속에 묻힌다 → 면에서 떨어진 자리에서 본다.
      best = Math.min(best, sight.need([p[v] + normal[v] * off, p[v + 1] + 1.5, p[v + 2] + normal[v + 2] * off], [normal[v], normal[v + 1], normal[v + 2]], order));
    }
    found.set(key, best);
  }
  // 표본 몇 개로 놓친 덩어리(지평선에 얇게 걸친 먼 땅): 보이는 덩어리와 맞닿아 있으면 남긴다 — 빼면 그 자리로 하늘이 비친다.
  for (const [key, list] of lumps) {
    let best = found.get(key);
    if (best === Infinity && wide) {
      const [i, j, k] = key.split('_').map(Number);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) best = Math.min(best, found.get(`${i + a}_${j + b}_${k + c}`) ?? Infinity);
    }
    for (const v of list) need[v] = best;
  }
  const seen = [];
  for (let t = 0; t < m.index.length; t += 3) if (Math.min(need[m.index[t]], need[m.index[t + 1]], need[m.index[t + 2]]) < Infinity) seen.push(m.index[t], m.index[t + 1], m.index[t + 2]);
  const kept = pick({ ...m, normal, need, lock: rim(m) }, seen);
  return kept.index.length ? shrink(kept, errorIn(kept.need, 5, 1, 40)) : kept;
}

export async function ring() {
  const h = loadRaster('ring2');
  const l4 = loadRaster('land4');
  const contactRing = loadRaster('contactRing');
  // 코스 둘레와 맞닿는 자리: 고리를 조금 안쪽까지 밀어 넣고 그만큼 내려 둔다(두 메시의 촘촘함이 달라 생기는 틈을 덮는다).
  for (let j = 0; j < h.h; j++) for (let i = 0; i < h.w; i++) if (inside(h.x0 + i * h.step, h.z0 + j * h.step, 1)) h.data[j * h.w + i] -= 2.5;
  let rough = l4;
  for (let k = 0; k < 2; k++) rough = halve(rough);
  const rr = sharedRaster(rough.w, rough.h, rough.step, rough.x0, rough.z0);
  rr.data.set(rough.data);
  for (let j = 0; j < rr.h; j++) for (let i = 0; i < rr.w; i++) {
    const x = rr.x0 + i * rr.step;
    const z = rr.z0 + j * rr.step;
    if (x > RING.x0 + 4 && x < RING.x1 - 4 && z > RING.z0 + 4 && z < RING.z1 - 4) rr.data[j * rr.w + i] -= 14;
  }
  const look = (await eyes()).filter((_, k) => k % 3 === 0);
  const jobs = [];
  const LAP = 8;
  for (let z0 = RING.z0; z0 < RING.z1; z0 += RING.tile) for (let x0 = RING.x0; x0 < RING.x1; x0 += RING.tile) {
    const [x1, z1] = [x0 + RING.tile, z0 + RING.tile];
    if (inside((x0 + x1) / 2, (z0 + z1) / 2)) continue;
    const beside = z1 > SHELL.z0 && z0 < SHELL.z1;
    const above = x1 > SHELL.x0 && x0 < SHELL.x1;
    jobs.push({ x0: beside && x0 === SHELL.x1 ? x0 - LAP : x0, x1: beside && x1 === SHELL.x0 ? x1 + LAP : x1, z0: above && z0 === SHELL.z1 ? z0 - LAP : z0, z1: above && z1 === SHELL.z0 ? z1 + LAP : z1, s: RING.voxel });
  }
  // 그 너머: 16m 부피.
  const W = 16;
  const edge = Math.floor(-DEM.far.x0 / W) * W - 64;
  const T = 1536;
  const LAP2 = 64;
  const [ax, bx, az, bz] = [Math.ceil(RING.x0 / W) * W + LAP2, Math.floor(RING.x1 / W) * W - LAP2, Math.ceil(RING.z0 / W) * W + LAP2, Math.floor(RING.z1 / W) * W - LAP2];
  const cutX = [-edge, ax, bx, edge];
  const cutZ = [-edge, az, bz, edge];
  for (let c = 0; c < 3; c++) for (let q = 0; q < 3; q++) {
    if (c === 1 && q === 1) continue;
    for (let z0 = cutZ[c]; z0 < cutZ[c + 1]; z0 += T) for (let x0 = cutX[q]; x0 < cutX[q + 1]; x0 += T) jobs.push({ x0, z0, x1: Math.min(cutX[q + 1], x0 + T), z1: Math.min(cutZ[c + 1], z0 + T), s: W, wide: true });
  }
  const parts = await parallel(ME, 'ringJob', jobs, { ring: h, rough: rr, low: l4, look }, 12);
  await MeshoptSimplifier.ready;
  let m = join(parts.filter((q) => q.index.length > 0));
  const first = m.index.length / 3;
  m.need = settle(m, 60);
  for (const [size, offset] of [[RING.tile, RING.tile / 2], [RING.tile * 2, RING.tile / 4], [RING.tile * 2, 0]]) m = join(group(m, size, offset).map((q) => shrink(q, errorIn(q.need, 5, 1, 40))));
  // 땅만 더 줄인다(윤곽을 만드는 절벽은 둔다).
  for (const offset of [0, RING.tile / 2]) {
    const cliff = cliffsOf(m, steepOn(contactRing));
    m = join(group(m, RING.tile * 2, offset, (t) => cliff[t]).map((q) => (isWall(q) ? q : shrink(q, errorIn(q.need, 9, 2, 60), 0.08))));
  }
  m = solid(m);
  for (const [k, a] of Object.entries({ pos: m.position, nor: m.normal, need: m.need, idx: m.index })) writeFileSync(path(WORK, `far.${k}`), new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  console.log(`먼 땅 삼각형 ${(first / 1e3).toFixed(0)}k → ${(m.index.length / 3e3).toFixed(0)}k · 꼭짓점 ${(m.need.length / 1e3).toFixed(0)}k`);
}
