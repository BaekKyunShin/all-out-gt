// 집 모델 세 가지(농가·샬레·헛간): 실제 알프스 집 스캔(Sketchfab, CC BY)을 면마다 정면에서 찍어, 단순한 집(삼각형 백 개 안팎)에 입힌다.
// → public/assets/alps/chalet_{farm,chalet,barn}.glb + src/data/alpsHouses.json의 models. 그림의 알파는 밤에 켜질 유리 자리다.
// 실행: node scripts/assets/alps/chalets.mjs [farm|chalet|barn]   (처음 받을 때만 SKETCHFAB_TOKEN)
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { chromium } from '@playwright/test';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, relative } from 'node:path';
import sharp from 'sharp';
import { fillHoles } from '../../../src/render/track/scenery/alpine/bake/fill.ts';
import { box3, build, frameOf, gradeTimber, packRects, roof, skirt, wall } from '../../../src/render/track/scenery/alpine/bake/houseModel.ts';
import { OUT, ROOT } from '../lib.mjs';
import { sketchfabModel } from '../sketchfab.mjs';

/** 그림 칸 사이(밉맵이 옆 칸 색을 끌어오지 않게 가장자리 색으로 채운다). */
const GAP = 8;
/** 벽이 땅속으로 이어지는 길이(m, 모델 크기 기준). */
const DOWN = 4;

/** 앞 박공(오른쪽 절반 그림을 좌우로 펼친다)·뒤·옆벽·지붕. 앞뒤가 같은 그림이어도 앞에는 난간이 붙어 달라 보인다. */
function halves(half, low, wallTop, apex, z0, z1) {
  const right = [[0, low], [half, low], [half, wallTop], [0, apex]];
  const left = right.map(([x, y]) => [-x, y]);
  return [
    { ...wall('front-r', 'front', z1, right), like: 'gable' },
    { ...wall('front-l', 'front', z1, left), like: 'gable', flip: true },
    { ...wall('back-r', 'back', z0, right), like: 'gable', flip: true },
    { ...wall('back-l', 'back', z0, left), like: 'gable' },
    { ...wall('right', 'right', half, [[z0, low], [z1, low], [z1, wallTop], [z0, wallTop]]), like: 'side' },
    { ...wall('left', 'left', -half, [[z0, low], [z1, low], [z1, wallTop], [z0, wallTop]]), like: 'side' },
  ];
}
const roofs = (ridge, eave, z, thick) => [1, -1].flatMap((s) => {
  const [top, ...rest] = roof(s > 0 ? 'roof-r' : 'roof-l', { ridge: [0, ridge], eave: [s * eave[0], eave[1]], z, thick, trim: 'trim' });
  return [{ ...top, like: 'roof', ...(s < 0 ? { flip: true } : {}) }, ...rest];
});
const rect = (name, side, at, [a0, y0, a1, y1]) => wall(name, side, at, [[a0, y0], [a1, y0], [a1, y1], [a0, y1]]);

/**
 * 모델마다: 스캔 바로 세우기 · 찍을 그림(pics) · 집(faces).
 * 그림의 green은 이 높이 아래의 풀·덤불을 지운다는 뜻, 자리(copy·erase·glass)는 그 면의 틀 좌표 [u0, v0, u1, v1] m. copy는 깨끗한 자리를 도장처럼 찍어 덮는다(to = 왼쪽 아래).
 */
