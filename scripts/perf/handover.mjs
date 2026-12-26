// 랜딩의 「게임 시작」으로 이어받은 게임(site/handover.ts)이 /play/를 바로 연 게임보다 느리지 않은지 — 같은 빌드, 같은 시드의 자동 주행을 번갈아 달려
// 상한 없는 프레임 간격, 직렬 일(프레임마다 GPU 기다림), JS 시간, 메모리(쓰레기를 치운 뒤)를 견준다. 랜딩이 무엇이든 남겼으면 여기서 벌어진다.
// 측정 빌드를 먼저 띄운다:
//   npx vite build --mode perf --outDir dist-perf && npx vite preview --outDir dist-perf --port 4174 --strictPort
// 실행: node scripts/perf/handover.mjs [--url http://localhost:4174] [--repeat 3] [--warm 5000] [--record 8000] [--serial 4000] [--scene coast]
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
const GAME = `/play/?lab=1&${SCENES[arg('scene', 'coast')]}&quality=high&drs=0&autopilot=1&cine=0&ai=7&laps=9&perfcheck=0`;
const args = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'];

async function run(handed) {
  const browser = await chromium.launch({ args });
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
    const free = await page.evaluate((ms) => window.__apexLab.record(ms), RECORD);
    await page.evaluate(() => window.__apexLab.setSerial(true));
    const serial = await page.evaluate((ms) => window.__apexLab.record(ms), SERIAL);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('Performance.enable');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
    return { interval: free.interval.mean, work: serial.work.mean, js: serial.cpu.mean, heap: m.JSHeapUsedSize / 2 ** 20, nodes: m.Nodes, listeners: m.JSEventListeners };
  } finally {
    await browser.close();
  }
}

const got = { direct: [], handed: [] };
for (let i = 0; i < REPEAT; i++) {
  // 차례를 번갈아 바꾼다(맥이 데워지는 몫이 한쪽에 몰리지 않게)
  for (const k of i % 2 ? ['handed', 'direct'] : ['direct', 'handed']) got[k].push(await run(k === 'handed'));
}
console.log(['direct', 'handed'].map((k) => `${k}: 간격 ${got[k].map((r) => r.interval.toFixed(2)).join(' ')} · 직렬 ${got[k].map((r) => r.work.toFixed(2)).join(' ')}`).join('\n'));
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const se = (v) => (v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - mean(v)) ** 2, 0) / (v.length - 1) / v.length) : 0);
console.log('| | 바로 연 게임 | 랜딩에서 이어받은 게임 | 차이(짝 평균 ±SE) |\n|---|---:|---:|---:|');
for (const [name, key, d] of [['프레임 간격(ms)', 'interval', 2], ['직렬 일(ms)', 'work', 2], ['JS(ms)', 'js', 2], ['JS 메모리(MB)', 'heap', 1], ['DOM 노드', 'nodes', 0], ['리스너', 'listeners', 0]]) {
  const [a, b] = [got.direct, got.handed].map((r) => r.map((x) => x[key]));
  const diff = b.map((v, i) => v - a[i]);
  console.log(`| ${name} | ${mean(a).toFixed(d)} | ${mean(b).toFixed(d)} | ${mean(diff) >= 0 ? '+' : ''}${mean(diff).toFixed(d)} ±${se(diff).toFixed(d)} |`);
}
