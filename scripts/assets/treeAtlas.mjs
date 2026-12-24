// 나무 모델 → 수평 링 시점별 색·노멀 아틀라스(trees.mjs·conifers.mjs가 같이 쓴다). 헤드리스 크로미움에서 treeBake.browser.js로 굽는다.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { chromium } from '@playwright/test';
import { ROOT } from './lib.mjs';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
</head><body><script type="module" src="/bake.js"></script></body></html>`;

/** 굽기 페이지·three·모델 파일을 내주는 임시 서버. */
export function serve(models) {
  const roots = { '/three/': join(ROOT, 'node_modules', 'three'), ...models };
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (url === '/' || url === '/blank') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(url === '/' ? PAGE : PAGE.replace(/<script[^>]*src=[^>]*><\/script>/, ''));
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

/**
 * 나무마다 시점을 돌며 구워 아틀라스 두 장으로 잇는다. species: { key, url, ...굽기 설정 덮어쓰기 }, width: 프레임 가로(정사각으로 그려 가운데만 자른다), roots: 모델 파일 주소 → 폴더.
 */
export async function bakeAtlas({ species, views, cols, frame, width = frame, bake, roots }) {
  const rows = (species.length * views) / cols;
  const W = cols * width;
  const H = rows * frame;
  const crop = (frame - width) / 2;
  const color = Buffer.alloc(W * H * 4);
  const normal = Buffer.alloc(W * H * 3);
  const infos = [];
  const server = await serve(roots);
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  try {
    for (const [si, { key, url, ...own }] of species.entries()) {
      const page = await browser.newPage();
      page.on('console', (m) => console.log(`  [page] ${m.text()}`));
      page.on('pageerror', (e) => console.log(`  [page error] ${e.message}`));
      await page.exposeFunction('saveFrame', (_, k, colorB64, normalB64) => {
        const c = Buffer.from(colorB64, 'base64');
        const n = Buffer.from(normalB64, 'base64');
        const alpha = new Uint8Array(frame * frame);
        for (let i = 0; i < alpha.length; i++) alpha[i] = c[i * 4 + 3];
        dilate(c, 4, alpha, frame);
        dilate(n, 3, alpha, frame);
        const cell = si * views + k;
        const cx = (cell % cols) * width;
        const cy = Math.floor(cell / cols) * frame;
        for (let y = 0; y < frame; y++) {
          c.copy(color, ((cy + y) * W + cx) * 4, (y * frame + crop) * 4, (y * frame + crop + width) * 4);
          n.copy(normal, ((cy + y) * W + cx) * 3, (y * frame + crop) * 3, (y * frame + crop + width) * 3);
        }
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => window.bakeReady === true);
      const info = await page.evaluate((cfg) => window.bakeTree(cfg), { ...bake, views, frame, aspect: width / frame, key, url, ...own });
      console.log(`${key}: 삼각형 ${info.triangles}, 높이 ${info.height.toFixed(2)}m, 반경 ${info.radius.toFixed(2)}m, 프레임 ${info.size.toFixed(2)}m`, info.seconds);
      infos.push({ ...info, row: (si * views) / cols });
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  const alpha = new Uint8Array(W * H);
  for (let i = 0; i < alpha.length; i++) alpha[i] = color[i * 4 + 3];
  return { color, normal: halveNormals(normal, alpha, W, H), W, H, rows, infos };
}
