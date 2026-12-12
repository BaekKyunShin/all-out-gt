// 첫 화면이 밝아지는 시각: 주소를 연 뒤 장면 가림막(.scene-veil)이 걷히기 시작하는(불투명도 < 1) 때까지(ms, 페이지 시각 기준).
// 두 배포 빌드(A·B)를 새 컨텍스트로 번갈아 runs번씩 열어 중앙값을 견준다(수직 동기 켬, 1920×1080, 메뉴로 시작).
// 실행: node scripts/perf/reveal.mjs --a http://localhost:4175 --b http://localhost:4176 [--runs 17]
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
const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];

/** 페이지 안: 가림막 불투명도가 처음 1 아래로 내려간 시각을 window.__revealAt에 적는다. */
function watch() {
  const check = () => {
    const v = document.querySelector('.scene-veil');
    if (v && window.__revealAt === undefined && Number(v.style.opacity || '1') < 0.999) window.__revealAt = performance.now();
  };
  new MutationObserver(check).observe(document, { subtree: true, attributes: true, attributeFilter: ['style'], childList: true });
}

const browser = await chromium.launch({ args });
const times = { a: [], b: [] };
for (let i = 0; i < RUNS; i++) {
  for (const k of ['a', 'b']) {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.addInitScript(watch);
    await page.goto(k === 'a' ? A : B);
    await page.waitForFunction(() => window.__revealAt !== undefined, undefined, { timeout: 60_000 });
    const t = await page.evaluate(() => window.__revealAt);
    times[k].push(t);
    await ctx.close();
  }
}
await browser.close();
const med = (v) => {
  const s = [...v].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
console.log(`A 중앙값 ${med(times.a).toFixed(0)}ms (${times.a.map((t) => t.toFixed(0)).join(' ')})`);
console.log(`B 중앙값 ${med(times.b).toFixed(0)}ms (${times.b.map((t) => t.toFixed(0)).join(' ')})`);