const MODELS = {
  farm: {
    key: 'durra-alm', uid: 'f1372ac12bd340afbb829f97c4be0510', size: 1024,
    pose: { drop: 'Material.001|sky', yaw: -3.4, scale: 32, origin: [-0.143, 0.137, 0.021] },
    pics: [
      { face: wall('front', 'front', 3.3, [[-0.8, -0.45], [10.85, -0.45], [10.85, 4.79], [4.95, 7.73], [-0.8, 4.88]]), front: 0.95, timber: 0.8, curtain: true, wood: 1.9, gain: [0.84, 0.81, 0.76],
        copy: [
          { from: [3.8, 0.85, 6.1, 1.95], to: [1.2, 0.85] },
          { from: [3.8, 0.85, 10.3, 1.95], to: [-1.05, -0.2] },
          { from: [3.8, 0.85, 10.3, 1.3], to: [-1.05, -0.5] },
          { from: [8.5, 2.2, 9.05, 2.95], to: [9.1, 2.4] }, // 창에 널린 수건
        ],
        erase: [[4.55, 6.85, 5.15, 7.6]],
        glass: [[2.9, 5.45, 3.5, 6.15], [5.98, 5.45, 6.6, 6.15], [-0.2, 3.05, 0.4, 3.75], [2.95, 3.05, 3.5, 3.75], [6.3, 3.05, 6.9, 3.75], [9.15, 3.2, 9.8, 3.8]] },
      { face: rect('right', 'right', 10.85, [-8.2, -0.45, 3.3, 4.6]), front: 0.35, timber: 0.5, wood: 1.25,
        copy: [
          { from: [0.7, 1, 1.6, 2.05], to: [1.65, 1] }, // 벽에 걸린 연장
          { from: [0.7, 1, 2, 2], to: [-3.4, -0.5] },
          ...[0, -0.5].flatMap((y) => [{ from: [0.7, 1, 3.45, 2.02], to: [0.72, y] }, { from: [0.7, 1, 2, 1.95], to: [3.35, y - 0.05] }]),
          ...[0.98, 0, -0.5].flatMap((y) => [{ from: [0.7, 1, 3.45, 2.08], to: [4.72, y] }, { from: [0.7, 1, 1.6, 2.08], to: [7.4, y] }]),
        ],
        glass: [[3.7, 0.95, 4.7, 1.65]] },
      { face: roof('roof', { ridge: [5.1, 7.86], eave: [12, 4.45], z: [-9.4, 4.2], thick: 0.2 })[0], front: 0.6, gain: [0.6, 0.55, 0.5] },
      { face: rect('trim', 'right', 10.95, [-6.8, 2.4, -3.8, 2.8]), front: 0.3, timber: 0.6 },
      { face: rect('stone', 'right', 4.95, [-1.7, 7.98, -1.2, 8.3]), front: 2, behind: 2 },
    ],
    origin: { x: 5, y: -0.45, z: -2.45 },
    faces() {
      const [front, right] = this.pics.map((p) => p.face);
      const back = { ...wall('back', 'back', -8.2, front.pts.map(([x, y]) => [x, y])), like: 'front', flip: true };
      const left = { ...rect('left', 'left', -0.8, [-8.2, -0.45, 3.3, 4.6]), like: 'right', flip: true };
      const walls = [front, right, back, left];
      const z = [-9.3, 4.4];
      const [r, ...rs] = roof('roof', { ridge: [4.98, 7.95], eave: [12.1, 4.42], z, thick: 0.24, trim: 'trim' });
      const [l, ...ls] = roof('roof-l', { ridge: [4.98, 7.95], eave: [-2.14, 4.42], z, thick: 0.24, trim: 'trim' });
      return [...walls, ...walls.map((w) => skirt(w, DOWN)), r, ...rs, { ...l, like: 'roof', flip: true }, ...ls,
        ...box3('chimney', [5.5, 6.9, -5.6], [6.2, 8.75, -4.9], { like: 'stone', skip: ['bottom'] })];
    },
  },
  chalet: {
    key: 'chalet-benoit', uid: 'b3673ed32b91451fa5cb7b3bedff055b', size: 1024,
    pose: { tilt: [1.4, -2.4], yaw: -3.4, scale: 1, origin: [-19.05, -0.51, 1233.08] },
    pics: [
      { face: wall('gable', 'back', -5.8, [[-0.1, -3.7], [-7.3, -3.7], [-7.3, 1.8], [-0.1, 5.8]]), front: 0.45, timber: 0.85, wood: 1.15, copy: [{ from: [5, -1.2, 5.75, 0.9], to: [0.05, 2.2] }],
        glass: [[1, 2.5, 1.95, 4.5], [2.35, 1.35, 3.4, 3.7], [0.6, -0.4, 2.8, 0.9], [4, -1.3, 4.9, 0.85], [0.5, -3.1, 2.65, -1.95], [3.9, -3.1, 4.8, -1.95]] },
      { face: rect('side', 'left', -7.3, [-5.4, -3.7, 5.6, 1.1]), front: 0.4, timber: 0.85, wood: 1.15, copy: [{ from: [-1.2, -3.7, 0.9, -2.2], to: [3.75, -3.7] }],
        glass: [[-4.5, -0.6, -3.7, 0.6], [-2.2, -0.6, -1.3, 0.6], [1, -0.6, 3.3, 0.8], [-4.5, -3.7, -3.6, -2.1], [-2.2, -3.3, -1.3, -2.1], [1, -3.3, 3.3, -2]] },
      { face: roof('roof', { ridge: [0.95, 6.3], eave: [9.5, 1.85], z: [-7, 2.4], thick: 0.2 })[0], front: 0.5, gain: [0.95, 0.8, 0.68], local: true,
        copy: [{ from: [3, 6.7, 5.3, 9.6], to: [0.5, 6.7] }] },
      { face: rect('rail', 'front', 2.85, [3.35, 1.2, 6.95, 2.2]), front: 0.35, behind: 2.5, timber: 1, gain: [0.8, 0.78, 0.76] },
      { face: rect('trim', 'back', -5.8, [-7, 1, -3.6, 1.26]), front: 0.35, timber: 1 },
      { face: rect('flue', 'right', 3, [0.2, 5.75, 0.95, 6.6]), front: 1, behind: 3 },
    ],
    origin: { x: 0, y: -3.7, z: 0 },
    faces() {
      const walls = halves(7.2, -3.7, 1.8, 5.8, -5.5, 5.5);
      const deck = { skip: ['back'], like: 'rail', as: { top: 'trim', bottom: 'trim' }, shade: { bottom: 0.4, top: 0.3 } };
      return [...walls, ...walls.map((w) => skirt(w, DOWN)), ...roofs(6.15, [8.5, 1.43], [-6.7, 7], 0.28),
        ...box3('deck1', [-6.6, -1.6, 5.5], [6.6, -0.55, 6.6], deck),
        ...box3('deck2', [-3.8, 1.15, 5.5], [3.8, 2.1, 6.4], deck),
        ...box3('chimney', [2.1, 4.4, -2.6], [3.1, 6.9, -1.7], { like: 'flue', skip: ['bottom'] })];
    },
  },
  barn: {
    key: 'barn-small', uid: '7d49ec5af1204f9c836277529cdadbb5', size: 768,
    pose: { yaw: 91.4, scale: 1, origin: [0.748, 0.137, 0.62] },
    pics: [
      { face: wall('gable', 'front', 5.4, [[-0.25, -1.95], [3.4, -1.95], [3.4, 1.2], [-0.25, 2.62]]), front: 0.5, green: -1.25, timber: 0.6, gain: [1.9, 1.78, 1.66] },
      { face: rect('side', 'right', 3.1, [-2.5, -1.8, 5.35, 1.15]), front: 0.45, green: 0.6, timber: 0.8, gain: [1.15, 1.1, 1.05] },
      { face: roof('roof', { ridge: [0.1, 2.68], eave: [4.05, 1.15], z: [-3.7, 6.1], thick: 0.2 })[0], front: 0.4, gain: [0.57, 0.54, 0.5] },
      { face: rect('trim', 'right', 3.1, [1.9, -1.15, 4.9, -0.75]), front: 0.45, timber: 1 },
    ],
    origin: { x: 0, y: -1.95, z: 0 },
    faces() {
      const walls = halves(3.65, -1.95, 1.2, 2.62, -3.6, 3.6);
      return [...walls, ...walls.map((w) => skirt(w, DOWN)), ...roofs(2.88, [4.55, 1.08], [-4.5, 4.6], 0.2)];
    },
  },
};

