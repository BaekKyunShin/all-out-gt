// 가로수 임포스터: Poly Haven 나무(CC0) 고해상 모델 → 수평 링 시점별 색·노멀 프레임 아틀라스.
// 결과: public/assets/trees/trees_color.webp(바탕색 + 알파 = 덮임),
//       trees_normal.jpg(반 해상도: RG 팔면체 노멀, B 하늘 보임 정도 = 잎덩이 차폐),
//       src/data/treeMeta.json(종마다 프레임 크기·밑동 위치·게임 배율).
// 실행: node scripts/assets/trees.mjs [--preview]   (헤드리스 크로미움에서 three.js로 굽는다)
import { createReadStream, existsSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { CACHE, DELIVERY_Q, OUT, ROOT, addCredit, download, ensureDir, getJson, polyHavenAuthors } from './lib.mjs';

/** 게임 종 목록. scale = 원본 모델 → 게임 크기 배율(배치의 무작위 배율이 그 위에 곱해진다). */
const SPECIES = [
  { key: 'syringa', id: 'tree_small_02', res: '1k', scale: 1.85 },
  { key: 'jacaranda', id: 'jacaranda_tree', res: '1k', scale: 0.42 },
];
const VIEWS = 16;
const COLS = 4;
const FRAME = 512;
const BAKE = {
  views: VIEWS,
  frame: FRAME,
  ss: 3,
  margin: 0.02,
  baseBand: 0.3,
  bend: 0.55,
  // 차폐는 하늘 보임 정도 그대로(0~1) 저장하고, 곡선은 게임 셰이더에서 정한다.
  aoMin: 0,
  aoGamma: 1,
  ao: { cells: 64, dirs: 40, density: 0.5 },
};
const preview = process.argv.includes('--preview');

async function fetchModel(s) {
  const files = await getJson(`https://api.polyhaven.com/files/${s.id}`);
  const e = files.gltf?.[s.res]?.gltf;
  if (!e) throw new Error(`${s.id}: gltf ${s.res} 없음`);
  const dir = join(CACHE, 'polyhaven', 'models', s.id, s.res);
  await download(e.url, join(dir, `${s.id}.gltf`));
  for (const [rel, v] of Object.entries(e.include ?? {})) await download(v.url, join(dir, rel));
  return dir;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.png': 'image/png' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
</head><body><script type="module" src="/bake.js"></script></body></html>`;

/** 굽기 페이지·three·모델 파일을 내주는 임시 서버. */
function serve() {
  const roots = { '/three/': join(ROOT, 'node_modules', 'three'), '/model/': join(CACHE, 'polyhaven', 'models') };
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (url === '/') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(PAGE);
      return;
    }
    let file = url === '/bake.js' ? join(ROOT, 'scripts', 'assets', 'treeBake.browser.js') : null;
    for (const [prefix, dir] of Object.entries(roots)) {
      if (!file && url.startsWith(prefix)) {
        const p = normalize(join(dir, url.slice(prefix.length)));
        if (p.startsWith(dir + sep)) file = p;
      }
    }
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** 빈(알파 0) 픽셀의 앞 3채널을 가장 가까운 덮인 픽셀 값으로 채운다(밉맵에서 가장자리 색이 번지지 않게). 알파는 그대로. */
function dilate(data, channels, alpha, size) {
  const n = size * size;
  const from = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) {
    if (alpha[i] > 0) {
      from[i] = i;
      queue[tail++] = i;
    }
  }
  if (tail === 0) return;
  while (head < tail) {
    const i = queue[head++];
    const x = i % size;
    const y = (i - x) / size;
    for (const j of [x > 0 ? i - 1 : -1, x < size - 1 ? i + 1 : -1, y > 0 ? i - size : -1, y < size - 1 ? i + size : -1]) {
      if (j < 0 || from[j] >= 0) continue;
      from[j] = from[i];
      queue[tail++] = j;
    }
  }
  for (let i = 0; i < n; i++) {
    if (alpha[i] > 0) continue;
    for (let c = 0; c < 3; c++) data[i * channels + c] = data[from[i] * channels + c];
  }
}

const octDecode = (u, v) => {
  let x = u;
  let y = v;
  const z = 1 - Math.abs(u) - Math.abs(v);
  const t = Math.max(-z, 0);
  x += x >= 0 ? -t : t;
  y += y >= 0 ? -t : t;
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

const octEncode = (x, y, z) => {
  const l1 = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l1;
  let v = y / l1;
  if (z < 0) {
    const ou = u;
    u = (1 - Math.abs(v)) * (ou >= 0 ? 1 : -1);
    v = (1 - Math.abs(ou)) * (v >= 0 ? 1 : -1);
  }
  return [u, v];
};

/**
 * 노멀 아틀라스 반으로 줄이기: 2×2마다 팔면체 노멀을 벡터로 풀어 덮임(색 알파) 가중 평균 → 다시 인코딩.
 * (인코딩 값을 그대로 섞으면 팔면체 접힌 곳에서 엉뚱한 방향이 된다.) 차폐(B)도 같은 가중 평균.
 */
function halveNormals(normal, alpha, width, height) {
  const w = width / 2;
  const h = height / 2;
  const out = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx = 0, ny = 0, nz = 0, ao = 0, ws = 0;
      for (let k = 0; k < 4; k++) {
        const i = (y * 2 + (k >> 1)) * width + x * 2 + (k & 1);
        const a = alpha[i] / 255 + 1e-3;
        const [px, py, pz] = octDecode((normal[i * 3] / 255) * 2 - 1, (normal[i * 3 + 1] / 255) * 2 - 1);
        nx += px * a;
        ny += py * a;
        nz += pz * a;
        ao += normal[i * 3 + 2] * a;
        ws += a;
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      const [u, v] = octEncode(nx / l, ny / l, nz / l);
      const o = (y * w + x) * 3;
      out[o] = Math.round((u * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((v * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round(ao / ws);
    }
  }
  return out;
}

const rows = (SPECIES.length * VIEWS) / COLS;
const W = COLS * FRAME;
const Hpx = rows * FRAME;
const colorAtlas = Buffer.alloc(W * Hpx * 4);
const normalAtlas = Buffer.alloc(W * Hpx * 3);
const meta = { views: VIEWS, cols: COLS, rows, frame: FRAME, species: [] };

const server = await serve();
const port = server.address().port;
const browser = await chromium.launch();
try {
  for (const [si, s] of SPECIES.entries()) {
    await fetchModel(s);
    const page = await browser.newPage();
    page.on('console', (m) => console.log(`  [page] ${m.text()}`));
    page.on('pageerror', (e) => console.log(`  [page error] ${e.message}`));
    await page.exposeFunction('saveFrame', (key, k, colorB64, normalB64) => {
      const color = Buffer.from(colorB64, 'base64');
      const normal = Buffer.from(normalB64, 'base64');
      const alpha = new Uint8Array(FRAME * FRAME);
      for (let i = 0; i < alpha.length; i++) alpha[i] = color[i * 4 + 3];
      dilate(color, 4, alpha, FRAME);
      dilate(normal, 3, alpha, FRAME);
      const cell = si * VIEWS + k;
      const cx = (cell % COLS) * FRAME;
      const cy = Math.floor(cell / COLS) * FRAME;
      for (let y = 0; y < FRAME; y++) {
        color.copy(colorAtlas, ((cy + y) * W + cx) * 4, y * FRAME * 4, (y + 1) * FRAME * 4);
        normal.copy(normalAtlas, ((cy + y) * W + cx) * 3, y * FRAME * 3, (y + 1) * FRAME * 3);
      }
      process.stdout.write(`\r  ${key} ${k + 1}/${VIEWS}`);
    });
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => window.bakeReady === true);
    const info = await page.evaluate((cfg) => window.bakeTree(cfg), { ...BAKE, key: s.key, url: `/model/${s.id}/${s.res}/${s.id}.gltf` });
    process.stdout.write('\n');
    console.log(`${s.key}: 삼각형 ${info.triangles}, 높이 ${info.height.toFixed(2)}m, 반경 ${info.radius.toFixed(2)}m, 프레임 ${info.size.toFixed(2)}m`, info.seconds);
    meta.species.push({ key: s.key, id: s.id, scale: s.scale, size: info.size, bottom: info.bottom, height: info.height, radius: info.radius, row: (si * VIEWS) / COLS });
    await page.close();
    addCredit({ key: `model-${s.id}`, title: s.id, authors: await polyHavenAuthors(s.id), source: `https://polyhaven.com/a/${s.id}`, license: 'CC0' });
  }
} finally {
  await browser.close();
  server.close();
}

