// 서킷마다 첫 화면이 밝아지는 시각·그때까지 받은 양과, 레이스 설정에서 서킷을 바꿀 때 걸리는 시간(가림막)·보이는 멈칫·덜 그려진 화면을 잰다.
// 실행: 배포 빌드를 띄운 뒤(npx vite build && npx vite preview --port 4175 --strictPort)
//   node scripts/perf/trackLoad.mjs --url http://localhost:4175 [--mode first|swap] [--tracks coast,alpine,canyon,city] [--runs 3] [--net 50 [--latency 20]] [--shots <폴더>] [--swaps coast:alpine,alpine:coast] [--back]
//   first: 새 컨텍스트로 메뉴를 연다(캐시 없음). 가림막(.scene-veil)이 걷히기 시작한 때와 그때까지 받은 MB(그 서킷 것만은 「전용」).
//   swap: 레이스 설정에서 서킷 칸을 누른 뒤 가림막(.curtain)이 걷히기 시작한 때, 덮지 않은 동안 가장 긴 프레임. --shots면 걷힌 순간과 잠시 뒤를 찍는다(둘이 다르면 덜 그려진 화면이 보인 것).
//   오갈 때(--back): 같은 페이지에서 되돌아가고 다시 오는 것까지(브라우저 캐시에 있다).
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const URL_ = new URL(arg('url', 'http://localhost:4175'));
if (URL_.pathname === '/') URL_.pathname = arg('path', '/play/');
const MODE = arg('mode', 'first');
const RUNS = Number(arg('runs', '3'));
const NET = Number(arg('net', '0'));
const LATENCY = Number(arg('latency', '20'));
const SHOTS = arg('shots');
const BACK = process.argv.includes('--back');
/** 메뉴의 순서 그대로(칸 번호로 누른다). */
const TRACKS = ['coast', 'alpine', 'canyon', 'city'];
/** 그 서킷만 받는 자료의 폴더. */
const OWN = { alpine: '/assets/alps/', canyon: '/assets/canyon/' };
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];

/** 페이지 안: 프레임마다 시각·장면 가림막·트랙 가림막 세기를 적는다. */
function watch(trackId) {
  performance.setResourceTimingBufferSize(5000);
  localStorage.setItem('apex-overdrive:save', JSON.stringify({ version: 4, settings: { quality: 'high', assists: 0, volume: 0, qualityCheck: 'answered' }, last: { carId: 'lamborghini-aventador-svj', trackId, timeOfDay: 'day', weather: 'clear', laps: 3, opponents: 7 }, seen: { challengeIntro: true } }));
  const log = (window.__frames = []);
  const op = (sel, none) => {
    const e = document.querySelector(sel);
    return !e || e.hidden ? none : Number(e.style.opacity || '1');
  };
  const tick = () => {
    log.push([performance.now(), op('.scene-veil', document.documentElement.dataset.ready === '1' ? 0 : 1), op('.curtain', 0)]);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const browser = await chromium.launch({ args });
async function open(track) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.addInitScript(watch, track);
  if (NET > 0) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: LATENCY, downloadThroughput: (NET * 1e6) / 8, uploadThroughput: (NET * 1e6) / 8 });
  }
  await page.goto(`${URL_.href}?perfcheck=0`);
  await page.waitForFunction(() => window.__frames.some((f) => f[1] < 0.999), undefined, { timeout: 120_000 });
  return { ctx, page };
}
const med = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const row = (name, runs) => console.log(name.padEnd(16), Object.keys(runs[0]).map((k) => `${k} ${med(runs.map((r) => r[k])).toFixed(k.endsWith('MB') ? 1 : 0)}`).join(' · '), `(${runs.map((r) => Object.values(r)[0].toFixed(0)).join(' ')})`);

if (NET > 0) console.log(`망 흉내 ${NET}Mbps · 지연 ${LATENCY}ms`);
if (MODE === 'first') {
  const tracks = arg('tracks', TRACKS.join(',')).split(',');
  const got = Object.fromEntries(tracks.map((t) => [t, []]));
  for (let i = 0; i < RUNS; i++) {
    for (const t of tracks) {
      const { ctx, page } = await open(t);
      await page.waitForTimeout(2500);
      const { log, sizes } = await page.evaluate(() => ({ log: window.__frames, sizes: [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')].map((e) => [e.responseEnd, e.transferSize, e.name]) }));
      const at = log.find((f) => f[1] < 0.999)[0];
      got[t].push({ '밝아짐(ms)': at, MB: sizes.filter(([e]) => e > 0 && e <= at).reduce((s, [, b]) => s + b, 0) / 1048576, '전용 MB': sizes.filter(([, , n]) => OWN[t] && n.includes(OWN[t])).reduce((s, [, b]) => s + b, 0) / 1048576 });
      await ctx.close();
    }
  }
  for (const t of tracks) row(t, got[t]);
} else {
  for (const pair of arg('swaps', 'coast:canyon,coast:alpine,coast:city,city:coast').split(',')) {
    const [from, to] = pair.split(':');
    const [runs, back, again] = [[], [], []];
    for (let i = 0; i < RUNS; i++) {
      const { ctx, page } = await open(from);
      await page.waitForTimeout(3000);
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: '싱글 레이스' }).first().click();
      await page.waitForTimeout(2500);
      const go = async (to, name) => {
        const t0 = await page.evaluate(() => performance.now());
        await page.locator('.k-seg').first().locator('button').nth(TRACKS.indexOf(to)).click();
        await page.waitForFunction((t) => window.__frames.some((f) => f[0] > t && f[2] >= 1) && window.__frames.at(-1)[2] === 0, t0, { timeout: 60_000 });
        if (SHOTS && i === 0) await page.screenshot({ path: `${SHOTS}/${name}-0.jpg`, type: 'jpeg', quality: 85 });
        await page.waitForTimeout(SHOTS ? 3000 : 1200);
        if (SHOTS && i === 0) await page.screenshot({ path: `${SHOTS}/${name}-1.jpg`, type: 'jpeg', quality: 85 });
        const log = (await page.evaluate(() => window.__frames)).filter((f) => f[0] >= t0 - 40);
        const cover = log.findIndex((f) => f[2] >= 1);
        const openAt = log.findIndex((f, k) => k > cover && f[2] < 1);
        let gap = 0;
        // 덮이지 않은 화면에서 다음 화면까지 걸린 시간(다 덮인 동안은 멈춰도 보이지 않는다). 사진을 찍는 동안은 세지 않는다.
        for (let k = 1; k < log.length; k++) if (!SHOTS && log[k - 1][2] < 1) gap = Math.max(gap, log[k][0] - log[k - 1][0]);
        return { '걷히기 시작(ms)': log[openAt][0] - t0, '보이는 가장 긴 프레임(ms)': gap };
      };
      runs.push(await go(to, `${from}-${to}`));
      if (BACK) {
        back.push(await go(from, `${from}-${to}-back`));
        again.push(await go(to, `${from}-${to}-again`));
      }
      await ctx.close();
    }
    row(`${from}→${to}`, runs);
    if (BACK) {
      row('  되돌아가기', back);
      row('  다시 오기', again);
    }
  }
}
await browser.close();