const TYPES = { '.js': 'text/javascript', '.gltf': 'model/gltf+json', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.png': 'image/png' };
const PAGE = '<!doctype html><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script><script type="module" src="/scripts/assets/alps/chaletBake.browser.js"></script>';

async function openStudio() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') return res.setHeader('content-type', 'text/html').end(PAGE);
    const file = join(ROOT, path);
    if (!file.startsWith(ROOT) || !existsSync(file)) return res.writeHead(404).end();
    res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
    return createReadStream(file).pipe(res);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('찍기 오류:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.scanReady);
  return {
    load: (file, pose) => page.evaluate(([url, o]) => window.loadScan(url, o), [`/${relative(ROOT, file)}`, pose]),
    async shoot(frame, front, behind, w, h) {
      const url = await page.evaluate((a) => window.shootFace(...a), [frame, front, behind, w * 2, h * 2]);
      const { data } = await sharp(Buffer.from(url.split(',')[1], 'base64')).resize(w, h, { kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      return data;
    },
    async close() {
      await browser.close();
      server.close();
    },
  };
}

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const LIN = Float32Array.from({ length: 256 }, (_, k) => lin(k / 255));
const toSrgb = (c) => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.min(c, 1) ** (1 / 2.4) - 0.055);

/** 다각형 안쪽까지의 거리(px, 밖이면 음수). 볼록 다각형. */
function inside(poly, x, y) {
  let least = Infinity;
  for (let k = 0; k < poly.length; k++) {
    const [ax, ay] = poly[k];
    const [bx, by] = poly[(k + 1) % poly.length];
    least = Math.min(least, ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / Math.hypot(bx - ax, by - ay));
  }
  return least;
}

/** 찍은 그림 → 선형 색 + 유리 표시. 안 보이는 자리(구멍·지운 자리·면 밖)는 둘레 색으로 메운다. */
function develop(raw, pic, frame, w, h) {
  const [u0, u1, v0, v1] = pic.local ? [0, frame.rect[1] - frame.rect[0], 0, frame.rect[3] - frame.rect[2]] : frame.rect;
  const px = w / (u1 - u0);
  const py = h / (v1 - v0);
  let rgb = new Float32Array(w * h * 3);
  const leaf = new Uint8Array(w * h);
  const keep = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) {
    for (let c = 0; c < 3; c++) rgb[k * 3 + c] = LIN[raw[k * 4 + c]];
    const [r, g, b] = [rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2]];
    keep[k] = raw[k * 4 + 3] > 250 ? 1 : 0;
    if (pic.green !== undefined && g > r && g > b * 1.15 && v1 - Math.floor(k / w) / py < pic.green) leaf[k] = 1;
  }
  // 앞을 가린 풀과 덤불은 가장자리 3px까지 지운다.
  for (let k = 0; k < w * h; k++) if (leaf[k]) for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (k % w + i >= 0 && k % w + i < w && k + j * w >= 0 && k + j * w < w * h) keep[k + j * w + i] = 0;
  for (const { from: [a0, b0, a1, b1], to: [a, b] } of pic.copy ?? []) {
    const src = rgb.slice();
    const had = keep.slice();
    const [cw, ch] = [Math.round((a1 - a0) * px), Math.round((b1 - b0) * py)];
    const [sx, sy] = [Math.round((a0 - u0) * px), Math.round((v1 - b1) * py)];
    const [dx, dy] = [Math.round((a - u0) * px), Math.round((v1 - b - (b1 - b0)) * py)];
    const soft = 0.1 * px;
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
      const [x, y, q] = [dx + i, dy + j, (sy + j) * w + sx + i];
      if (x < 0 || y < 0 || x >= w || y >= h || sx + i < 0 || sx + i >= w || sy + j < 0 || sy + j >= h || !had[q]) continue;
      const k = y * w + x;
      const edge = keep[k] ? Math.min(1, (Math.min(i, j, cw - 1 - i, ch - 1 - j) + 1) / soft) : 1;
      for (let c = 0; c < 3; c++) rgb[k * 3 + c] += (src[q * 3 + c] - rgb[k * 3 + c]) * edge;
      keep[k] = 1;
    }
  }
  for (const [a0, b0, a1, b1] of pic.erase ?? []) for (let y = Math.max(0, Math.round((v1 - b1) * py)); y < Math.min(h, (v1 - b0) * py); y++) for (let x = Math.max(0, Math.round((a0 - u0) * px)); x < Math.min(w, (a1 - u0) * px); x++) keep[y * w + x] = 0;
  if (!pic.local) {
    const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const poly = pic.face.pts.map((p) => [(dot(p, frame.u) - u0) * px, (dot(p, frame.v) - v0) * py]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(poly, x + 0.5, h - y - 0.5) < -1.5) keep[y * w + x] = 0;
  }
  rgb = fillHoles(rgb, keep, w, h);
  const glass = new Float32Array(w * h);
  for (const [a0, b0, a1, b1] of pic.glass ?? []) for (let y = Math.max(0, Math.round((v1 - b1) * py)); y < Math.min(h, (v1 - b0) * py); y++) for (let x = Math.max(0, Math.round((a0 - u0) * px)); x < Math.min(w, (a1 - u0) * px); x++) {
    const k = y * w + x;
    const [r, g, b] = [rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2]];
    // 유리 = 붉지 않은 화소. 창틀(나무)과 벽(밝음)은 뺀다.
    glass[k] = b > r * (pic.curtain ? 0.55 : 0.72) && Math.max(r, g, b) < (pic.curtain ? 0.6 : 0.3) ? 1 : 0;
  }
  const gain = pic.gain ?? [1, 1, 1];
  for (let k = 0; k < w * h; k++) {
    if (pic.green !== undefined) rgb[k * 3 + 1] = Math.min(rgb[k * 3 + 1], (rgb[k * 3] * 1.7 + rgb[k * 3 + 2]) / 2.7); // 풀빛이 밴 그늘
    const s = [0, 1, 2].map((c) => toSrgb(rgb[k * 3 + c]));
    const t = pic.timber ? gradeTimber(s, pic.timber) : s;
    const lift = 1 + ((pic.wood ?? 1) - 1) * Math.min(1, Math.max(0, (s[0] - s[2]) / Math.max(s[0], 1) / 0.35));
    for (let c = 0; c < 3; c++) rgb[k * 3 + c] = lin(t[c] / 255) * gain[c] * lift;
  }
  return { rgb, glass };
}

