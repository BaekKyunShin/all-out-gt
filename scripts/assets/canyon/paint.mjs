// 절벽의 그림.
//   unwrap — 절벽을 마주 보는 조각으로 펴서 2048² 층에 채운다(unwrap.json · unwrap.own · unwrap.late — 작은 바위 혹의 꼭대기라 나중에 절벽으로 친 면) 원리는 bake/patches.ts·knobs.ts
//   paint  — 조각의 칸마다 세계의 자리를 되짚어 색을 칠한다(wall.u8 — 층 × 2048² × rgb, 못 읽는 칸은 0) 원리는 bake/decals.ts·wall.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { DecalField, placeDecals } from '../../../src/render/track/scenery/canyon/bake/decals.ts';
import { knobs, lowKnob } from '../../../src/render/track/scenery/canyon/bake/knobs.ts';
import { calmNormals, cliffsOf, footOf, packPatches, patchUv, planPatches, rasterize } from '../../../src/render/track/scenery/canyon/bake/patches.ts';
import { snap } from '../../../src/render/track/scenery/canyon/bake/shell.ts';
import { thinShare, WallPaint } from '../../../src/render/track/scenery/canyon/bake/wall.ts';
import { makeRaster, sample } from '../../../src/render/track/scenery/land/bake/raster.ts';
import { parallel } from '../land/workers.mjs';
import { join as joinSkins } from '../../../src/render/track/scenery/canyon/bake/reduce.ts';
import { LINEAR } from './ground.mjs';
import { loadSkin, steepOn } from './mesh.mjs';
import { PIECES, loadPiece } from './photos.mjs';
import { ATLAS, CLOSE_UP, NEAR, PLACE, WORK } from './plan.mjs';
import { loadRaster, saveRaster } from './surface.mjs';

const ME = import.meta.url;
const share = (a) => {
  const out = new a.constructor(new SharedArrayBuffer(a.byteLength));
  out.set(a);
  return out;
};

/** 코스 둘레와 먼 땅을 한 벌로(앞쪽 삼각형 near개가 코스 둘레). 자리는 게임이 받을 눈금 위에 있다. raw = 눈금에 맞추기 전: 절벽을 가르고 사진 조각을 흩는 데 쓴다(눈금을 바꿔도 벽의 무늬가 그대로이게). */
export function wholeSkin() {
  const parts = [loadSkin('skin'), loadSkin('far')];
  const raw = joinSkins(parts);
  const near = parts[0].index.length / 3;
  const position = snap(raw.position, PLACE.far);
  const close = snap(raw.position.map((v, k) => inNear[k % 3](v)), PLACE.near);
  for (const v of raw.index.subarray(0, near * 3)) position.set(close.subarray(v * 3, v * 3 + 3), v * 3);
  return { m: { ...raw, position }, raw, near };
}
/** 가까운 눈금 밖의 자리(먼 땅)는 어차피 쓰지 않는다 → 눈금 안으로 당겨 둔다. */
const inNear = [0, 1, 2].map((c) => (v) => Math.min(PLACE.near.origin[c] + 65535 * PLACE.near.scale[c], Math.max(PLACE.near.origin[c], v)));

export async function unwrap() {
  const { m, raw } = wholeSkin();
  const [near, far] = [steepOn(loadRaster('contact')), steepOn(loadRaster('contactRing'))];
  const steep = (x, y, z) => (byCourse(x, z) ? near : far)(x, y, z);
  const knob = knobs(loadRaster('graded05'));
  saveRaster('knob05', knob);
  const plain = cliffsOf(raw, steep);
  const cliff = cliffsOf(raw, (x, y, z) => (byCourse(x, z) && sample(knob, x, z) > 0.5 ? 2 : steep(x, y, z)));
  const late = Uint8Array.from(cliff, (v, t) => (v && !plain[t] ? 1 : 0));
  const finest = (x, z) => CLOSE_UP.reduce((v, c) => (Math.hypot(x - c.x, z - c.z) < c.r ? Math.min(v, c.finest) : v), ATLAS.finest);
  const { patches, owner } = planPatches(m, cliff, { ...ATLAS, finest });
  const layers = packPatches(m, patches, owner, ATLAS.side, ATLAS.pad);
  writeFileSync(join(WORK, 'unwrap.json'), JSON.stringify({ layers, patches }));
  writeFileSync(join(WORK, 'unwrap.own'), new Uint8Array(owner.buffer));
  writeFileSync(join(WORK, 'unwrap.late'), late);
  console.log(`절벽 삼각형 ${(cliff.reduce((a, v) => a + v, 0) / 1e3).toFixed(0)}k(혹의 꼭대기 ${late.reduce((a, v) => a + v, 0)}) · 조각 ${patches.length} · 층 ${layers}`);
}

