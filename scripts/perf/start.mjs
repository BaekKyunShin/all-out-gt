// 랜딩의 「게임 시작」을 누른 때부터 재는 시각(ms): 전체 화면 · 타이틀 로고가 선 때 · 장면이 밝아지기 시작한 때. 두 배포 빌드(A·B)를 번갈아 runs번씩 열어 중앙값을 견준다.
// 사람처럼 랜딩이 다 뜬 뒤(미리 받기까지) 버튼에 손을 올렸다가 누른다. 한 번마다 새 컨텍스트라 캐시는 랜딩이 받아 둔 것뿐이다.
// 실행: 두 빌드를 띄운 뒤(npx vite preview --outDir <dist> --port 4185 --strictPort)
//   node scripts/perf/start.mjs --a http://localhost:4185 --b http://localhost:4186 [--runs 7] [--net 20 [--latency 40]] [--cpu 4] [--headed]
//   --a만 주면 그 빌드만 잰다. --cpu: CPU를 그 배수만큼 느리게(크로미움). --headed: 진짜 창(전체 화면으로 커지는 시간까지 — 화면에 창이 뜬다).
import { chromium } from '@playwright/test';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const URLS = { a: arg('a'), b: arg('b') };
const RUNS = Number(arg('runs', '7'));
const NET = Number(arg('net', '0'));
const LATENCY = Number(arg('latency', NET > 0 ? '40' : '0'));
const CPU = Number(arg('cpu', '1'));
const HEADED = process.argv.includes('--headed');
const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
if (HEADED) args.push('--window-size=1440,900', '--window-position=60,60');

/** 페이지 안(페이지가 바뀌어도 다시 심긴다): 누른 때(벽시계)를 이 탭에 적고, 그때부터의 ms를 적는다. */
function watch() {
  const KEY = 'perf:start';
  const read = () => JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
  const note = (name) => {
    const t = read();
    if (!t || t[name] !== undefined) return;
    t[name] = Date.now() - t.click;
    sessionStorage.setItem(KEY, JSON.stringify(t));
  };
  document.addEventListener('click', (e) => e.target.closest?.('a[data-play]') && sessionStorage.setItem(KEY, JSON.stringify({ click: Date.now() })), { capture: true });
  document.addEventListener('fullscreenchange', () => document.fullscreenElement && note('fullscreen'));
  new MutationObserver(() => {
    if (document.querySelector('.mn-title__logo.is-in')) note('title');
    const veil = document.querySelector('.scene-veil');
    if (veil && Number(veil.style.opacity || '1') < 0.999) note('reveal');
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
}

const browser = await chromium.launch({ headless: !HEADED, args });
const got = { a: [], b: [] };
for (let i = 0; i < RUNS; i++) {
  for (const k of ['a', 'b']) {
    if (!URLS[k]) continue;
    const context = await browser.newContext(HEADED ? { viewport: null } : { viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.error(`${k} 오류: ${e.message}`));
    await page.addInitScript(watch);
    const cdp = await context.newCDPSession(page);
    if (NET > 0) {
      await cdp.send('Network.enable');
      const bytes = (NET * 1e6) / 8;
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: LATENCY, downloadThroughput: bytes, uploadThroughput: bytes });
    }
    await page.goto(new URL('/', URLS[k]).href, { waitUntil: 'load' });
    // 한가할 때 받는 게임 JS가 다 올 때까지(느린 망이면 더 걸린다)
    await page
      .waitForFunction(() => performance.getEntriesByType('resource').some((r) => /\/assets\/game-[^/]*\.js$/.test(r.name) && r.responseEnd > 0), undefined, { timeout: 30_000 })
      .catch(() => console.error(`${k}: 미리 받기를 기다리다 넘어간다`));
    await page.waitForTimeout(700);
    if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    const cta = page.locator('[data-hero-cta]');
    await cta.hover();
    await page.waitForTimeout(350);
    await cta.click({ noWaitAfter: true });
    await page.waitForURL('**/play/**', { waitUntil: 'commit', timeout: 60_000 });
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('perf:start') ?? '{}').reveal !== undefined, undefined, { timeout: 90_000 });
    const t = await page.evaluate(() => JSON.parse(sessionStorage.getItem('perf:start')));
    got[k].push(t);
    await context.close();
  }
}
await browser.close();

const median = (v) => {
  const s = v.filter((x) => x !== undefined).sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : undefined;
};
const show = (v) => (v === undefined ? '—' : String(v));
for (const name of ['fullscreen', 'title', 'reveal']) {
  const row = ['a', 'b'].filter((k) => got[k].length).map((k) => `${k.toUpperCase()} ${show(median(got[k].map((t) => t[name])))} (${got[k].map((t) => show(t[name])).join(' ')})`);
  console.log(`${{ fullscreen: '전체 화면', title: '타이틀', reveal: '밝아짐' }[name]}: ${row.join('  |  ')}`);
}
