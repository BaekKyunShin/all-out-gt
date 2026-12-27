// USGS 3DEP 공개 점 구름(EPT, 열쇠 없음)에서 네모 하나의 점을 받아 코스 세계 좌표로 저장한다(.assets-cache/canyon/work/points_<이름>.f32 — x·y·z).
// 조각(노드)은 깊을수록 촘촘하다: 깊이 d의 점 간격 ≈ 196km ÷ 2^d ÷ 128(깊이 10 = 1.5m, 11 = 0.75m, 12 = 0.37m). 네모에 걸친 조각을 뿌리부터 maxDepth까지 모두 모은다.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ORIGIN, toEast, toWorld, utmToWeb, webToUtm } from '../../../src/render/track/scenery/canyon/bake/geo.ts';
import { DIR, WORK } from './plan.mjs';

const ROOT = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/UT_FlamingGorge_5_2020/';
const { LazPerf } = createRequire(import.meta.url)('laz-perf');

async function get(path) {
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(ROOT + path, { signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`${r.status} ${path}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (k === 4) throw e;
      await new Promise((ok) => setTimeout(ok, 700 * (k + 1)));
    }
  }
}

async function pool(items, n, run) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await run(items[i++]);
  }));
}

/** 네모(세계 좌표)에 걸친 조각 이름과 점 수. */
async function nodesIn(meta, web, maxDepth) {
  const { bounds: b } = meta;
  const touches = (key) => {
    const [d, x, y] = key.split('-').map(Number);
    const s = (b[3] - b[0]) / 2 ** d;
    const [x0, y0] = [b[0] + x * s, b[1] + y * s];
    return d <= maxDepth && x0 < web[2] && x0 + s > web[0] && y0 < web[3] && y0 + s > web[1];
  };
  const found = new Map();
  let todo = ['0-0-0-0'];
  while (todo.length > 0) {
    const next = [];
    await pool(todo, 16, async (root) => {
      for (const [key, count] of Object.entries(JSON.parse(await get(`ept-hierarchy/${root}.json`)))) {
        if (!touches(key)) continue;
        if (count === -1) next.push(key);
        else if (count > 0) found.set(key, count);
      }
    });
    todo = next;
  }
  return found;
}

/** 조각 하나를 푼다 → 네모 안의 점(세계 좌표). */
function decode(lp, buf, box, out) {
  const file = lp._malloc(buf.length);
  lp.HEAPU8.set(buf, file);
  const zip = new lp.LASZip();
  zip.open(file, buf.length);
  const n = zip.getCount();
  const point = lp._malloc(zip.getPointLength());
  const scale = [0, 1, 2].map((c) => buf.readDoubleLE(131 + c * 8));
  const offset = [0, 1, 2].map((c) => buf.readDoubleLE(155 + c * 8));
  for (let k = 0; k < n; k++) {
    zip.getPoint(point);
    const at = point >> 2;
    const [e, north] = webToUtm(lp.HEAP32[at] * scale[0] + offset[0], lp.HEAP32[at + 1] * scale[1] + offset[1]);
    const [x, z] = toWorld(e, north);
    if (x < box.x0 || x >= box.x1 || z < box.z0 || z >= box.z1) continue;
    out.push(x, lp.HEAP32[at + 2] * scale[2] + offset[2] - ORIGIN.y, z);
  }
  zip.delete();
  lp._free(point);
  lp._free(file);
}

/** 점을 받아 저장한다(이미 있으면 그대로). 돌려주는 것: x·y·z가 이어진 Float32Array. */
export async function points(name, box, maxDepth) {
  const file = join(WORK, `points_${name}.f32`);
  if (existsSync(file)) {
    const b = readFileSync(file);
    return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
  }
  mkdirSync(join(DIR, 'ept'), { recursive: true });
  const meta = JSON.parse(await get('ept.json'));
  const corners = [[box.x0, box.z0], [box.x1, box.z0], [box.x0, box.z1], [box.x1, box.z1]].map(([x, z]) => utmToWeb(...toEast(x, z)));
  const web = [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))];
  const nodes = await nodesIn(meta, web, maxDepth);
  const lp = await LazPerf.create();
  const parts = [];
  let done = 0;
  const t0 = Date.now();
  await pool([...nodes.keys()], 40, async (key) => {
    const cached = join(DIR, 'ept', `${key}.laz`);
    let buf;
    if (existsSync(cached)) buf = readFileSync(cached);
    else {
      buf = await get(`ept-data/${key}.laz`);
      writeFileSync(cached, buf);
    }
    const out = [];
    decode(lp, buf, box, out);
    parts.push(Float32Array.from(out));
    if (++done % 200 === 0) console.log(`  ${name}: 조각 ${done}/${nodes.size} · ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  });
  const all = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  writeFileSync(file, new Uint8Array(all.buffer));
  const area = (box.x1 - box.x0) * (box.z1 - box.z0);
  console.log(`${name}: 조각 ${nodes.size} · 점 ${(all.length / 3e6).toFixed(1)}백만(1m²에 ${(all.length / 3 / area).toFixed(1)}개)`);
  return all;
}
