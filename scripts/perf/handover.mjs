// 랜딩의 「게임 시작」으로 이어받은 게임(site/handover.ts)이 /play/를 바로 연 게임보다 느리지 않은지 — 같은 빌드, 같은 시드의 자동 주행을 번갈아 달려
// 상한 없는 프레임 간격, 직렬 일(프레임마다 GPU 기다림), 프레임마다 주 스레드가 쓴 시간 · 스타일/배치 계산 · 그리기 수, 메모리(쓰레기를 치운 뒤)를 견준다.
// 랜딩이 무엇이든 남겼으면 여기서 벌어진다. 다른 시험용 브라우저가 GPU를 같이 쓴 판은 시간이 튀므로(9.8 → 16ms까지) 그 짝은 시간 비교에서 뺀다.
// 측정 빌드를 먼저 띄운다:
//   npx vite build --mode perf --outDir dist-perf && npx vite preview --outDir dist-perf --port 4174 --strictPort
// 실행: node scripts/perf/handover.mjs [--url http://localhost:4174] [--repeat 3] [--warm 5000] [--record 8000] [--serial 4000] [--scene coast]
import { execSync } from 'node:child_process';
import { chromium } from '@playwright/test';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const URL_ = arg('url', 'http://localhost:4174');
const REPEAT = Number(arg('repeat', '3'));
const WARM = Number(arg('warm', '5000'));
const RECORD = Number(arg('record', '8000'));
const SERIAL = Number(arg('serial', '4000'));
const SCENES = { coast: 'track=coast&tod=sunset&weather=clear', alpine: 'track=alpine&tod=day&weather=clear', city: 'track=city&tod=night&weather=rain' };
const GAME = `/play/?lab=1&${SCENES[arg('scene', 'coast')]}&quality=high&drs=0&autopilot=1&cine=0&ai=7&laps=9&seed=7&perfcheck=0`;
const args = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'];

/** 우리 브라우저(pid) 말고 GPU를 쓰는 시험용 브라우저가 떠 있는가. */
const crowded = (pid) =>
  execSync('ps -Ao ppid,command', { maxBuffer: 2 ** 26 })
    .toString()
    .split('\n')
    .some((l) => /^\s*\d+ \/\S*ms-playwright.*--type=gpu-process/.test(l) && parseInt(l) !== pid);

async function run(handed) {
  const server = await chromium.launchServer({ args });
  const pid = server.process().pid;
  const browser = await chromium.connect(server.wsEndpoint());
  let busy = false;
  const watch = setInterval(() => (busy ||= crowded(pid)), 700);
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', (e) => console.error('오류', e.message));
    // 헤드리스는 전체 화면이 되면 창 크기가 바뀐다 → 두 쪽이 같은 크기로 그리게 켜진 척만 한다.
    await page.addInitScript(() => {
      Element.prototype.requestFullscreen = async () => {};
    });
    if (handed) {
      await page.goto(`${URL_}/`);
      await page.waitForTimeout(1500);
      await page.evaluate((href) => document.querySelector('[data-hero-cta]').setAttribute('href', href), GAME);
      await page.locator('[data-hero-cta]').click();
    } else await page.goto(URL_ + GAME);
    await page.waitForFunction(() => window.__apexLab, undefined, { timeout: 60_000 });
    await page.waitForFunction(() => document.documentElement.dataset.phase === 'race', undefined, { timeout: 60_000 });
    await page.waitForTimeout(WARM);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
    const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
    busy = false;
    const from = await read();
    const free = await page.evaluate((ms) => window.__apexLab.record(ms), RECORD);
    const to = await read();
    const each = (name) => (to[name] - from[name]) / free.frames;
    await page.evaluate(() => window.__apexLab.setSerial(true));
    const serial = await page.evaluate((ms) => window.__apexLab.record(ms), SERIAL);
    const quiet = !busy;
    await cdp.send('HeapProfiler.collectGarbage');
    const m = await read();
    return {
      quiet,
      interval: free.interval.mean,
      work: serial.work.mean,
      main: each('TaskDuration') * 1000,
      styles: each('RecalcStyleCount'),
      layouts: each('LayoutCount'),
      calls: free.calls,
      heap: m.JSHeapUsedSize / 2 ** 20,
      nodes: m.Nodes,
      listeners: m.JSEventListeners,
    };
  } finally {
    clearInterval(watch);
    await browser.close();
    await server.close();
  }
}

const got = { direct: [], handed: [] };
for (let i = 0; i < REPEAT; i++) {
  // 차례를 번갈아 바꾼다(맥이 데워지는 몫이 한쪽에 몰리지 않게)
  for (const k of i % 2 ? ['handed', 'direct'] : ['direct', 'handed']) got[k].push(await run(k === 'handed'));
}
for (const k of ['direct', 'handed']) console.log(`${k}: 간격 ${got[k].map((r) => r.interval.toFixed(2) + (r.quiet ? '' : '*')).join(' ')} · 직렬 ${got[k].map((r) => r.work.toFixed(2)).join(' ')}`);
const calm = got.direct.map((r, i) => r.quiet && got.handed[i].quiet);
console.log(`* 다른 브라우저가 GPU를 같이 쓴 판(시간 비교에서 뺀다) — 남은 짝 ${calm.filter(Boolean).length}/${REPEAT}`);
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const se = (v) => (v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - mean(v)) ** 2, 0) / (v.length - 1) / v.length) : 0);
const median = (v) => [...v].sort((a, b) => a - b).reduce((sum, x, i) => (i === (v.length - 1) >> 1 || i === v.length >> 1 ? sum + x / (v.length % 2 ? 1 : 2) : sum), 0);
console.log('| 중앙값 | 바로 연 게임 | 랜딩에서 이어받은 게임 | 차이(짝 평균 ±SE) |\n|---|---:|---:|---:|');
const ROWS = [
  ['프레임 간격(ms)', 'interval', 2, true],
  ['직렬 일(ms)', 'work', 2, true],
  ['주 스레드(프레임마다 ms)', 'main', 2, true],
  ['스타일 계산(프레임마다)', 'styles', 2],
  ['배치 계산(프레임마다)', 'layouts', 2],
  ['그리기 수', 'calls', 0],
  ['JS 메모리(MB)', 'heap', 1],
  ['DOM 노드', 'nodes', 0],
  ['리스너', 'listeners', 0],
];
for (const [name, key, d, timed] of ROWS) {
  const [a, b] = [got.direct, got.handed].map((r) => r.filter((_, i) => !timed || calm[i]).map((x) => x[key]));
  if (!a.length) continue;
  const diff = b.map((v, i) => v - a[i]);
  console.log(`| ${name} | ${median(a).toFixed(d)} | ${median(b).toFixed(d)} | ${mean(diff) >= 0 ? '+' : ''}${mean(diff).toFixed(d)} ±${se(diff).toFixed(d)} |`);
}