export function loadUnwrap() {
  const { layers, patches } = JSON.parse(readFileSync(join(WORK, 'unwrap.json'), 'utf8'));
  const b = readFileSync(join(WORK, 'unwrap.own'));
  return { layers, patches, owner: new Int32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), late: new Uint8Array(readFileSync(join(WORK, 'unwrap.late'))) };
}

const byCourse = (x, z) => x > NEAR.x0 && x < NEAR.x1 && z > NEAR.z0 && z < NEAR.z1;
/** 층 경계 가까이의 작은 바위 혹인 몫 0~1(rel = 경계에서 잰 높이): 얇은 층으로 칠한다. */
export const knobShare = (knob, x, z, rel) => (byCourse(x, z) ? sample(knob, x, z) * lowKnob(rel) : 0);
/** 혹에 따로 붙인 사진 조각을 읽는 몫: 처음 조각이 제대로 덮은 데서는 처음 것이 보인다. */
const LATE = 0.3;

/** 사진 조각(이름)을 일꾼들이 나눠 고르고, 모두가 같이 읽게 둔다. */
export const pieceJob = (name) => loadPiece(name);
async function pieces(names) {
  const got = await parallel(ME, 'pieceJob', names, {}, 10);
  return got.map((p) => ({ ...p, levels: p.levels.map((l) => ({ ...l, data: share(l.data) })) }));
}

/** 벽의 꼭대기 높이(둘레 22m의 가장 높은 땅, 4m 격자). */
function rimOf(h) {
  const f = Math.round(4 / h.step);
  const w = Math.floor(h.w / f);
  const n = Math.floor(h.h / f);
  const low = new Float32Array(w * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) {
    let v = -Infinity;
    for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) v = Math.max(v, h.data[(j * f + b) * h.w + i * f + a]);
    low[j * w + i] = v;
  }
  const out = makeRaster(w, n, 4, h.x0 + 2 - h.step / 2, h.z0 + 2 - h.step / 2);
  for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) {
    let v = -Infinity;
    for (let b = Math.max(0, j - 5); b <= Math.min(n - 1, j + 5); b++) for (let a = Math.max(0, i - 5); a <= Math.min(w - 1, i + 5); a++) v = Math.max(v, low[b * w + a]);
    out.data[j * w + i] = v;
  }
  return out;
}

/** 고른 삼각형(on) 위에 고르게 흩은 점(가까운 벽은 6m², 먼 벽은 60m²마다 하나): 사진 조각이 붙을 자리. */
function scatter(m, on, calm, rel, rimAt, near) {
  const p = m.position;
  const out = [];
  let left = 0;
  for (let t = 0; t < m.index.length / 3; t++) {
    if (!on(t)) continue;
    if (t === near) left = 0;
    const every = t < near ? 6 : 60;
    const [a, b, c] = [0, 1, 2].map((e) => m.index[t * 3 + e] * 3);
    const u = [0, 1, 2].map((q) => p[b + q] - p[a + q]);
    const v = [0, 1, 2].map((q) => p[c + q] - p[a + q]);
    left += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    if (left < every) continue;
    const n = Math.floor(left / every);
    left -= n * every;
    for (let k = 0; k < n; k++) {
      let [r, s] = [((k * 0.618 + t * 0.7549) % 1), ((k * 0.414 + t * 0.5698) % 1)];
      if (r + s > 1) [r, s] = [1 - r, 1 - s];
      const at = [0, 1, 2].map((q) => p[a + q] + u[q] * r + v[q] * s);
      const up = rel(at);
      const top = Math.max(10, rimAt(at[0], at[2]) - at[1] + up);
      out.push({ at, n: [calm[a], calm[a + 1], calm[a + 2]], t: Math.min(1, Math.max(0, up / top)), rel: up, far: t >= near });
    }
  }
  return out;
}

const KINDS = {
  broad: Object.keys(PIECES).filter((k) => k[0] === 'A'),
  close: Object.keys(PIECES).filter((k) => k[0] === 'B'),
  thin: Object.keys(PIECES).filter((k) => k[0] === 'C'),
};

