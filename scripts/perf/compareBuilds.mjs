// 두 측정 빌드(A = 바꾸기 전, B = 바꾼 뒤)의 프레임 비용을 번갈아 띄워 비교한다 — 실행 중에 켜고 끌 수 없는 바꿈(구역 나누기 등)용.
// 같은 시드·자동 주행이라 출발 뒤 같은 시각에는 같은 길을 달린다. 페이지마다 출발 warm ms 뒤 record ms 동안
// 상한 없는 간격 평균을 재고, 이어서 직렬 일(프레임마다 GPU 기다림) 평균을 잰다. A B A B … 순서로 repeat번.
// 실행(측정 빌드 둘을 다른 포트로 띄운 뒤):
//   npx vite build --mode perf --outDir dist-perf-a  (바꾸기 전 커밋에서)  →  npx vite preview --outDir dist-perf-a --port 4177 --strictPort
//   caffeinate -i node scripts/perf/compareBuilds.mjs --a http://localhost:4177 --b http://localhost:4178 [--scenes coast,alpine,city] [--quality high]
//        [--repeat 3] [--warm 7000] [--record 20000] [--serial 8000] [--dpr 1]
import { chromium } from '@playwright/test';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const A = arg('a');
const B = arg('b');
if (!A || !B) {
  console.error('--a, --b(측정 빌드 주소)가 필요하다');
  process.exit(1);
}
const SCENES = {
  coast: 'track=coast&tod=sunset&weather=clear',
  alpine: 'track=alpine&tod=day&weather=clear',
  city: 'track=city&tod=night&weather=rain',
};
const scenes = arg('scenes', 'coast,alpine,city').split(',');
const qualities = arg('quality', 'high').split(',');
const REPEAT = Number(arg('repeat', '3'));
const WARM = Number(arg('warm', '7000'));
const RECORD = Number(arg('record', '20000'));
const SERIAL = Number(arg('serial', '8000'));
const DPR = Number(arg('dpr', '1'));
const GPU_ARGS = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--enable-precise-memory-info'];

async function run(base, scene, quality) {
  const browser = await chromium.launch({ args: GPU_ARGS });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: DPR });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/play/?lab=1&${SCENES[scene]}&quality=${quality}&drs=0&autopilot=1&cine=0&ai=7&laps=9&seed=7&perfcheck=0`);
    await page.waitForFunction(() => window.__apexLab, undefined, { timeout: 60_000 });
    await page.waitForTimeout(WARM);
    const free = await page.evaluate((ms) => window.__apexLab.record(ms).then((r) => ({ mean: r.interval.mean, calls: r.calls, triangles: r.triangles, js: r.cpu.mean })), RECORD);
    await page.evaluate(() => window.__apexLab.setSerial(true));
    const serial = await page.evaluate((ms) => window.__apexLab.record(ms).then((r) => ({ work: r.work.mean, js: r.cpu.mean })), SERIAL);
    return { free, serial, errors };
  } finally {
    await browser.close();
  }
}

const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const se = (v) => (v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - mean(v)) ** 2, 0) / (v.length - 1) / v.length) : 0);
const f = (v, d = 2) => v.toFixed(d);

for (const scene of scenes) {
  for (const quality of qualities) {
    const res = { a: [], b: [] };
    for (let i = 0; i < REPEAT; i++) {
      for (const k of ['a', 'b']) {
        const r = await run(k === 'a' ? A : B, scene, quality);
        res[k].push(r);
        console.log(`  ${scene} ${quality} ${k.toUpperCase()}${i + 1}: 간격 ${f(r.free.mean)} · 직렬 일 ${f(r.serial.work)} · JS ${f(r.serial.js)} · 그리기 ${f(r.free.calls, 0)} · 삼각형 ${f(r.free.triangles / 1e6)}M${r.errors.length ? ` 오류 ${r.errors.join(' / ')}` : ''}`);
      }
    }
    const pick = (k, fn) => res[k].map(fn);
    const fa = pick('a', (r) => r.free.mean);
    const fb = pick('b', (r) => r.free.mean);
    const wa = pick('a', (r) => r.serial.work);
    const wb = pick('b', (r) => r.serial.work);
    const diffF = fa.map((v, i) => v - fb[i]);
    const diffW = wa.map((v, i) => v - wb[i]);
    console.log(`### ${scene} · ${quality} · 배율 ${DPR}`);
    console.log(`| | A(전) | B(후) | 줄어든 값(A−B, 짝 평균 ±SE) |`);
    console.log(`|---|---:|---:|---:|`);
    console.log(`| 상한 없는 간격(ms) | ${f(mean(fa))} | ${f(mean(fb))} | ${f(mean(diffF))} ±${f(se(diffF))} |`);
    console.log(`| 직렬 일(ms) | ${f(mean(wa))} | ${f(mean(wb))} | ${f(mean(diffW))} ±${f(se(diffW))} |`);
    console.log(`| 직렬 JS(ms) | ${f(mean(pick('a', (r) => r.serial.js)))} | ${f(mean(pick('b', (r) => r.serial.js)))} | |`);
    console.log(`| 그리기 · 삼각형(M) | ${f(mean(pick('a', (r) => r.free.calls)), 0)} · ${f(mean(pick('a', (r) => r.free.triangles)) / 1e6)} | ${f(mean(pick('b', (r) => r.free.calls)), 0)} · ${f(mean(pick('b', (r) => r.free.triangles)) / 1e6)} | |`);
  }
}
