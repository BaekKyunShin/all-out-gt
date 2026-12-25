// 먼 산: 보이는 땅만 조각으로 펴고(charts) 화면 오차로 격자를 나눈다(farMesh) → 조각마다 색·빛을 굽는다.
//   far-mesh  — far.json(조각·메시 메타) · far.vtx · far.idx
//   far-paint — 층마다 색(far_color) · 해 닿는 정도 낮·노을·밤(far_day …) · 하늘 보임(far_sky) · 눈 덮임(far_snow). 빛은 제곱근으로 담는다(어두운 쪽이 8비트에서 계단지지 않게)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gradeAlp, gradeRock } from '../../../src/render/track/scenery/alpine/bake/albedo.ts';
import { chartPoint, packCharts, planCharts } from '../../../src/render/track/scenery/alpine/bake/charts.ts';
import { buildFarMesh } from '../../../src/render/track/scenery/alpine/bake/farMesh.ts';
import { direction, skyShare, snowCover } from '../../../src/render/track/scenery/land/bake/light.ts';
import { sample } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { cliffGrain, pickRock, rockDetail, steepness, stretched, wander } from '../../../src/render/track/scenery/alpine/bake/rock.ts';
import { behind, spread } from '../../../src/render/track/scenery/land/bake/viewshed.ts';
import { LIN, share, toSrgb } from './color.mjs';
import { files } from './fetch.mjs';
import { suns } from './ground.mjs';
import { FAR, NEAR } from './plan.mjs';
import { loadRaster, readTile, saveRaster, sharedRaster, WORK } from './store.mjs';
import { parallel } from '../land/workers.mjs';

const ME = import.meta.url;

/** 텍스처 한 층의 한 변(칸)과, 조각마다 이웃까지 채우는 가장자리(밉맵 세 단계까지 번지지 않게). */
export const SIDE = 2048;
const PAD = 8;
/** 출발 전 영상에서만 보이는 땅은 길에서 보이는 땅보다 이만큼 성기게(몇 초 스쳐 간다). */
const AIR_COARSE = 3;
const CENTER = [NEAR.x0 + NEAR.cells / 2, NEAR.z0 + NEAR.cells / 2];
const HOLE = { x0: NEAR.x0, z0: NEAR.z0, x1: NEAR.x0 + NEAR.cells, z1: NEAR.z0 + NEAR.cells };

/** 먼 산 격자점(4m)의 높이와 화면 한 픽셀 크기. 가까운 땅과 만나는 가장자리는 깎은 땅의 높이를 따른다. */
export function farGrid(coarse = AIR_COARSE) {
  const n = FAR.size / FAR.step + 1;
  const h = sharedRaster(n, n, FAR.step, FAR.x0, FAR.z0);
  const need = sharedRaster(n, n, FAR.step, FAR.x0, FAR.z0);
  const h2 = loadRaster('h2');
  const near = loadRaster('near1');
  // 훑는 선 사이로 빠진 칸과 능선 바로 뒤까지(두 칸) 보이는 것으로 친다.
  const seen = behind(spread(loadRaster('need4'), 2), spread(loadRaster('air4'), 2), coarse);
  const x1 = NEAR.x0 + NEAR.cells;
  const z1 = NEAR.z0 + NEAR.cells;
  for (let j = 0; j < n; j++) {
    const z = FAR.z0 + j * FAR.step;
    for (let i = 0; i < n; i++) {
      const x = FAR.x0 + i * FAR.step;
      const inside = x >= NEAR.x0 && x <= x1 && z >= NEAR.z0 && z <= z1;
      h.data[j * n + i] = sample(inside ? near : h2, x, z);
      const a = Math.round((x - seen.x0) / seen.step);
      const b = Math.round((z - seen.z0) / seen.step);
      const hidden = (x > NEAR.x0 && x < x1 && z > NEAR.z0 && z < z1) || a < 0 || b < 0 || a >= seen.w || b >= seen.h;
      need.data[j * n + i] = hidden ? Infinity : seen.data[b * seen.w + a];
    }
  }
  return { h, need };
}

export function planFar({ h, need }, finest, limit) {
  const wanted = { ...need, data: need.data.map((v) => Math.max(v, finest)) };
  const charts = planCharts(h, wanted, { maxPixels: 1024, pad: PAD, minSize: 64, maxSize: 2048 });
  const layers = packCharts(charts, SIDE);
  const mesh = buildFarMesh(h, need, charts, {
    limit, side: SIDE, sectors: 8, skirt: 12, center: CENTER, hole: HOLE });
  return { charts, layers, mesh };
}

const coarser = ({ h, need }, o) => {
  const { charts } = JSON.parse(readFileSync(join(WORK, 'far.json'), 'utf8'));
  return buildFarMesh(h, need, charts, { side: SIDE, center: CENTER, hole: HOLE, ...o });
};

