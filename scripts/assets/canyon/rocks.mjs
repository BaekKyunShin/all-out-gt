// 바위.  rocks — 실제 바위 스캔 넷을 성기게 줄인 모양과, 절벽 밑 · 턱 아래 · 들의 바위 자리 → public/assets/canyon/rocks.bin (꼴: canyon/rockFile.ts, 규칙: bake/rocks.ts)
//   원본은 Poly Haven namaqualand_boulder_02~05(CC0). 색은 쓰지 않는다 — 게임이 절벽과 같은 바위 결을 입힌다.
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { ROCKS, scatterRocks } from '../../../src/render/track/scenery/canyon/bake/rocks.ts';
import { bareAt } from '../../../src/render/track/scenery/canyon/bake/ledges.ts';
import { packRocks } from '../../../src/render/track/scenery/canyon/rockFile.ts';
import { sample, slopeAt } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { OUT, addCredit, download, getJson, polyHavenAuthors } from '../lib.mjs';
import { sharedRaster } from '../land/store.mjs';
import { DIR as CACHE_DIR, SPOTS } from './plan.mjs';
import { coverOf, distance, visible } from './plants.mjs';
import { loadRaster } from './surface.mjs';

/** 모양마다 원본과 삼각형 수(차례 = bake/rocks.ts의 ROCKS). */
export const SHAPES = { rubble: ['namaqualand_boulder_02', 420], block: ['namaqualand_boulder_03', 260], boulder: ['namaqualand_boulder_04', 260], slab: ['namaqualand_boulder_05', 220] };

/** Poly Haven 스캔(1k)을 받아 둔 자리. */
export async function scan(id) {
  const dir = join(CACHE_DIR, 'scans', id);
  const main = join(dir, `${id}.gltf`);
  if (!existsSync(main)) {
    const g = (await getJson(`https://api.polyhaven.com/files/${id}`)).gltf['1k'].gltf;
    for (const [rel, f] of Object.entries(g.include ?? {})) await download(f.url, join(dir, rel));
    await download(g.url, main);
  }
  addCredit({ key: `model-${id}`, title: id, authors: await polyHavenAuthors(id), source: `https://polyhaven.com/a/${id}`, license: 'CC0' });
  return main;
}

/** 스캔 → 가장 긴 변 1m, 가운데가 원점인 성긴 겉면. */
async function shape([id, triangles]) {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(await scan(id));
  const position = [];
  const index = [];
  for (const node of doc.getRoot().listNodes()) {
    const M = node.getWorldMatrix();
    for (const p of node.getMesh()?.listPrimitives() ?? []) {
      const at = p.getAttribute('POSITION').getArray();
      const base = position.length / 3;
      for (let k = 0; k < at.length; k += 3) for (let r = 0; r < 3; r++) position.push(M[r] * at[k] + M[4 + r] * at[k + 1] + M[8 + r] * at[k + 2] + M[12 + r]);
      for (const v of p.getIndices().getArray()) index.push(base + v);
    }
  }
  // 같은 자리의 꼭짓점(그림의 이음매)을 합친다.
  const ids = new Map();
  const P = [];
  const map = Array.from({ length: position.length / 3 }, (_, v) => {
    const key = [0, 1, 2].map((c) => position[v * 3 + c].toFixed(5)).join();
    if (!ids.has(key)) {
      ids.set(key, P.length / 3);
      P.push(position[v * 3], position[v * 3 + 1], position[v * 3 + 2]);
    }
    return ids.get(key);
  });
  const lo = [0, 1, 2].map((c) => P.reduce((a, v, k) => (k % 3 === c ? Math.min(a, v) : a), Infinity));
  const hi = [0, 1, 2].map((c) => P.reduce((a, v, k) => (k % 3 === c ? Math.max(a, v) : a), -Infinity));
  const size = Math.max(...hi.map((v, c) => v - lo[c]));
  const at = Float32Array.from(P, (v, k) => (v - (lo[k % 3] + hi[k % 3]) / 2) / size);
  const tall = (hi[1] - lo[1]) / size;
  const full = Uint32Array.from(index, (v) => map[v]).filter((_, k, a) => {
    const t = k - (k % 3);
    return a[t] !== a[t + 1] && a[t + 1] !== a[t + 2] && a[t + 2] !== a[t];
  });
  const normal = new Float32Array(at.length);
  for (let t = 0; t < full.length; t += 3) {
    const [a, b, c] = [full[t] * 3, full[t + 1] * 3, full[t + 2] * 3];
    const u = [0, 1, 2].map((q) => at[b + q] - at[a + q]);
    const v = [0, 1, 2].map((q) => at[c + q] - at[a + q]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const q of [a, b, c]) for (let e = 0; e < 3; e++) normal[q + e] += n[e];
  }
  for (let k = 0; k < normal.length; k += 3) {
    const l = Math.hypot(normal[k], normal[k + 1], normal[k + 2]) || 1;
    for (let c = 0; c < 3; c++) normal[k + c] /= l;
  }
  await MeshoptSimplifier.ready;
  const [low] = MeshoptSimplifier.simplifyWithAttributes(full, at, 3, normal, 3, [0.4, 0.4, 0.4], null, triangles * 3, 1);
  // 남은 꼭짓점의 방향은 둘레 5cm의 평균(스캔의 잔 요철 하나를 물려받지 않게).
  const kept = [...new Set(low)];
  const place = new Map(kept.map((v, k) => [v, k]));
  const soft = kept.map((v) => {
    const n = [0, 0, 0];
    for (let q = 0; q < at.length; q += 3) if (Math.hypot(at[q] - at[v * 3], at[q + 1] - at[v * 3 + 1], at[q + 2] - at[v * 3 + 2]) < 0.05 && normal[q] * normal[v * 3] + normal[q + 1] * normal[v * 3 + 1] + normal[q + 2] * normal[v * 3 + 2] > 0.2) for (let c = 0; c < 3; c++) n[c] += normal[q + c];
    const l = Math.hypot(...n) || 1;
    return n.map((x) => x / l);
  });
  console.log(`  ${id}: 삼각형 ${full.length / 3} → ${low.length / 3}, 높이 ${tall.toFixed(2)}`);
  return {
    tall,
    surface: {
      position: Uint16Array.from(kept.flatMap((v) => [0, 1, 2].map((c) => Math.round((at[v * 3 + c] + 0.5) * 65000)))),
      normal: Int16Array.from(soft.flatMap((n) => n.map((v) => Math.round(v * 255)))),
      one: 255,
      // 땅에 닿는 아래쪽은 하늘이 덜 보인다.
      sky: Uint8Array.from(kept, (v) => Math.round(127 * Math.min(1, 0.5 + 0.62 * (at[v * 3 + 1] / tall + 0.5))) * 2),
      index: Uint32Array.from(low, (v) => place.get(v)),
    },
  };
}

