// 서킷을 바꿀 때의 시간표(누른 때 = 0): 받기 · 워커마다의 일 · 셰이더 짓기 · 긴 작업. 배포 빌드를 4175에 띄운 뒤
//   node docs/plans/2026-12-25-canyon-track/swapline.mjs coast canyon [full]
import { chromium } from '@playwright/test';
const [from, to, full] = process.argv.slice(2);
const TRACKS = ['coast', 'alpine', 'canyon', 'city'];
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await (await b.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
await p.addInitScript((trackId) => {
  localStorage.setItem('apex-overdrive:save', JSON.stringify({ version: 4, settings: { quality: 'high', assists: 0, volume: 0, qualityCheck: 'answered' }, last: { carId: 'lamborghini-aventador-svj', trackId, timeOfDay: 'day', weather: 'clear', laps: 3, opponents: 7 }, seen: { challengeIntro: true } }));
  const L = (window.__tl = []); const now = () => performance.now();
  const f = window.fetch; window.fetch = async (...a) => { const s = now(); const u = String(a[0]?.url ?? a[0]).split('/').slice(-1)[0]; const r = await f(...a); const o = r.arrayBuffer.bind(r); r.arrayBuffer = async () => { const x = await o(); L.push(['받기', u, s, now()]); return x; }; const bl = r.blob.bind(r); r.blob = async () => { const x = await bl(); L.push(['받기', u, s, now()]); return x; }; return r; };
  const W = window.Worker; let id = 0; window.Worker = class extends W { constructor(u, o) { super(u, o); this.__id = ++id; this.__q = []; this.addEventListener('message', () => { const j = this.__q.shift(); if (j) L.push(['워커' + this.__id, j.name, j.s, now()]); }); } postMessage(m, ...r) { const name = JSON.stringify(m, (k, v) => (ArrayBuffer.isView(v) || v instanceof ArrayBuffer ? `[${v.byteLength}]` : v)).replace(/http:[^"]*\//, '').slice(0, 110); this.__q.push({ name, s: now() }); return super.postMessage(m, ...r); } };
  const P = WebGL2RenderingContext.prototype; const lk = P.linkProgram; P.linkProgram = function (g) { L.push(['짓기', 'program', now(), now()]); return lk.call(this, g); };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) L.push(['긴 작업', '', e.startTime, e.startTime + e.duration]); }).observe({ entryTypes: ['longtask'] });
  window.__f = []; const op = (s) => { const e = document.querySelector(s); return !e || e.hidden ? 0 : Number(e.style.opacity || '1'); };
  const tick = () => { const v = document.querySelector('.scene-veil'); if (v && window.__rev === undefined && Number(v.style.opacity || '1') < 0.999) window.__rev = now(); window.__f.push([now(), op('.curtain')]); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
}, from);
await p.goto('http://localhost:4175/play/?perfcheck=0'); await p.waitForFunction(() => window.__rev !== undefined, undefined, { timeout: 60000 });
await p.waitForTimeout(3000); await p.keyboard.press('Enter'); await p.getByRole('button', { name: '싱글 레이스' }).first().click(); await p.waitForTimeout(2500);
const t0 = await p.evaluate(() => performance.now());
await p.locator('.k-seg').first().locator('button').nth(TRACKS.indexOf(to)).click();
await p.waitForFunction((t) => window.__f.some((f) => f[0] > t && f[1] >= 1) && window.__f.at(-1)[1] === 0, t0, { timeout: 60000 });
const [L, F] = await p.evaluate(() => [window.__tl, window.__f]);
const g = F.filter((f) => f[0] >= t0); const c = g.findIndex((f) => f[1] >= 1); const o = g.findIndex((f, k) => k > c && f[1] < 1);
console.log(`== ${from}→${to} 덮임 ${(g[c][0] - t0).toFixed(0)} · 걷히기 시작 ${(g[o][0] - t0).toFixed(0)}`);
const M = L.filter((e) => e[2] >= t0 - 5 && e[2] < g[o][0]).sort((a, d) => a[2] - d[2]);
const W = M.filter((e) => e[0].startsWith('워커')); const got = M.filter((e) => e[0] === '받기'); const links = M.filter((e) => e[0] === '짓기');
const span = (v) => (v.length ? `${(Math.min(...v.map((e) => e[2])) - t0).toFixed(0)}~${(Math.max(...v.map((e) => e[3])) - t0).toFixed(0)}` : '-');
console.log('받기', span(got), '워커', span(W), `(${W.length}일)`, '셰이더', links.map((e) => (e[2] - t0).toFixed(0)).join(' '));
if (full) for (const [k, n, s, e] of M) if (k !== '짓기') console.log(`${(s - t0).toFixed(0).padStart(5)} → ${(e - t0).toFixed(0).padStart(5)} (${(e - s).toFixed(0).padStart(4)}) ${k} ${n}`);
else console.log('긴 작업', M.filter((e) => e[0] === '긴 작업').map((e) => `${(e[2] - t0).toFixed(0)}+${(e[3] - e[2]).toFixed(0)}`).join(' '));
console.log('프레임', g.slice(c, o + 1).map((f, k, a) => (k ? (f[0] - a[k - 1][0]).toFixed(0) : '')).filter((v) => Number(v) > 25).join(' '));
await b.close();