let kit;
/** 조각 하나를 칠한다 → rgb(sRGB) + 덮은 칸. */
export function patchJob(k, s) {
  kit ??= new WallPaint(Object.fromEntries(Object.entries(s.fields).map(([n, f]) => [n, new DecalField(f.decals, f.kinds)])));
  const q = s.patches[k];
  const { w, h } = q;
  const p = s.position;
  const depth = new Float32Array(w * h).fill(-Infinity);
  /** 칸마다 자리 · 둘레를 고른 방향 · 면 방향 · 흙과 만나는 정도. */
  const at = new Float32Array(w * h * 10);
  /** 혹의 꼭대기인 칸(1). */
  const top = new Uint8Array(w * h);
  for (let i = s.start[k]; i < s.start[k + 1]; i++) {
    const t = s.list[i];
    const v = [0, 1, 2].map((e) => s.index[t * 3 + e] * 3);
    const c = v.map((o) => [p[o], p[o + 1], p[o + 2]]);
    const d = c.map((o) => o[0] * q.axis[0] + o[1] * q.axis[1] + o[2] * q.axis[2]);
    rasterize(c.map((o) => patchUv(q, o)), w, h, (x, y, a, b, g) => {
      const o = y * w + x;
      const z = a * d[0] + b * d[1] + g * d[2];
      if (z <= depth[o]) return;
      depth[o] = z;
      top[o] = s.late[t];
      for (let e = 0; e < 3; e++) {
        at[o * 10 + e] = a * c[0][e] + b * c[1][e] + g * c[2][e];
        at[o * 10 + 3 + e] = a * s.calm[v[0] + e] + b * s.calm[v[1] + e] + g * s.calm[v[2] + e];
        at[o * 10 + 6 + e] = a * s.normal[v[0] + e] + b * s.normal[v[1] + e] + g * s.normal[v[2] + e];
      }
      at[o * 10 + 9] = a * s.foot[v[0] / 3] + b * s.foot[v[1] / 3] + g * s.foot[v[2] / 3];
    });
  }
  const rgb = new Uint8Array(w * h * 4);
  const out = [0, 0, 0];
  const unit = (o) => {
    const l = Math.hypot(at[o], at[o + 1], at[o + 2]) || 1;
    return [at[o] / l, at[o + 1] / l, at[o + 2] / l];
  };
  for (let o = 0; o < w * h; o++) {
    if (depth[o] === -Infinity) continue;
    const P = [at[o * 10], at[o * 10 + 1], at[o * 10 + 2]];
    const home = byCourse(P[0], P[2]);
    const f = unit(o * 10 + 6);
    // 조각이 비스듬히 보는 면(턱의 디딤)은 한 칸에 넓게 담긴다.
    const texel = q.texel / Math.max(0.15, Math.abs(f[0] * q.axis[0] + f[1] * q.axis[1] + f[2] * q.axis[2]));
    const foot = at[o * 10 + 9];
    const ground = home ? s.soil : s.soilFar;
    const rel = P[1] - sample(home ? s.contact : s.contactRing, P[0], P[2]);
    const low = knobShare(s.knob, P[0], P[2], rel);
    kit.color({
      at: P,
      n: unit(o * 10 + 3),
      f,
      rel,
      thin: Math.max(thinShare(P[0], P[2], rel), low),
      late: top[o] || low > 0 ? LATE : 0,
      cut: home ? Math.min(1, Math.max(0, (sample(s.cut, P[0], P[2]) - 0.8) / 1.5)) : 0,
      texel,
      foot,
      soil: foot > 0 ? [0, 1, 2].map((c) => LINEAR[Math.round(sample(ground, P[0], P[2], c))]) : undefined,
    }, out);
    for (let c = 0; c < 3; c++) rgb[o * 4 + c] = SRGB[Math.min(4095, Math.max(0, Math.round(out[c] * 4095)))];
    rgb[o * 4 + 3] = 255;
  }
  spread(rgb, w, h, s.pad + 1);
  return rgb;
}
const SRGB = Uint8Array.from({ length: 4096 }, (_, k) => Math.round(255 * (k / 4095 <= 0.0031308 ? (k / 4095) * 12.92 : 1.055 * (k / 4095) ** (1 / 2.4) - 0.055)));

/** 덮인 칸의 색을 둘레 r칸까지 번지게 한다(밉맵이 빈 칸을 섞지 않게). 번진 칸의 표시는 128. */
function spread(px, w, h, r) {
  for (let round = 0; round < r; round++) {
    const from = px.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (from[o + 3]) continue;
      let [a, b, c, n] = [0, 0, 0, 0];
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) {
        const q = (j * w + i) * 4;
        if (!from[q + 3]) continue;
        a += from[q];
        b += from[q + 1];
        c += from[q + 2];
        n++;
      }
      if (n) px.set([a / n, b / n, c / n, 128], o);
    }
  }
}

