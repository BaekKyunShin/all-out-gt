// 고정 장면 스크린샷과 비교: 최적화 전·후 화면이 같은지 본다(합격 기준: 평균 차이 0.5/255 미만 + 차이 지도에 눈에 띄는 곳 없음).
// 시간 고정: rAF를 이 스크립트가 쥔다 — 에셋을 다 받을 때까지 프레임을 하나도 돌리지 않고(타이머·네트워크는 실제 시간),
// 그 뒤 정확히 1/60초씩 N프레임을 돌린 직후 같은 작업 안에서 캔버스를 읽는다. performance.now·Date는 그 프레임 시각, Math.random은 시드 고정.
// 실행:
//   node scripts/perf/shots.mjs capture --url http://localhost:4173 --out <폴더> [--scenes coast,alpine,city,coastday] [--quality high,low] [--frames 120,700] [--extra 'lab=1&off=matsort']
//   node scripts/perf/shots.mjs compare <폴더A> <폴더B> [--out <차이 지도 폴더>] [--gain 16]
// 배포 빌드에서 찍는다(npx vite build && npx vite preview — 4173). 비교할 두 빌드는 다른 포트로 띄운다(npx vite preview --outDir <dist> --port 4175 --strictPort).
import { chromium } from '@playwright/test';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { clockScript } from './frameClock.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};

/**
 * 장면. 출발 신호까지 기다리는 시간은 Math.random(장면을 지을 때 뽑는다)이라, 장면에 물체 수가 바뀌는 최적화(three가 객체마다
 * UUID로 난수를 쓴다)는 출발 뒤 화면이 시각째 어긋난다 — 그런 비교는 출발 전 시네마틱(…cine: 항공 컷·차 둘레 컷)을 여러 프레임 찍는다.
 */
const SCENES = {
  coast: 'track=coast&tod=sunset&weather=clear&cine=0',
  alpine: 'track=alpine&tod=day&weather=clear&cine=0',
  alpinesunset: 'track=alpine&tod=sunset&weather=clear&cine=0',
  alpinenight: 'track=alpine&tod=night&weather=clear&cine=0',
  alpinerain: 'track=alpine&tod=day&weather=rain&cine=0',
  alpinesnow: 'track=alpine&tod=day&weather=snow&cine=0',
  alpinenightrain: 'track=alpine&tod=night&weather=rain&cine=0',
  alpinenightsnow: 'track=alpine&tod=night&weather=snow&cine=0',
  coastsnow: 'track=coast&tod=sunset&weather=snow&cine=0',
  canyon: 'track=canyon&tod=day&weather=clear&cine=0',
  canyonsunset: 'track=canyon&tod=sunset&weather=clear&cine=0',
  canyonnight: 'track=canyon&tod=night&weather=clear&cine=0',
  canyonrain: 'track=canyon&tod=day&weather=rain&cine=0',
  city: 'track=city&tod=night&weather=rain&cine=0',
  coastday: 'track=coast&tod=day&weather=clear&cine=0',
  cityday: 'track=city&tod=day&weather=clear&cine=0',
  coastcine: 'track=coast&tod=sunset&weather=clear&cine=1',
  citycine: 'track=city&tod=night&weather=rain&cine=1',
  coastdaycine: 'track=coast&tod=day&weather=clear&cine=1',
};