async function bakeModel(studio, name) {
  const spec = MODELS[name];
  await studio.load(await sketchfabModel(spec.key, spec.uid), spec.pose);
  const frames = spec.pics.map((p) => frameOf(p.face));
  const sizes = (ppm) => frames.map(({ rect: [a, b, c, d] }) => [Math.max(24, Math.round((b - a) * ppm)), Math.max(16, Math.round((d - c) * ppm))]);
  const room = spec.size - GAP;
  let ppm = 120;
  const fits = (p) => sizes(p).every(([w]) => w <= room) && packRects(sizes(p), room, GAP).height <= room;
  while (!fits(ppm)) ppm -= 0.5;
  const { at } = packRects(sizes(ppm), room, GAP);
  const place = new Map(spec.pics.map((p, k) => [p.face.name, { x: at[k][0] + GAP / 2, y: at[k][1] + GAP / 2, w: sizes(ppm)[k][0], h: sizes(ppm)[k][1] }]));
  const atlas = Buffer.alloc(spec.size * spec.size * 4, 255);
  for (const [k, pic] of spec.pics.entries()) {
    const { x, y, w, h } = place.get(pic.face.name);
    const { rgb, glass } = develop(await studio.shoot(frames[k], pic.front ?? 0.5, pic.behind ?? 1.5, w, h), pic, frames[k], w, h);
    for (let j = -GAP / 2; j < h + GAP / 2; j++) for (let i = -GAP / 2; i < w + GAP / 2; i++) {
      const q = Math.min(h - 1, Math.max(0, j)) * w + Math.min(w - 1, Math.max(0, i));
      const o = ((y + j) * spec.size + x + i) * 4;
      for (let c = 0; c < 3; c++) atlas[o + c] = Math.round(toSrgb(rgb[q * 3 + c]));
      atlas[o + 3] = glass[q] ? 90 : 255; // 0으로 두면 webp가 색을 버린다.
    }
  }
  const png = sharp(atlas, { raw: { width: spec.size, height: spec.size, channels: 4 } });
  const image = await png.webp({ quality: 88, alphaQuality: 70, effort: 6 }).toBuffer();
  const faces = spec.faces();
  const g = build(faces, place, spec.size, spec.origin);
  const file = join(OUT, 'alps', `chalet_${name}.glb`);
  await writeGlb(file, name, g, image);
  const xs = faces.filter((f) => /^(front|back|right|left)/.test(f.name) && !f.hem).flatMap((f) => f.pts);
  const span = (q, list) => Math.max(...list.map((p) => p[q])) - Math.min(...list.map((p) => p[q]));
  const tops = faces.filter((f) => f.name.startsWith('roof')).flatMap((f) => f.pts);
  const info = { width: +span(0, xs).toFixed(2), length: +span(2, xs).toFixed(2), height: +(Math.max(...tops.map((p) => p[1])) - spec.origin.y).toFixed(2), triangles: g.index.length / 3 };
  console.log(`${name}: ${JSON.stringify(info)} · ${ppm}px/m · ${(statSync(file).size / 1000).toFixed(0)}KB`);
  return info;
}

