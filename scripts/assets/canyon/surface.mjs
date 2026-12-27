// 레이저 점 → 땅과 바위의 겉면.  surface — 코스 둘레 0.5m 격자의 높이(rock05)와 되살린 바위 표시(rockmask). 원리는 bake/restore.ts.
import { sample } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { restoreRock, topSurface } from '../../../src/render/track/scenery/canyon/bake/restore.ts';
import { ORIGIN } from '../../../src/render/track/scenery/canyon/bake/geo.ts';
import { sharedRaster, store } from '../land/store.mjs';
import { points } from './ept.mjs';
import { dem } from './fetch.mjs';
import { NEAR, POINTS, WORK } from './plan.mjs';

export const { saveRaster, loadRaster } = store(WORK);
export const STEP = 0.5;

/** 지형 자료(해발 → 코스 높이). */
export async function groundOf(name) {
  const r = await dem(name);
  for (let k = 0; k < r.data.length; k++) r.data[k] -= ORIGIN.y;
  return r;
}

export async function surface() {
  const ground = await groundOf('near');
  const at = points('near', POINTS.near.box, POINTS.near.depth);
  const r = sharedRaster((NEAR.x1 - NEAR.x0) / STEP, (NEAR.z1 - NEAR.z0) / STEP, STEP, NEAR.x0 + STEP / 2, NEAR.z0 + STEP / 2);
  topSurface(await at, r);
  const { height, rock } = restoreRock(r, (x, z) => sample(ground, x, z));
  let up = 0;
  let most = 0;
  for (let c = 0; c < rock.length; c++) {
    if (!rock[c]) continue;
    up++;
    const i = c % r.w;
    most = Math.max(most, height.data[c] - sample(ground, r.x0 + i * STEP, r.z0 + ((c - i) / r.w) * STEP));
  }
  saveRaster('dem1', ground);
  saveRaster('rock05', height);
  saveRaster('rockmask', { ...height, data: rock });
  console.log(`되살린 바위 ${((up * STEP * STEP) / 1e4).toFixed(1)}ha · 가장 많이 되찾은 높이 ${most.toFixed(0)}m`);
}
