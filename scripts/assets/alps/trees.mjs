// 나무 자리(houses 단계 다음 — 집에 파고드는 나무를 뺀다): 표면 높이(라이다)의 꼭대기마다 한 그루 → public/assets/alps/trees.bin + src/data/alpsTreeSpots.json. 실제 숲의 자리와 키 그대로다.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { roomTo } from '../../../src/render/track/scenery/alpine/bake/houses.ts';
import { sample, slopeAt } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { findTreetops, packTrees, placeTrees } from '../../../src/render/track/scenery/alpine/bake/treetops.ts';
import { viewshed } from '../../../src/render/track/scenery/land/bake/viewshed.ts';
import { OUT, ROOT } from '../lib.mjs';
import { LIN } from './color.mjs';
import { course, game } from './ground.mjs';
import { NEAR, PIXEL } from './plan.mjs';
import { loadRaster, sharedRaster } from './store.mjs';
import { parallel } from '../land/workers.mjs';

/** 숲을 반만 막힌 것으로 치고 본 화면(앞 나무 사이로 뒤가 보인다). */
export function seenJob({ eyes, share }, { h }) {
  share.data.set(viewshed(h, eyes, { azimuths: 3600, near: 6, far: 5200, pixel: PIXEL }).share.data);
}

export async function trees() {
  const canopy = loadRaster('canopy');
  const g4 = loadRaster('g4');
  const near = loadRaster('near1');
  const road = await course();
  const inNear = (x, z) => x > NEAR.x0 + 2 && z > NEAR.z0 + 2 && x < NEAR.x0 + NEAR.cells - 2 && z < NEAR.z0 + NEAR.cells - 2;
  const inside = (x, z) => x > canopy.x0 && z > canopy.z0 && x < canopy.x0 + canopy.w - 1 && z < canopy.z0 + canopy.h - 1;
  const top = sharedRaster(g4.w, g4.h, 4, g4.x0, g4.z0);
  for (let j = 0; j < g4.h; j++) for (let i = 0; i < g4.w; i++) {
    const x = g4.x0 + i * 4;
    const z = g4.z0 + j * 4;
    top.data[j * g4.w + i] = g4.data[j * g4.w + i] + (inside(x, z) ? sample(canopy, x, z) / 4 * 0.6 : 0);
  }
  const jobs = Array.from({ length: 10 }, (_, g) => ({
    eyes: Array.from({ length: 6 }, (_, k) => road[Math.floor(((g * 6 + k) * road.length) / 60)]).map((p) => ({ x: p.x, y: p.y + 3, z: p.z })),
    share: sharedRaster(g4.w, g4.h, 4, g4.x0, g4.z0),
  }));
  await parallel(import.meta.url, 'seenJob', jobs, { h: top }, 10);
  const seenAt = (x, z) => {
    const i = Math.round((x - g4.x0) / 4);
    const j = Math.round((z - g4.z0) / 4);
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) for (const q of jobs) if (q.share.data[(j + b) * g4.w + i + a] > 0) return true;
    return false;
  };
  const wall = (x, z) => {
    let best = Infinity;
    let at = null;
    for (let k = 0; k < road.length; k += 2) {
      const d = (road[k].x - x) ** 2 + (road[k].z - z) ** 2;
      if (d < best) {
        best = d;
        at = road[k];
      }
    }
    const side = (x - at.x) * at.lx + (z - at.z) * at.lz;
    return Math.sqrt(best) - (side > 0 ? at.left : at.right);
  };
  const colour = loadRaster('albedo2');
  const suns = ['day', 'sunset', 'night'].map((t) => loadRaster(`lit_${t}`));
  // 넓은 잎은 가문비나무보다 밝다(골짜기 개울가). 한 그루씩이 아니라 둘레 10m의 색으로 가른다.
  const leaf = (x, z) => {
    let g = 0;
    for (let q = 0; q < 9; q++) g += LIN[Math.round(sample(colour, x + ((q % 3) - 1) * 5, z + (Math.floor(q / 3) - 1) * 5, 1))] / 9;
    return g > 0.135 ? 1 : 0;
  };
  // 지붕을 거른 뒤에도 남는 것(전봇대·바위): 푸르지 않으면 나무가 아니다.
  const green = (x, z) => LIN[Math.round(sample(colour, x, z, 1))] > LIN[Math.round(sample(colour, x, z, 0))] * 1.02;
  const { unpackHouses } = await game('src/render/track/scenery/alpine/houses.ts');
  const { spots } = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'alpsHouses.json'), 'utf8'));
  const homes = unpackHouses(readFileSync(join(OUT, 'alps', 'houses.bin')), spots);
  const room = (x, z) => homes.reduce((d, h) => (Math.abs(h.x - x) < 40 && Math.abs(h.z - z) < 40 ? Math.min(d, roomTo(h, x, z)) : d), Infinity);
  const tops = findTreetops(canopy);
  const list = placeTrees(tops.filter((t) => green(t.x, t.z)), {
    ground: (x, z) => sample(inNear(x, z) ? near : g4, x, z),
    steep: (x, z) => Math.hypot(...slopeAt(inNear(x, z) ? near : g4, x, z, 4)),
    away: wall,
    room,
    seen: seenAt,
    leaf,
    lit: suns.map((r) => (x, z) => sample(r, x, z) / 255),
  });
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const t of list) {
    y0 = Math.min(y0, t.y);
    y1 = Math.max(y1, t.y);
  }
  const box = { x0: canopy.x0, z0: canopy.z0, w: canopy.w, h: canopy.h, y0, dy: y1 - y0 };
  writeFileSync(join(OUT, 'alps', 'trees.bin'), packTrees(list, box));
  const within = (d) => list.findIndex((t) => t.away > d);
  writeFileSync(join(ROOT, 'src', 'data', 'alpsTreeSpots.json'), JSON.stringify({ count: list.length, box, within: { 120: within(120), 900: within(900) } }) + '\n');
  const hs = list.map((t) => t.h).sort((a, b) => a - b);
  console.log(`꼭대기 ${tops.length} → 보이는 나무 ${list.length} · 넓은 잎 ${list.filter((t) => t.leaf).length} · 키 가운데 ${hs[hs.length >> 1]}m · 120m 안 ${within(120)} · 900m 안 ${within(900)}`);
}