async function writeGlb(file, name, g, image) {
  const doc = new Document();
  doc.createExtension(EXTTextureWebP).setRequired(true);
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  const buffer = doc.createBuffer();
  const attr = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
  const texture = doc.createTexture(name).setImage(image).setMimeType('image/webp');
  const material = doc.createMaterial(name).setBaseColorTexture(texture).setRoughnessFactor(0.9).setMetallicFactor(0);
  const prim = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', attr('VEC3', Float32Array.from(g.position)))
    .setAttribute('NORMAL', attr('VEC3', Float32Array.from(g.normal)))
    .setAttribute('TEXCOORD_0', attr('VEC2', Float32Array.from(g.uv)))
    .setAttribute('COLOR_0', attr('VEC3', Uint8Array.from(g.shade.flatMap((s, k) => [s, g.cap[k], 0].map((v) => Math.round(v * 255)))), true)) // 밝기 · 눈 덮개
    .setIndices(attr('SCALAR', Uint16Array.from(g.index)));
  doc.createScene().addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  await new NodeIO().registerExtensions([EXTTextureWebP, KHRMeshQuantization]).write(file, doc);
}

export async function chalets(names = Object.keys(MODELS)) {
  const studio = await openStudio();
  const file = join(ROOT, 'src', 'data', 'alpsHouses.json');
  try {
    for (const name of names) {
      const info = await bakeModel(studio, name);
      const data = JSON.parse(readFileSync(file, 'utf8'));
      data.models[name] = info;
      writeFileSync(file, `${JSON.stringify(data)}\n`);
    }
  } finally {
    await studio.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await chalets(process.argv.length > 2 ? process.argv.slice(2) : undefined);