const outDir = ensureDir(join(OUT, 'trees'));
await sharp(colorAtlas, { raw: { width: W, height: Hpx, channels: 4 } })
  .webp({ quality: DELIVERY_Q.treesColor, alphaQuality: 100, smartSubsample: true, effort: 6 })
  .toFile(join(outDir, 'trees_color.webp'));
// 노멀·차폐는 색보다 덜 세밀해도 되므로 반 해상도(용량 ↓). 채널끼리 섞이지 않게 색차 축소 없이.
const atlasAlpha = new Uint8Array(W * Hpx);
for (let i = 0; i < atlasAlpha.length; i++) atlasAlpha[i] = colorAtlas[i * 4 + 3];
await sharp(halveNormals(normalAtlas, atlasAlpha, W, Hpx), { raw: { width: W / 2, height: Hpx / 2, channels: 3 } })
  .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
  .toFile(join(outDir, 'trees_normal.jpg'));
writeFileSync(join(ROOT, 'src', 'data', 'treeMeta.json'), JSON.stringify(meta, null, 2) + '\n');
if (preview) {
  const dir = ensureDir(join(CACHE, 'trees-preview'));
  await sharp(colorAtlas, { raw: { width: W, height: Hpx, channels: 4 } }).png().toFile(join(dir, 'color.png'));
  await sharp(normalAtlas, { raw: { width: W, height: Hpx, channels: 3 } }).png().toFile(join(dir, 'normal.png'));
}
for (const f of ['trees_color.webp', 'trees_normal.jpg']) console.log(f, (statSync(join(outDir, f)).size / 1e6).toFixed(2), 'MB');
