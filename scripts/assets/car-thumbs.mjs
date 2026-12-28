// 차 옆모습 썸네일: public/assets/cars/<id>.glb.z를 게임과 같은 로더·재질로 불러 스튜디오 빛 아래 정측면(앞이 오른쪽)으로 굽는다.
// 결과: public/assets/cars/thumbs/<id>.webp(투명 배경, 모든 차가 같은 틀·같은 축척·같은 접지선),
//       public/assets/cars/thumbs/<id>.tint.z(차체에 고른 색을 입히는 두 빛의 층 — src/data/carTint.ts),
//       src/data/carThumbsMeta.json(틀 크기·접지선·픽셀/미터·차마다 차체 경계) → src/data/carThumbs.ts가 읽는다.
// 실행: node scripts/assets/car-thumbs.mjs [차 id...] [--tint] [--preview]   (Vite로 게임 코드를 내주고 헤드리스 크로미움에서 굽는다. 토큰 필요 없음)
//       --tint: 그림(webp)은 두고 색 입히기 층만 다시 쓴다
//       --preview: 대조 시트를 .assets-cache/car-thumbs-preview/sheet.png(어두운 패널)·sheet-light.png(흰 판)에 쓴다. 확인 페이지는 /lab/thumbs.html
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { createServer } from 'vite';
import { packTint } from '../../src/data/carTint.ts';
import { CACHE, OUT, ROOT, addCredit, ensureDir } from './lib.mjs';

/**
 * 틀(px). 레티나에서 절반(480 × 160)으로 쓴다. groundY = 바퀴가 바닥에 닿는 줄(위에서부터).
 * pxPerMeter는 차 중심면 기준이고 모든 차에 같다 → 가장 긴 차(타이칸 4.963m)가 가로를 거의 채운다.
 */
const FRAME = { width: 960, height: 320, groundY: 296, pxPerMeter: 184 };
/** 차체와 틀 가장자리 사이 최소 여백(px). 이보다 좁으면(새 차가 더 길거나 높으면) 멈춘다. */
const MIN_MARGIN = 6;
const WEBP = { quality: 90, alphaQuality: 100, effort: 6, smartSubsample: true };
/** 한 장 용량 목표(바이트). 넘으면 경고만 한다(한도 검사는 src/data/carThumbs.test.ts). */
const MAX_BYTES = 60_000;

const BAKE = {
  ...FRAME,
  /** 초표본 배율(가로·세로)과 MSAA 표본 수. 크게 그려 톤매핑한 뒤 줄여 가장자리를 매끈하게 한다. */
  ss: 3,
  msaa: 4,
  /** 카메라: 차 중심면에서 거리(m)·높이(m). 20m ≈ 135mm 렌즈(살짝 망원) — 가까운 쪽이 5%쯤만 커 보인다. */
  distance: 20,
  eye: 0.6,
  /** 노출·필름 대비·채도(게임 마무리 효과와 같은 식). 채도는 게임 낮 조건 값, 대비는 흰 차와 검은 타이어가 함께 살게 낮췄다. */
  exposure: 1.1,
  contrast: 1.12,
  saturation: 1.28,
  /** 차 밑 접지 그림자 진하기(0이면 없음). */
  shadow: 0.45,
  /** 유리 너머 가림막(어두운 실내): 양쪽 창을 지나 배경이 비치는 곳을 이 색·불투명도로 막는다. */
  cabin: { color: [0.006, 0.007, 0.009], opacity: 0.86 },
  /** 스튜디오 반사맵(매끈한 빛 돔, carThumbBake.browser.js의 buildStudio). 밝기는 선형 휘도, 각도는 도. */
  studio: {
    /** 반사맵 큐브 한 면(px)·굽는 눈높이(m)·세기. */
    size: 512,
    eye: 0.6,
    intensity: 1,
    /** 방 전체·바닥 밝기. */
    ambient: 0.03,
    floor: 0.01,
    /** 천장 빛: 고도 from → to에서 부드럽게 켜진다. */
    top: { power: 1.8, from: 58, to: 88 },
    /** 카메라 쪽 채움 빛: 중심 고도, 퍼짐(지수가 클수록 좁다). */
    fill: { power: 0.9, tightness: 2, elevation: 12 },
    /** 앞·뒤 채움 빛. */
    ends: 0.3,
  },
  /** 직접광(평행광). from = 빛이 오는 쪽(차 원점 기준, 카메라는 −X), shadow = 그림자를 드리움. 옆면 밝기와 굴곡은 주로 여기서 나온다. */
  lights: [
    // 주광: 카메라 쪽 위·살짝 앞. 그림자를 드리운다.
    { from: [-6, 7, 3], color: [1, 1, 1], power: 2.4, shadow: true },
    // 앞·뒤 채움 빛: 범퍼·램프
    { from: [-3, 2, 8], color: [1, 1, 1], power: 0.5 },
    { from: [-3, 2, -8], color: [1, 1, 1], power: 0.4 },
  ],
  /**
   * 바퀴 스포트라이트(카메라 쪽 바퀴마다 하나): 조도, 바퀴 면에서 거리·높이 차(m, 음수 = 아래에서),
   * 빛 원뿔 반지름 = 바퀴 반지름 × reach, 가장자리 번짐(0~1).
   */
  wheelSpot: { power: 3, distance: 3.5, rise: -0.25, reach: 1.12, penumbra: 0.4 },
};