/** 낮음 품질의 산: 화면 오차 한도를 두 픽셀 → 여섯 픽셀로(같은 조각·텍스처). */
export const farLite = (grid) => coarser(grid, { limit: 6, sectors: 8, skirt: 16 });

/** 차에 비치는 풍경용 성긴 산. */
export const farLow = (grid) => coarser(grid, { limit: 14, sectors: 1, skirt: 30 });

export async function farMesh() {
  const grid = farGrid();
  const { charts, layers, mesh } = planFar(grid, 1, 2);
  const { vertices, index, ...meta } = mesh;
  writeFileSync(join(WORK, 'far.vtx'), vertices);
  writeFileSync(join(WORK, 'far.idx'), new Uint8Array(index.buffer));
  writeFileSync(join(WORK, 'far.json'), JSON.stringify({ side: SIDE, layers, charts, mesh: meta }));
  console.log(`조각 ${charts.length} · ${SIDE}² 층 ${layers} · 꼭짓점 ${vertices.length / 16} · 삼각형 ${index.length / 3}`);
}

/** 1km 칸 이름 → 칸 표의 자리. */
const TILE0 = { e: 2638, n: 1156, w: 19 };
const tileIndex = (x, z) => (Math.floor((1165171.06 - z) / 1000) - TILE0.n) * TILE0.w + Math.floor((x + 2647211.97) / 1000) - TILE0.e;

/** 자세한 칸이 있으면 그것, 없으면 전체 격자를 읽는 함수. */
export function finest(tiles, whole) {
  return (x, z, c = 0) => {
    const t = tiles[tileIndex(x, z)];
    return sample(t ?? whole, x, z, c);
  };
}

/** 게임 모든 단계가 같이 읽는 원본: 높이(0.5m 칸 + 2m 전체)와 색(0.25·0.5m 칸 + 2m 전체), 시간대별 산 그림자. */
export async function sources() {
  const { tiles } = JSON.parse(readFileSync(join(WORK, 'view.json'), 'utf8'));
  const heights = new Array(TILE0.w ** 2).fill(null);
  const colors = new Array(TILE0.w ** 2).fill(null);
  await Promise.all(tiles.map(async ({ tile }) => {
    const [e, n] = tile.split('_').map(Number);
    const at = (n - TILE0.n) * TILE0.w + e - TILE0.e;
    if (existsSync(files.h05(tile))) {
      const t = await readTile(files.h05(tile), tile);
      for (let k = 0; k < t.data.length; k++) t.data[k] -= 1240;
      heights[at] = share(t);
    }
    if (existsSync(join(WORK, `albedo_${tile}.json`))) colors[at] = loadRaster(`albedo_${tile}`);
  }));
  const s = await suns();
  return {
    heights, colors, h2: loadRaster('h2'), albedo2: loadRaster('albedo2'),
    suns: Object.entries(s).map(([t, { az, el }]) => ({ t, dir: direction(az, el), lit: loadRaster(`lit_${t}`) })),
  };
}

/** 결을 빌릴 바위: 가장 크게 보이는 벽(메텐베르크)의 칸에서 고른다. */
const ROCK_TILE = '2649_1164';

export function rockPatch() {
  const t = loadRaster(`albedo_${ROCK_TILE}`);
  const cut = Math.round(0.5 / t.step);
  const n = Math.floor(t.w / cut);
  const r = { w: n, h: n, ch: 3, step: 0.5, x0: t.x0, z0: t.z0, data: new Float32Array(n * n * 3) };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) {
    let v = 0;
    for (let q = 0; q < cut * cut; q++) v += LIN[t.data[((j * cut + Math.floor(q / cut)) * t.w + i * cut + (q % cut)) * 3 + a]];
    r.data[(j * n + i) * 3 + a] = v / cut ** 2;
  }
  const p = pickRock(r, 400);
  console.log(`바위 결을 빌린 자리 ${p.x.toFixed(0)}, ${p.z.toFixed(0)}`);
  return rockDetail(r, p.x, p.z, 400);
}

const SUB = 3;
/** 가파른 벽의 평균색: 벽을 따라 옆으로 이만큼(m)씩 떨어진 자리들. */
const ALONG = [-14, -9, -5, -2, 0, 2, 5, 9, 14];

