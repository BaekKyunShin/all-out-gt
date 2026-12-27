// 게임을 띄워 둔 채 조건 · 자리 · 값을 바꿔 가며 찍는 실험대. 한 번 띄우면(약 15초) 한 장에 1~2초다.
//   먼저 개발 서버: npx vite --config vite.agent.config.ts --port 5188 --strictPort
//   node docs/plans/2026-12-25-canyon-track/bench.mjs serve [--port 9333] [--track canyon] [--tod day --weather clear] [--quality high] [--ai 0] [--car <id>] [--dpr 1]   → 크로미움을 띄워 둔다(뒤에서 돌린다. 끄기: pkill -f "bench.mjs serve --port 9333")
//   node docs/plans/2026-12-25-canyon-track/bench.mjs shot <폴더> <목록.json|-> [--port 9333] [--reload] [--url --track alpine …] [--width 1600]
//     --reload = 코드를 고친 뒤 다시 읽기(저절로 새로 고치지 않는다) · --url = 이 명령의 --track · --quality 등으로 다시 띄우기
// 목록: [{ name, tod?, weather?, at?(아래 SPOTS) | s · v, n?(찍기 전 프레임 수, 기본 50), lat?, cam?('l' · 'r' · { x, y, z, lx, ly, lz, fov }), js?(찍기 전 페이지에서 돌릴 코드 — window.__apexGame으로 값을 바꿔 본다), crop?: [x, y, w, h], in?(조작) }]
// 큰 촬영(pose.mjs)이나 속도 재기 앞에서는 끈다 — 켜 두면 몇 배 느려진다.
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { clockScript } from '../../../scripts/perf/frameClock.mjs';
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const port = +arg('port', 9333);
const CAMS = { r: { x: 2.0, y: 1.7, z: -7.8, lx: -0.4, ly: 2.0, lz: 12, fov: 56 }, l: { x: -2.0, y: 1.7, z: -7.8, lx: 0.4, ly: 2.0, lz: 12, fov: 56 } };
const SPOTS = { start: [422, 45, 'r'], entry: [760, 28, 'l'], gorge: [960, 40, 'l'], lower: [1500, 36, 'r'], tower: [1780, 34, 'r'], hairpin: [2010, 24, 'l'], desert: [2560, 40, 'l'], east: [3060, 42, 'l'] };

