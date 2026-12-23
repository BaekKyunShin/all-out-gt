// 반투명한 차 여러 대의 프레임 비용을 AI 차와 견준다(친구 방 — lab/ghost.html?n=7). 약 1분.
// 먼저 개발 서버를 띄운다: npx vite --config vite.agent.config.ts --port 5187 --strictPort
// 실행: node scripts/room/ghost-cost.mjs [--url http://localhost:5187] [--quality low,high] [--shots <폴더>]
import { chromium } from '@playwright/test';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const base = arg('url', 'http://localhost:5187');
const shots = arg('shots', '');
const SHOWS = [0, 1, 3, 7].map((count) => ({ kind: 'ghost', count })).concat({ kind: 'ai', count: 7 });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const open = async (query) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error('페이지 오류', e.message));
  await page.goto(`${base}/lab/ghost.html?view=chase&${query}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60_000 });
  return page;
};
try {
  for (const quality of arg('quality', 'low,high').split(',')) {
    for (const [layout, cond] of [['pack', 'tod=day&weather=clear'], ['grid', 'tod=day&weather=clear'], ['pack', 'tod=night&weather=rain']]) {
      const page = await open(`quality=${quality}&n=7&layout=${layout}&${cond}`);
      const rows = await page.evaluate((s) => window.__ghost.measure(s), SHOWS);
      const zero = rows[0].serialMs;
      console.log(`\n${quality} · ${layout} · ${cond}`);
      for (const r of rows) console.log(`  ${r.kind} ${r.count}대  프레임 ${r.serialMs.toFixed(2)}ms (+${(r.serialMs - zero).toFixed(2)})  JS ${r.jsMs.toFixed(2)}ms  그리기 ${r.calls}회  프로그램 ${r.programs}`);
      if (shots) await page.screenshot({ path: `${shots}/ghost-${quality}-${layout}-${cond.includes('night') ? 'night-rain' : 'day'}.png` });
      await page.close();
    }
  }
  // 재질 14개(차마다 색 · 깊이)가 셰이더 프로그램을 같이 쓰는지: 한 대와 일곱 대의 프로그램 수가 같아야 한다.
  const programs = [];
  for (const n of [1, 7]) {
    const page = await open(`quality=low&n=${n}`);
    programs.push((await page.evaluate((c) => window.__ghost.measure([{ kind: 'ghost', count: c }], 1), n))[0].programs);
    await page.close();
  }
  console.log(`\n프로그램 수: 반투명한 차 1대 ${programs[0]} · 7대 ${programs[1]}`);
} finally {
  await browser.close();
}