const args = process.argv.slice(2);
const preview = args.includes('--preview');
const tintOnly = args.includes('--tint');
const only = args.filter((a) => !a.startsWith('--'));
const META = join(ROOT, 'src', 'data', 'carThumbsMeta.json');
const CREDITS = join(OUT, 'credits.json');

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head>
<body><script type="module" src="/scripts/assets/carThumbBake.browser.js"></script></body></html>`;

/** 굽기 페이지를 내주는 Vite 서버(게임의 TS 모듈·three를 게임과 똑같이 풀어 준다). 캐시는 dev 서버와 따로 둔다. */
async function serve() {
  const vite = await createServer({
    root: ROOT,
    cacheDir: join(CACHE, 'vite-car-thumbs'),
    logLevel: 'warn',
    clearScreen: false,
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null, open: false },
    plugins: [
      {
        name: 'car-thumbs-page',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if ((req.url ?? '').split('?')[0] !== '/__car-thumbs') return next();
            res.writeHead(200, { 'content-type': 'text/html' });
            res.end(PAGE);
          });
        },
      },
    ],
  });
  await vite.listen();
  return vite;
}

/** 크레딧: 썸네일은 차 모델을 그린 파생물이라 원본과 같은 조건이다(비상업 포함). 차 항목들에서 저자·라이선스를 모아 한 줄로 남긴다. */
function creditThumbs(ids) {
  const cars = JSON.parse(readFileSync(CREDITS, 'utf8')).filter((e) => ids.includes(e.key.replace(/^car-/, '')) && e.key.startsWith('car-'));
  const missing = ids.filter((id) => !cars.some((e) => e.key === `car-${id}`));
  if (missing.length) throw new Error(`credits.json에 차 항목 없음: ${missing.join(', ')}`);
  const count = new Map();
  for (const e of cars) count.set(e.license, (count.get(e.license) ?? 0) + 1);
  const licenses = [...count].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l} ${n}`);
  addCredit({
    key: 'car-thumbs',
    title: `차 옆모습 썸네일 ${cars.length}장(cars/thumbs/<id>.webp, 색 입히기 층 <id>.tint.z) — 각 차 모델(car-<id>)을 그린 파생물`,
    authors: [...new Set(cars.flatMap((e) => e.authors))],
    source: 'scripts/assets/car-thumbs.mjs',
    license: `원본 모델과 같은 조건(car-<id> 항목: ${licenses.join(' · ')})`,
  });
}