export async function paint() {
  const { m, raw, near } = wholeSkin();
  const { layers, patches, owner, late } = loadUnwrap();
  const contact = loadRaster('contact');
  const contactRing = loadRaster('contactRing');
  const calm = calmNormals(raw);
  const rel = (p) => p[1] - sample(byCourse(p[0], p[2]) ? contact : contactRing, p[0], p[2]);
  const [rim, rimFar] = [rimOf(loadRaster('graded05')), rimOf(loadRaster('land4'))];
  const fields = {};
  const points = (on) => scatter(raw, on, calm, rel, (x, z) => sample(byCourse(x, z) ? rim : rimFar, x, z), near);
  const spots = points((t) => owner[t] >= 0 && !late[t]);
  // 혹은 따로: 여기 붙는 조각이 늘거나 줄어도 다른 벽의 무늬는 그대로다.
  const knob = loadRaster('knob05');
  const onKnob = (t) => t < near && [0, 1, 2].every((e) => sample(knob, raw.position[raw.index[t * 3 + e] * 3], raw.position[raw.index[t * 3 + e] * 3 + 2]) > 0);
  const tops = points((t) => owner[t] >= 0 && (late[t] === 1 || onKnob(t)));
  let seed = 3;
  for (const [name, list] of Object.entries(KINDS)) {
    const kinds = (await pieces(list)).map((piece, i) => ({ piece, from: PIECES[list[i]].at?.[0] ?? 0, to: PIECES[list[i]].at?.[1] ?? 1, share: PIECES[list[i]].share ?? 1 }));
    const fits = name === 'thin' ? (s) => s.rel < 4 && !s.far : (s) => s.rel > -4 && !(s.far && name === 'close');
    fields[name] = { kinds, decals: placeDecals(spots.filter(fits), kinds, seed++, tops.filter(name === 'thin' ? (s) => lowKnob(s.rel) > 0 : fits)) };
    console.log(`  ${name}: 사진 ${kinds.length}장 → ${fields[name].decals.length}번 붙임`);
  }
  // 조각마다 삼각형 목록.
  const start = new Int32Array(new SharedArrayBuffer((patches.length + 1) * 4));
  for (const k of owner) if (k >= 0) start[k + 1]++;
  for (let k = 0; k < patches.length; k++) start[k + 1] += start[k];
  const at = start.slice();
  const list = new Int32Array(new SharedArrayBuffer(start[patches.length] * 4));
  owner.forEach((k, t) => k >= 0 && (list[at[k]++] = t));
  const foot = footOf(m, Uint8Array.from(owner, (k) => (k >= 0 ? 1 : 0)), (v) => Math.min(8, Math.max(1.4, 14 * m.need[v])));
  const shared = { patches, start, list, late: share(late), position: share(m.position), normal: share(m.normal), foot: share(foot), index: share(m.index), calm: share(calm), contact, contactRing, knob, cut: loadRaster('cut05'), soil: loadRaster('soil05'), soilFar: loadRaster('soilFar'), fields, pad: ATLAS.pad };
  const order = patches.map((_, k) => k).sort((a, b) => patches[b].w * patches[b].h - patches[a].w * patches[a].h);
  const done = await parallel(ME, 'patchJob', order, shared, 12);
  const S = ATLAS.side;
  const out = new Uint8Array(S * S * 4 * layers);
  order.forEach((k, i) => {
    const q = patches[k];
    for (let y = 0; y < q.h; y++) for (let x = 0; x < q.w; x++) {
      const from = (y * q.w + x) * 4;
      const to = ((q.layer * S + q.py + y) * S + q.px + x) * 4;
      if (done[i][from + 3] > out[to + 3]) out.set(done[i].subarray(from, from + 4), to);
    }
  });
  writeFileSync(join(WORK, 'wall.u8'), out);
  const used = out.reduce((a, v, i) => a + (i % 4 === 3 && v === 255 ? 1 : 0), 0);
  console.log(`칠한 칸 ${((used / (S * S * layers)) * 100).toFixed(0)}% (층 ${layers})`);
  await sharp(Buffer.from(out.buffer, 0, S * S * 4 * Math.min(4, layers)), { raw: { width: S, height: S * Math.min(4, layers), channels: 4 }, limitInputPixels: false }).removeAlpha().resize(900).jpeg({ quality: 85 }).toFile(join(WORK, 'wall_preview.jpg'));
}
