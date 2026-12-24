// 계기판이 있는 실제 주행 화면(자동 주행 + 정한 때에 드리프트나 부스트). 개발 서버를 5188에 띄운 뒤: node docs/plans/2026-12-25-landing-photos/hud.mjs <폴더> <주소 값> <시작초> <끝초> <간격> [가로 세로] [시각,길이,방향;… — 방향이 9면 드리프트 대신 부스트]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { clockScript } from '../../../scripts/perf/frameClock.mjs';
const [out, q, a, z, e, W = 1280, H = 720, dr = ''] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: +W, height: +H }, deviceScaleFactor: 1 });
await p.addInitScript(clockScript);
let fl = 0, last = Date.now(); p.on('request', () => { fl++; last = Date.now(); }); const st = () => { fl--; last = Date.now(); }; p.on('requestfinished', st); p.on('requestfailed', st);
await p.goto(`http://localhost:5188/?quality=high&drs=0&perfcheck=0&cine=0&autopilot=1&seed=7&laps=3&ai=7&${q}`);
await p.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 90000, polling: 200 });
const t0 = Date.now(); while (Date.now() - t0 < 60000) { await p.waitForTimeout(400); if (fl <= 0 && Date.now() - last > 3000) break; }
await p.evaluate(() => { window.__shots.reseed(12345); const d = window.__apexGame.autoDriver, u = d.update.bind(d); d.update = (dt, all, i) => { u(dt, all, i); if (window.__in) Object.assign(i, window.__in); }; });
const run = (n) => p.evaluate((k) => window.__shots.run(k).then(() => 0), n);
while ((await p.evaluate(() => document.documentElement.dataset.phase)) !== 'race') await run(30);
const ev = dr.split(';').filter(Boolean).map((s) => s.split(',').map(Number)); let t = 0;
const go = async (to) => { while (t < to - 1e-6) { const n = ev.find(([s, d]) => t >= s - 1e-6 && t < s + d - 1e-6); await p.evaluate((n) => { window.__in = n ? (n[2] === 9 ? { nitro: true, throttle: 1, brake: 0 } : { handbrake: true, steer: n[2], throttle: 1, brake: 0 }) : null; }, n ?? null); await run(3); t += 0.05; } };
for (let s = +a; s <= +z; s += +e) { await go(s); await p.screenshot({ path: `${out}/t${s.toFixed(1).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 88 }); }
await b.close();