const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`);

/**
 * 대조 시트(구워 둔 파일 그대로): 위에 띠(1/4 크기로 한 줄), 아래에 원래 크기 3열.
 * 접지선에 가는 선을 그어 바퀴 높이가 맞는지, 띠에서 차 크기 차이가 보이는지 확인한다.
 */
async function sheet(file, ids, bg, ink) {
  const { width: W, height: H, groundY: G } = FRAME;
  const cols = 3;
  const small = { w: W / 4, h: H / 4 };
  const stripH = small.h + 40;
  const width = Math.max(cols * W, ids.length * small.w);
  const height = stripH + Math.ceil(ids.length / cols) * H;
  const layers = [{ input: svg(width, height, `<rect x="0" y="${20 + G / 4}" width="${width}" height="1" fill="${ink}" opacity="0.25"/>`), left: 0, top: 0 }];
  for (const [i, id] of ids.entries()) {
    const src = join(outDir, `${id}.webp`);
    layers.push({ input: await sharp(src).resize(small.w, small.h).png().toBuffer(), left: i * small.w, top: 20 });
    const x = (i % cols) * W;
    const y = stripH + Math.floor(i / cols) * H;
    const label = `${id} · ${(statSync(src).size / 1000).toFixed(1)}KB`;
    layers.push({
      input: svg(W, H, `<rect x="0" y="${G}" width="${W}" height="1" fill="${ink}" opacity="0.25"/><text x="14" y="26" font-family="monospace" font-size="16" fill="${ink}" opacity="0.7">${label}</text>`),
      left: x,
      top: y,
    });
    layers.push({ input: src, left: x, top: y });
  }
  await sharp({ create: { width, height, channels: 4, background: bg } }).composite(layers).png().toFile(file);
  console.log('대조 시트:', file);
}

const outDir = ensureDir(join(OUT, 'cars', 'thumbs'));
const vite = await serve();
const port = vite.httpServer.address().port;
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const baked = [];
let ids;
try {
  const page = await browser.newPage();
  page.on('console', (m) => console.log(`  [page] ${m.text()}`));
  page.on('pageerror', (e) => console.log(`  [page error] ${e.message}`));
  await page.goto(`http://127.0.0.1:${port}/__car-thumbs`);
  await page.waitForFunction(() => window.bakeReady === true, null, { timeout: 120_000 });
  ids = await page.evaluate(() => window.carThumbIds);
  const unknown = only.filter((id) => !ids.includes(id));
  if (unknown.length) throw new Error(`모르는 차: ${unknown.join(', ')}`);
  for (const id of only.length ? only : ids) {
    const r = await page.evaluate((cfg) => window.bakeCarThumb(cfg), { ...BAKE, id });
    const { ss } = BAKE;
    const box = { x0: Math.floor(r.box.x0 / ss), x1: Math.ceil(r.box.x1 / ss), y0: Math.floor(r.box.y0 / ss), y1: Math.ceil(r.box.y1 / ss) };
    if (box.x0 < MIN_MARGIN || box.x1 > FRAME.width - MIN_MARGIN || box.y0 < MIN_MARGIN) {
      throw new Error(`${id}: 틀에 여백이 모자람 ${JSON.stringify(box)} — FRAME의 pxPerMeter를 줄이거나 height를 늘릴 것`);
    }
    if (Math.abs(r.box.y1 - FRAME.groundY * ss) > 1) throw new Error(`${id}: 접지선이 어긋남(${r.box.y1 / ss} ≠ ${FRAME.groundY})`);
    const tint = deflateSync(packTint(Buffer.from(r.tint, 'base64'), FRAME.width), { level: 9 });
    writeFileSync(join(outDir, `${id}.tint.z`), tint);
    if (tintOnly) {
      console.log(`${id}: 색 입히기 층 ${(tint.length / 1000).toFixed(1)}KB`);
      continue;
    }
    const png = await sharp(Buffer.from(r.rgba, 'base64'), { raw: { width: FRAME.width * ss, height: FRAME.height * ss, channels: 4 } })
      .resize(FRAME.width, FRAME.height, { kernel: 'lanczos3', fit: 'fill' })
      .png()
      .toBuffer();
    const file = join(outDir, `${id}.webp`);
    await sharp(png).webp(WEBP).toFile(file);
    const bytes = statSync(file).size;
    baked.push({ id, box });
    const drawn = (box.x1 - box.x0) / FRAME.pxPerMeter;
    console.log(`${id}: ${(bytes / 1000).toFixed(1)}KB${bytes > MAX_BYTES ? ' (목표 초과!)' : ''}, 차체 x ${box.x0}~${box.x1} y ${box.y0}~${box.y1}, 그려진 길이 ${drawn.toFixed(3)}m(스펙 ${r.size.length}m)`);
  }
} finally {
  await browser.close();
  await vite.close();
}

// 메타: 일부만 구웠으면 나머지 차의 경계는 그대로 둔다. 차 순서는 게임 목록(CARS) 순서.
const old = existsSync(META) ? JSON.parse(readFileSync(META, 'utf8')) : { cars: {} };
const sameFrame = Object.keys(FRAME).every((k) => old[k] === FRAME[k]);
const boxes = sameFrame ? { ...old.cars } : {};
for (const b of baked) boxes[b.id] = { x0: b.box.x0, x1: b.box.x1, y0: b.box.y0 };
const cars = Object.fromEntries(ids.filter((id) => boxes[id]).map((id) => [id, boxes[id]]));
writeFileSync(META, JSON.stringify({ ...FRAME, cars }, null, 2) + '\n');
creditThumbs(Object.keys(cars));
if (!sameFrame && Object.keys(cars).length < ids.length) console.warn('틀이 바뀌었는데 일부만 구웠습니다. 인자 없이 다시 실행해 전부 구우세요.');

if (preview) {
  const dir = ensureDir(join(CACHE, 'car-thumbs-preview'));
  // 어두운 쪽은 설계 문서의 패널 색(--graphite가 어두운 장면 위에 얹힌 정도), 밝은 쪽은 포커스 플레이트(--paper).
  await sheet(join(dir, 'sheet.png'), Object.keys(cars), '#12151a', '#f4f5f1');
  await sheet(join(dir, 'sheet-light.png'), Object.keys(cars), '#f4f5f1', '#0b0d11');
}