async function capture() {
  const url = arg('url', 'http://localhost:4173');
  const out = arg('out');
  if (!out) throw new Error('--out 폴더가 필요하다');
  await mkdir(out, { recursive: true });
  const scenes = arg('scenes', 'coast,alpine,city,coastday').split(',');
  const qualities = arg('quality', 'high').split(',');
  const frames = arg('frames', '120,700').split(',').map(Number);
  /** 덧붙일 주소 값(측정 빌드의 실험실 스위치 등, 예: lab=1&off=matsort). */
  const extra = arg('extra', '');
  const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
  const browser = await chromium.launch({ args });
  for (const scene of scenes) {
    for (const quality of qualities) {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(clockScript);
      let inflight = 0;
      let lastNet = Date.now();
      page.on('request', () => {
        inflight++;
        lastNet = Date.now();
      });
      const settle = () => {
        inflight = Math.max(0, inflight - 1);
        lastNet = Date.now();
      };
      page.on('requestfinished', settle);
      page.on('requestfailed', settle);
      await page.goto(`${url}/play/?${SCENES[scene]}&quality=${quality}&drs=0&autopilot=1&ai=7&laps=3&seed=7&perfcheck=0${extra ? `&${extra}` : ''}`);
      await page.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 60_000, polling: 200 });
      // 에셋(차 원본·하늘·텍스처)을 다 받고 셰이더 준비(실제 시간 타이머)가 끝날 때까지 프레임 없이 기다린다.
      const t0 = Date.now();
      while (Date.now() - t0 < 90_000) {
        await page.waitForTimeout(500);
        if (inflight === 0 && Date.now() - lastNet > 4000) break;
      }
      await page.waitForTimeout(3000);
      await page.evaluate(() => window.__shots.reseed(12345));
      let done = 0;
      for (const n of frames) {
        const dataUrl = await page.evaluate((k) => window.__shots.run(k), n - done);
        done = n;
        const file = join(out, `${scene}-${quality}-f${n}.png`);
        await writeFile(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
        console.log('찍음', file);
      }
      if (errors.length) console.log('오류', scene, quality, errors);
      await page.close();
    }
  }
  await browser.close();
}

async function compare() {
  const [a, b] = [argv[1], argv[2]];
  const out = arg('out');
  const gain = Number(arg('gain', '16'));
  if (out) await mkdir(out, { recursive: true });
  const files = (await readdir(a)).filter((f) => f.endsWith('.png')).sort();
  const rows = [];
  for (const f of files) {
    const [ra, rb] = await Promise.all([sharp(join(a, f)).removeAlpha().raw().toBuffer({ resolveWithObject: true }), sharp(join(b, f)).removeAlpha().raw().toBuffer({ resolveWithObject: true })]);
    const { width, height } = ra.info;
    const da = ra.data;
    const db = rb.data;
    const map = Buffer.alloc(width * height);
    let sum = 0;
    let max = 0;
    let over2 = 0;
    let over8 = 0;
    for (let p = 0, i = 0; p < width * height; p++, i += 3) {
      const d0 = Math.abs(da[i] - db[i]);
      const d1 = Math.abs(da[i + 1] - db[i + 1]);
      const d2 = Math.abs(da[i + 2] - db[i + 2]);
      sum += d0 + d1 + d2;
      const m = Math.max(d0, d1, d2);
      if (m > max) max = m;
      if (m > 2) over2++;
      if (m > 8) over8++;
      map[p] = Math.min(255, m * gain);
    }
    const mean = sum / (width * height * 3);
    rows.push({ file: f, mean, max, over2: over2 / (width * height), over8: over8 / (width * height) });
    if (out) await sharp(map, { raw: { width, height, channels: 1 } }).png().toFile(join(out, f.replace('.png', '-diff.png')));
  }
  console.log('| 장면 | 평균 차이(/255) | 최대 | 2 넘는 픽셀 | 8 넘는 픽셀 |');
  console.log('|---|---:|---:|---:|---:|');
  for (const r of rows) console.log(`| ${r.file} | ${r.mean.toFixed(3)} | ${r.max} | ${(r.over2 * 100).toFixed(3)}% | ${(r.over8 * 100).toFixed(3)}% |`);
  if (out) await writeFile(join(out, 'compare.json'), JSON.stringify(rows, null, 1));
}

if (cmd === 'capture') await capture();
else if (cmd === 'compare') await compare();
else console.log('사용법: node scripts/perf/shots.mjs capture|compare … (파일 첫 주석 참고)');