/** 가장 가까운 절벽의 발치까지 거리와 그 높이(2m 칸): 절벽은 둘레 6m 안에서 8m 넘게 솟은 가파른 자리. */
function cliffs(h) {
  const f = 4;
  const w = Math.floor(h.w / f);
  const n = Math.floor(h.h / f);
  const low = sharedRaster(w, n, f * h.step, h.x0 + ((f - 1) / 2) * h.step, h.z0 + ((f - 1) / 2) * h.step);
  for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) {
    let v = -Infinity;
    for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) v = Math.max(v, h.data[(j * f + b) * h.w + i * f + a]);
    low.data[j * w + i] = v;
  }
  const away = new Float32Array(w * n).fill(Infinity);
  const tall = new Float32Array(w * n);
  const from = new Float32Array(w * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) {
    const y = low.data[j * w + i];
    let top = y;
    for (let b = -4; b <= 4; b++) for (let a = -4; a <= 4; a++) top = Math.max(top, low.data[Math.min(n - 1, Math.max(0, j + b)) * w + Math.min(w - 1, Math.max(0, i + a))]);
    if (top - y > 8) {
      away[j * w + i] = 0;
      tall[j * w + i] = top - y;
      from[j * w + i] = y;
    }
  }
  // 두 번 훑는 거리 변환. 발치보다 높은 곳으로는 굴러가지 않는다.
  const step = low.step;
  const pass = (j, i, list) => {
    const k = j * w + i;
    for (const [b, a, d] of list) {
      const [y, x] = [j + b, i + a];
      if (x < 0 || y < 0 || x >= w || y >= n) continue;
      const q = y * w + x;
      if (away[q] + d * step < away[k] && low.data[k] < from[q] + 3) {
        away[k] = away[q] + d * step;
        tall[k] = tall[q];
        from[k] = from[q];
      }
    }
  };
  const S = Math.SQRT2;
  for (let round = 0; round < 2; round++) {
    for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) pass(j, i, [[-1, 0, 1], [0, -1, 1], [-1, -1, S], [-1, 1, S]]);
    for (let j = n - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) pass(j, i, [[1, 0, 1], [0, 1, 1], [1, 1, S], [1, -1, S]]);
  }
  return (x, z) => {
    const i = Math.min(w - 1, Math.max(0, Math.round((x - low.x0) / step)));
    const j = Math.min(n - 1, Math.max(0, Math.round((z - low.z0) / step)));
    return { away: away[j * w + i], tall: tall[j * w + i] };
  };
}

export async function rocks() {
  const h = loadRaster('graded05');
  const contact = loadRaster('contact');
  const [cover, away, ...shapes] = await Promise.all([coverOf(), distance(), ...ROCKS.map((k) => shape(SHAPES[k]))]);
  const all = scatterRocks({
    away,
    slope: (x, z) => Math.hypot(...slopeAt(h, x, z, 1.5)),
    cliff: cliffs(h),
    ledge: (x, z) => bareAt(x, z, sample(h, x, z) - sample(contact, x, z)),
    cover: (x, z) => sample(cover, x, z),
  }, SPOTS);
  const list = await visible(all, 2.4);
  const file = join(OUT, 'canyon', 'rocks.bin');
  writeFileSync(file, packRocks(shapes, list, SPOTS));
  const big = list.filter((r) => r.h > 0.85);
  console.log(`바위 ${all.length} → 보이는 것 ${list.length} · 0.85m 넘는 것 ${big.length}(길에서 105m 안 ${big.filter((r) => away(r.x, r.z) < 92).length}) · 2m 넘는 것 ${list.filter((r) => r.h > 2).length} · ${(statSync(file).size / 1024).toFixed(0)}KB`);
}