export function paintJob({ k }, { charts, side, src, color, light, rock }) {
  const c = charts[k];
  const height = finest(src.heights, src.h2);
  const albedo = finest(src.colors, src.albedo2);
  const e = Math.min(2, Math.max(0.75, c.texel * 0.4));
  const base = c.layer * side * side;
  const rgb = [0, 0, 0];
  const sun = [0, 0, 0];
  for (let j = 0; j < c.h; j++) {
    for (let i = 0; i < c.w; i++) {
      rgb.fill(0);
      sun.fill(0);
      let snow = 0;
      let sky = 1;
      const nm = [0, 0, 0];
      for (let q = 0; q < SUB * SUB; q++) {
        const u = (i + ((q % SUB) + 0.5) / SUB) / c.w;
        const v = (j + (Math.floor(q / SUB) + 0.5) / SUB) / c.h;
        const [x, y, z] = chartPoint(c, height, u, v, Math.max(2, c.texel));
        let dx = (height(x + e, z) - height(x - e, z)) / (2 * e);
        let dz = (height(x, z + e) - height(x, z - e)) / (2 * e);
        let l = Math.sqrt(dx * dx + 1 + dz * dz);
        const steep = steepness(1 / l);
        let grain = 1;
        const a0 = u * c.w * c.texel + k * 37;
        const b0 = v * c.h * c.texel + k * 53;
        const drift = stretched(1 / l) * wander(a0, b0);
        const g0 = Math.sqrt(dx * dx + dz * dz) || 1;
        // 색·빛을 읽는 자리: 벽에서는 등고선을 따라 비켜, 아래로 이어지는 띠를 끊는다.
        const xs = x - (dz / g0) * drift;
        const zs = z + (dx / g0) * drift;
        if (steep > 0) {
          // 높이 자료도 벽에서는 세로로 늘어진다 → 넓게 재고, 모자란 요철은 바위 결로.
          const w = e + 8 * steep;
          dx = (height(xs + w, zs) - height(xs - w, zs)) / (2 * w);
          dz = (height(xs, zs + w) - height(xs, zs - w)) / (2 * w);
          l = Math.sqrt(dx * dx + 1 + dz * dz);
          grain = 1 + (cliffGrain(rock, x, y, z, dx, dz) - 1) * steep;
        }
        nm[0] -= dx / l;
        nm[1] += 1 / l;
        nm[2] -= dz / l;
        const g = Math.sqrt(dx * dx + dz * dz) || 1;
        for (let a = 0; a < 3; a++) {
          let v0 = LIN[Math.round(albedo(xs, zs, a))];
          if (steep > 0) {
            let m = 0;
            for (const d of ALONG) m += LIN[Math.round(albedo(xs - (dz / g) * d, zs + (dx / g) * d, a))];
            v0 += ((m / ALONG.length) * grain - v0) * steep;
          }
          rgb[a] += v0;
        }
        for (let a = 0; a < 3; a++) {
          const d = src.suns[a].dir;
          const ndl = (-dx * d[0] + d[1] - dz * d[2]) / l;
          if (ndl > 0) sun[a] += (ndl * grain * sample(src.suns[a].lit, xs, zs)) / 255;
        }
        snow += snowCover(1 / l, 1);
        if (q === (SUB * SUB - 1) / 2) sky = [xs, y, zs];
      }
      const nl = Math.hypot(nm[0], nm[1], nm[2]);
      const open = Math.min(1, skyShare(height, sky[0], sky[2], [nm[0] / nl, nm[1] / nl, nm[2] / nl], { dirs: 12, reach: 3000, first: Math.max(1.5, c.texel) }));
      const o = base + (c.py + j) * side + c.px + i;
      const m = SUB * SUB;
      for (let a = 0; a < 3; a++) rgb[a] /= m;
      gradeRock(rgb);
      gradeAlp(rgb, nm[1] / nl);
      for (let a = 0; a < 3; a++) {
        color.data[o * 3 + a] = Math.round(255 * toSrgb(Math.min(1, rgb[a])));
        light[a].data[o] = Math.round(255 * Math.sqrt(Math.min(1, sun[a] / m)));
      }
      light[3].data[o] = Math.round(255 * Math.sqrt(open));
      light[4].data[o] = Math.round(255 * (snow / m) * Math.min(1, open * 1.6));
    }
  }
}

export async function farPaint() {
  const { charts, layers, side } = JSON.parse(readFileSync(join(WORK, 'far.json'), 'utf8'));
  const src = await sources();
  const mk = (ch) => sharedRaster(side, side * layers, 1, 0, 0, ch, 'u8');
  const color = mk(3);
  const light = [mk(1), mk(1), mk(1), mk(1), mk(1)];
  // 큰 조각부터 나눠 줘야 끝이 고르게 난다.
  const jobs = charts.map((c, k) => ({ k, px: c.w * c.h })).sort((a, b) => b.px - a.px);
  await parallel(ME, 'paintJob', jobs, { charts, side, src, color, light, rock: rockPatch() }, 12);
  saveRaster('far_color', color);
  ['day', 'sunset', 'night', 'sky', 'snow'].forEach((n, k) => saveRaster(`far_${n}`, light[k]));
}