const URL_ = () => `http://localhost:5188/?quality=${arg('quality', 'high')}&drs=0&perfcheck=0&hud=0&cine=0&autopilot=1&seed=7&laps=10&track=${arg('track', 'canyon')}&ai=${arg('ai', 0)}&tod=${arg('tod', 'day')}&weather=${arg('weather', 'clear')}&car=${arg('car', 'porsche-911-gt3-rs')}`;
/** 게임을 (다시) 띄우고 촬영 준비까지. 코드를 고친 뒤에는 --reload로 부른다(HMR은 막아 두었다). */
async function boot(pg, url) {
  let fl = 0, last = Date.now();
  const on = () => { fl++; last = Date.now(); }, off = () => { fl = Math.max(0, fl - 1); last = Date.now(); };
  pg.on('request', on); pg.on('requestfinished', off); pg.on('requestfailed', off);
  await pg.goto(url);
  await pg.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 120000, polling: 200 });
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) { await pg.waitForTimeout(300); if (fl === 0 && Date.now() - last > 1500) break; }
  pg.off('request', on); pg.off('requestfinished', off); pg.off('requestfailed', off);
  await pg.evaluate(() => {
    const g = window.__apexGame, cap = (window.__cap = { cam: null, fx: 1 }), ac = g.applyCamera.bind(g);
    g.applyCamera = (t) => {
      ac(t); const c = cap.cam; if (!c) return;
      const r = g.carView.model.root, e = r.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1, f = { x: e[8] / l, z: e[10] / l }, p = r.position;
      const L = (x, y, z) => ({ x: p.x + f.x * z - f.z * x, y: p.y + y, z: p.z + f.z * z + f.x * x });
      const pos = c.pos ? { x: c.pos[0], y: c.pos[1], z: c.pos[2] } : L(c.x ?? 0, c.y ?? 1, c.z ?? -6), look = c.look ? { x: c.look[0], y: c.look[1], z: c.look[2] } : L(c.lx ?? 0, c.ly ?? 0.8, c.lz ?? 0), cam = g.camera;
      cam.position.set(pos.x, pos.y, pos.z); cam.lookAt(look.x, look.y, look.z); cam.fov = c.fov ?? 40; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    };
    const fu = g.feel.update.bind(g.feel);
    g.feel.update = (dt, sp, n) => { const s = fu(dt, sp, n), k = cap.fx; return { ...s, radial: s.radial * k, aberration: s.aberration * k, lines: s.lines * k, vignette: s.vignette * k, desaturate: s.desaturate * k, air: s.air * k, motionBlur: s.motionBlur * k }; };
    const d = g.autoDriver, du = d.update.bind(d);
    d.update = (dt, all, input) => { du(dt, all, input); if (cap.in) Object.assign(input, cap.in); };
  });
  const frames = (n) => pg.evaluate((k) => window.__shots.run(k), n);
  await pg.evaluate(() => window.__shots.reseed(12345));
  let guard = 0;
  while ((await pg.evaluate(() => document.documentElement.dataset.phase)) !== 'race') { await frames(30); if (++guard > 400) throw new Error('출발 안 함'); }
}
if (argv[0] === 'serve') {
  const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', `--remote-debugging-port=${port}`] });
  const ctx = await b.newContext({ viewport: { width: 2560, height: 1440 }, deviceScaleFactor: +arg('dpr', 1) });
  await ctx.routeWebSocket(/localhost:5188/, () => {});
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 400)));
  pg.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 300)); });
  await pg.addInitScript(clockScript);
  await boot(pg, URL_());
  console.log('ready', port);
  await new Promise(() => {});
} else {
  const out = argv[1]; mkdirSync(out, { recursive: true });
  const list = JSON.parse(argv[2] === '-' ? readFileSync(0, 'utf8') : readFileSync(argv[2], 'utf8'));
  const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const pg = b.contexts()[0].pages()[0];
  const frames = (n) => pg.evaluate((k) => window.__shots.run(k), n);
  let t0 = Date.now();
  if (argv.includes('--reload') || !(await pg.evaluate(() => !!window.__cap))) { const u = argv.includes('--url') ? URL_() : pg.url(); await boot(pg, u); console.log(`다시 띄움 ${((Date.now() - t0) / 1000).toFixed(1)}초`); t0 = Date.now(); }
  const wide = +arg('width', 0);
  for (const x of list) {
    const spot = SPOTS[x.at] ?? [];
    const s = x.s ?? spot[0], v = x.v ?? spot[1] ?? 40, n = x.n ?? 50, cam = typeof x.cam === 'object' ? x.cam : CAMS[x.cam ?? spot[2] ?? 'l'];
    const changed = await pg.evaluate(async ([tod, weather]) => { const g = window.__apexGame; if ((tod && tod !== g.time) || (weather && weather !== g.weather)) { g.setConditions(tod ?? g.time, weather ?? g.weather); return true; } return false; }, [x.tod, x.weather]);
    if (changed) { for (let k = 0; k < 60; k++) { await frames(4); if (await pg.evaluate(() => window.__apexGame.env.skySettled && window.__apexGame.trackScene.loaded)) break; await pg.waitForTimeout(150); } }
    if (x.js) { const r = await pg.evaluate(x.js); if (r !== undefined) console.log(x.name, 'js:', typeof r === 'string' ? r : JSON.stringify(r)); }
    await pg.evaluate(([s, v, n, lat, cam, inp, fx]) => {
      const g = window.__apexGame, cap = window.__cap, L = g.track.length, m = (q) => ((q % L) + L) % L;
      g.fx.pool?.life?.fill?.(0); g.fx.snowSpray?.clear?.();
      cap.cam = cam; cap.fx = fx ?? 0; cap.in = inp ?? null; { const F = g.pipeline.finish; F.vignette = 0.35; F.exposure = g.pipeline.baseExposure; }
      g.vehicle.placeAt(g.track, m(s - (v * n) / 60), lat ?? 0); if (v > 0) g.vehicle.setSpeed(v);
      g.savePrev(); g.rivals.savePrev();
    }, [s, v, n, x.lat, cam, x.in, x.fx]);
    const u = await frames(n);
    let img = sharp(Buffer.from(u.split(',')[1], 'base64'));
    if (x.crop) img = img.extract({ left: x.crop[0], top: x.crop[1], width: x.crop[2], height: x.crop[3] });
    if (wide) img = img.resize(wide, null, { kernel: 'lanczos3' });
    await img.jpeg({ quality: 93 }).toFile(join(out, `${x.name}.jpg`));
    if (x.after) { const r = await pg.evaluate(x.after); if (r !== undefined) console.log(x.name, 'after:', typeof r === 'string' ? r : JSON.stringify(r)); }
  }
  console.log(`${list.length}장 ${((Date.now() - t0) / 1000).toFixed(1)}초`);
  await b.close();
}
