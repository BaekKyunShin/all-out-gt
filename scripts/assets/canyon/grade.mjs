// 도로에 맞춘 땅.  grade — 깎고 돋운 높이(graded05, 0.5m) · 깎은 깊이(cut05) · 벽까지 거리(away05)와 벽 안쪽 깊이(under05) · 얇은 층과 큰 절벽의 경계 높이(contact, 8m). 원리는 bake/grade.ts·strata.ts.
import { join } from 'node:path';
import { runnerImport } from 'vite';
import { grade as gradeRoad } from '../../../src/render/track/scenery/canyon/bake/grade.ts';
import { terrace } from '../../../src/render/track/scenery/canyon/bake/ledges.ts';
import { wallFoot } from '../../../src/render/track/scenery/canyon/bake/strata.ts';
import { loadRaster, saveRaster } from './surface.mjs';

const ROOT = process.cwd();

/** 게임 코드의 import에는 확장자가 없어 Node가 바로 못 읽는다 → Vite로 부른다. */
export const game = async (f) => (await runnerImport(join(ROOT, f), { root: ROOT, configFile: false, logLevel: 'error' })).module;
export const canyonDef = async () => (await game('src/data/tracks/canyon.ts')).CANYON_CIRCUIT;

/** 코스 1m마다. left·right는 땅을 노면 높이로 고르는 데까지(벽 + 관중석·피트 부지)다. */
export async function course() {
  const [def, { buildTrack }, { padDepth }] = await Promise.all([canyonDef(), game('src/sim/track/track.ts'), game('src/render/track/scenery/canyon/site.ts')]);
  const t = buildTrack(def.layout);
  return Array.from({ length: t.count }, (_, i) => {
    const l = Math.hypot(t.lx[i], t.lz[i]);
    const s = ((i * t.spacing - def.startS + t.length * 1.5) % t.length) - t.length / 2;
    return { x: t.px[i], y: t.py[i], z: t.pz[i], lx: t.lx[i] / l, lz: t.lz[i] / l, slope: t.ly[i] / l, half: t.halfWidth[i], left: t.wallLeft[i] + padDepth(s, 1), right: t.wallRight[i] + padDepth(s, -1) };
  });
}

export async function grade() {
  const h = loadRaster('rock05');
  const contact = wallFoot(h);
  const g = gradeRoad(h, await course(), contact);
  terrace(g.height, contact, g.away);
  saveRaster('contact', contact);
  saveRaster('graded05', g.height);
  saveRaster('cut05', g.cut);
  saveRaster('away05', g.away);
  saveRaster('under05', g.under);
  let deep = 0;
  let high = 0;
  for (const v of g.cut.data) {
    deep = Math.max(deep, v);
    high = Math.min(high, v);
  }
  const c = [...contact.data].sort((a, b) => a - b);
  console.log(`깎음 최대 ${deep.toFixed(1)}m · 돋움 최대 ${(-high).toFixed(1)}m · 층 경계 높이 ${c[Math.floor(c.length * 0.1)].toFixed(0)}~${c[Math.floor(c.length * 0.9)].toFixed(0)}m`);
}
