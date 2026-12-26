// 한 바퀴 전체의 프레임 비용과 긴 프레임을, 달린 자리와 함께 잰다(profile.mjs는 출발 뒤 15초쯤까지만 본다). 상대 7대, 1080p, 자동 주행.
// 측정 빌드를 먼저 띄운다: npx vite build --mode perf --outDir dist-perf && npx vite preview --outDir dist-perf --port 4174 --strictPort
// 실행: caffeinate -i node scripts/perf/lap.mjs <트랙:품질[:시간대:날씨]> … [--mode work|live] [--runs 3] [--url http://localhost:4174] [--out 결과.json]
//   예: node scripts/perf/lap.mjs canyon:high city:high
// work(기본): 게임 시계를 1/60초씩 밀며(난수 고정) 프레임마다 GPU를 기다린 일(JS + GPU, ms). 몇 번을 재도 같은 장면이 나오므로, 16.7ms를 넘는 프레임이 있으면
//   다시 달려(--runs 번까지) 프레임마다 가장 작은 값을 고른다: 맥이 끼어든 것은 빠지고 그 자리에서 늘 걸리는 것만 남는다.
// live: 플레이어가 보는 그대로 — 실제 시간, 화면 주기(60Hz), 해상도 자동 조절도 켠다. 25ms를 넘는 프레임과 그 자리, 떨어진 해상도 단계.
import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { clockScript } from './frameClock.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args.splice(i, 2)[1] : fallback;
};
const MODE = arg('mode', 'work');
const RUNS = Number(arg('runs', MODE === 'work' ? '3' : '1'));
const URL_BASE = arg('url', 'http://localhost:4174');
const OUT = arg('out', '');
const LIVE = MODE === 'live';
const GPU_ARGS = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', ...(LIVE ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit'])];

/** 페이지 안: 한 바퀴를 돌며 프레임마다 [ms, 진행거리 m]. 출발 신호 전 3초부터 센다. */
function work() {
  const { realNow, realRaf, step } = window.__shots;
  const gl = document.querySelector('canvas').getContext('webgl2');
  const px = new Uint8Array(4);
  const rows = [];
  return new Promise((done) => {
    const pump = () => {
      const t = realNow();
      step();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const ms = realNow() - t;
      const { s, laps, phase } = window.__apexLab.where();
      rows.push([ms, s, phase === 'race']);
      if (laps > 0 || rows.length > 12000) done(rows);
      else realRaf(pump);
    };
    realRaf(pump);
  });
}
function live() {
  const rows = [];
  let last = 0;
  let level = 0;
  return new Promise((done) => {
    const tick = () => {
      const n = performance.now();
      const { s, laps, phase } = window.__apexLab.where();
      level = Math.max(level, window.__apex?.drs?.level ?? 0);
      if (last) rows.push([n - last, s, phase === 'race']);
      last = n;
      if (laps > 0 || rows.length > 12000) done([...rows, [level, -1, true]]); // 맨 끝 = 가장 낮게 떨어진 해상도 단계
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

const browser = await chromium.launch({ args: GPU_ARGS });
async function lap(track, quality, tod, weather) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (!LIVE) await page.addInitScript(clockScript);
  let inflight = 0;
  let lastNet = Date.now();
  page.on('request', () => (inflight++, (lastNet = Date.now())));
  for (const e of ['requestfinished', 'requestfailed']) page.on(e, () => ((inflight = Math.max(0, inflight - 1)), (lastNet = Date.now())));
  await page.goto(`${URL_BASE}/play/?lab=1&track=${track}&tod=${tod}&weather=${weather}&quality=${quality}${LIVE ? '' : '&drs=0'}&autopilot=1&cine=0&ai=7&laps=9&seed=7&perfcheck=0`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1' && window.__apexLab, undefined, { timeout: 60_000, polling: 100 });
  let rows;
  if (LIVE) rows = await page.evaluate(live);
  else {
    // 다 받고 셰이더 준비(실제 시간 타이머)가 끝날 때까지 프레임 없이 기다린다.
    for (const t0 = Date.now(); Date.now() - t0 < 60_000 && !(inflight === 0 && Date.now() - lastNet > 2500); ) await page.waitForTimeout(250);
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.__shots.reseed(12345));
    rows = await page.evaluate(work);
  }
  await page.close();
  if (errors.length) console.log('오류', track, quality, errors);
  const go = rows.findIndex((r) => r[2]);
  return rows.slice(Math.max(0, go - 180));
}

const f = (v, d = 1) => v.toFixed(d);
const results = [];
for (const job of args) {
  const [track, quality, tod = 'day', weather = 'clear'] = job.split(':');
  const runs = [];
  for (let i = 0; i < RUNS && (LIVE || !runs.length || runs[0].some((_, k) => Math.min(...runs.map((r) => r[k]?.[0] ?? 0)) > 16.7)); i++) runs.push(await lap(track, quality, tod, weather));
  let level;
  const count = runs.length;
  if (LIVE) level = Math.max(...runs.map((r) => r.pop()[0]));
  const n = Math.min(...runs.map((r) => r.length));
  /** 프레임마다 가장 작은 값(live는 판마다 장면이 달라 그대로 잇는다). */
  const best = LIVE ? runs.flat() : runs[0].slice(0, n).map(([, s, race], i) => [Math.min(...runs.map((r) => r[i][0])), s, race]);
  const ms = best.map((r) => r[0]).sort((a, b) => a - b);
  const at = (p) => ms[Math.min(ms.length - 1, Math.floor(ms.length * p))];
  const mean = ms.reduce((a, b) => a + b, 0) / ms.length;
  const race = best.filter((r) => r[2]);
  const time = LIVE ? race.reduce((a, r) => a + r[0], 0) / 1000 / count : race.length / 60;
  const long = best.map(([t, s], i) => ({ t, s, i })).filter((r) => r.t > (LIVE ? 25 : 16.7)).sort((a, b) => b.t - a.t);
  results.push({ track, quality, tod, weather, mode: MODE, runs: runs.map((r) => r.map(([t, s]) => [+t.toFixed(2), Math.round(s)])) });
  console.log(`${track.padEnd(7)}${quality.padEnd(7)}${tod}·${weather} 한 바퀴 ${f(time)}초 ${ms.length}프레임 · 가운데 ${f(at(0.5))} · 평균 ${f(mean)} · p95 ${f(at(0.95))} · p99 ${f(at(0.99))} · 가장 긴 ${f(at(1))}ms${LIVE ? ` · 해상도 단계 ${level}` : ` · ${count}번 달림`}`);
  console.log(`  ${LIVE ? '25ms 넘는' : '늘 16.7ms 넘는'} 프레임 ${long.length}개${long.length ? ': ' + long.slice(0, 8).map((r) => `${f(r.t)}ms(${Math.round(r.s)}m)`).join(' · ') : ''}`);
  if (!LIVE) {
    // 열 토막으로 나눈 가운데 값: 어디가 무거운가
    const L = Math.max(...race.map((r) => r[1]));
    const parts = Array.from({ length: 10 }, (_, k) => race.filter((r) => Math.min(9, Math.floor((r[1] / L) * 10)) === k).map((r) => r[0]).sort((a, b) => a - b));
    console.log(`  ${Math.round(L / 10)}m마다 가운데 값: ${parts.map((p) => (p.length ? f(p[p.length >> 1]) : '-')).join(' ')}`);
  }
}
await browser.close();
if (OUT) await writeFile(OUT, JSON.stringify(results));
