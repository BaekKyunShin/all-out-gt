// 첫 화면이 밝아지는 시각: 주소를 연 뒤 장면 가림막(.scene-veil)이 걷히기 시작하는(불투명도 < 1) 때까지(ms, 페이지 시각 기준).
// 두 배포 빌드(A·B)를 새 컨텍스트로 번갈아 runs번씩 열어 중앙값을 견준다(수직 동기 켬, 1920×1080, 메뉴로 시작).
// 받은 양(MB)은 밝아지기 시작한 때까지 응답이 끝난 파일의 전송 크기 합(리소스 타이밍 transferSize — 새 컨텍스트라 캐시 없음).
// 실행: node scripts/perf/reveal.mjs --a http://localhost:4175 --b http://localhost:4176 [--runs 17] [--net 20 [--latency 40]]
//   --net: 내려받기 대역(Mbps)을 흉내 낸다(CDP, 크로미움). --latency 기본 40ms(--net을 줄 때).
import { chromium } from '@playwright/test';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
// 배포 빌드의 첫 화면 `/`는 랜딩이라, 주소에 경로가 없으면 게임(`/play/`)을 연다.
const game = (u) => (u && new URL(u).pathname === '/' ? new URL('/play/', u).href : u);
const A = game(arg('a'));
const B = game(arg('b'));
const RUNS = Number(arg('runs', '17'));
const NET = Number(arg('net', '0'));
const LATENCY = Number(arg('latency', NET > 0 ? '40' : '0'));
const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];

/** 페이지 안: 가림막 불투명도가 처음 1 아래로 내려간 시각을 window.__revealAt에, 그때까지 받은 바이트를 __revealBytes에 적는다. */
function watch() {
  performance.setResourceTimingBufferSize(5000);
  const check = () => {
    const v = document.querySelector('.scene-veil');
    if (v && window.__revealAt === undefined && Number(v.style.opacity || '1') < 0.999) {
      const t = performance.now();
      window.__revealAt = t;
      const done = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')].filter((e) => e.responseEnd > 0 && e.responseEnd <= t);
      window.__revealBytes = done.reduce((sum, e) => sum + e.transferSize, 0);
    }
  };
  new MutationObserver(check).observe(document, { subtree: true, attributes: true, attributeFilter: ['style'], childList: true });
}

const browser = await chromium.launch({ args });
const times = { a: [], b: [] };
const bytes = { a: [], b: [] };
for (let i = 0; i < RUNS; i++) {
  for (const k of ['a', 'b']) {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.addInitScript(watch);
    if (NET > 0) {
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: LATENCY, downloadThroughput: (NET * 1e6) / 8, uploadThroughput: (NET * 1e6) / 8 });
    }
    await page.goto(k === 'a' ? A : B);
    await page.waitForFunction(() => window.__revealAt !== undefined, undefined, { timeout: 120_000 });
    const [t, b] = await page.evaluate(() => [window.__revealAt, window.__revealBytes]);
    times[k].push(t);
    bytes[k].push(b);
    await ctx.close();
  }
}
await browser.close();
const med = (v) => {
  const s = [...v].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const mb = (v) => (med(v) / 1048576).toFixed(1);
if (NET > 0) console.log(`망 흉내 ${NET}Mbps · 지연 ${LATENCY}ms`);
console.log(`A 중앙값 ${med(times.a).toFixed(0)}ms · 받은 양 ${mb(bytes.a)}MB (${times.a.map((t) => t.toFixed(0)).join(' ')})`);
console.log(`B 중앙값 ${med(times.b).toFixed(0)}ms · 받은 양 ${mb(bytes.b)}MB (${times.b.map((t) => t.toFixed(0)).join(' ')})`);
