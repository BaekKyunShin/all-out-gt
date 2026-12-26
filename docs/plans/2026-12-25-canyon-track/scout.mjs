// 랜딩 띠 사진의 자리 찾기: 게임을 한 번 띄워 둔 채 카메라를 옮겨 가며 작게 찍고, 띠(3840 × 972 꼴)로 자른 그림을 한 장에 모은다. 한 장에 1~2초.
//   먼저 개발 서버: npx vite --config vite.agent.config.ts --port 5188 --strictPort
//   node docs/plans/2026-12-25-canyon-track/scout.mjs serve [--port 9334] [--big] [--tod day] [--weather clear] [--car <id>] [--paint <hex>] [--ai 0]   → 띄워 둔다(뒤에서 돌린다)
//   node docs/plans/2026-12-25-canyon-track/scout.mjs shot <폴더> <목록.json|-> [--port 9334] [--sheet 이름] [--cols 2] [--full] [--guide] [--only 이름,이름*] [--open --car … --paint … --tod …(그 차로 다시 띄우기)]
//     --full = 띠로 자르지 않고 16:9 그대로 모은다 · --guide = 1920 폭 창에서 잘리는 위아래 1할을 줄로 표시 · 크게 찍을 때는 serve를 --big으로 띄운다(2560 × 1440 창, 그린 크기 3840 × 2160 — pose.mjs와 같다)
// 목록의 값은 pose.mjs의 shots와 같다(name · s · lat · v · n · cam · fx · blur · roll · vig · exp · in · steerAdd). 더 있는 것:
//   cam.at / cam.to = [진행거리, 옆(왼쪽 +), 노면 위 높이] — 길을 기준으로 놓은 카메라 자리와 보는 곳(차를 따라 움직이지 않는다). cam.follow = 카메라는 at에 두고 차를 본다([앞, 높이] m)
//   shade = 'cam' · 'look' · [x, y, z] — 차에서 먼 곳을 찍을 때 그림자를 그 둘레에 맞춘다(출발 전 영상의 aerialShade와 같은 까닭) · half = 그림자를 그리는 폭의 절반(m, 기본 85)
//   band = 띠의 가운데가 놓일 세로 자리(0 위 ~ 1 아래, 기본 0.5) · tod · weather · car · paint(페이지를 다시 열지 않고 차를 바꾼다)
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { clockScript } from '../../../scripts/perf/frameClock.mjs';
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const port = +arg('port', 9334);
const BAND = 972 / 3840;
const URL_ = () => `http://localhost:5188/?quality=${arg('quality', 'high')}&drs=0&perfcheck=0&hud=0&cine=0&autopilot=1&seed=7&laps=10&track=canyon&ai=${arg('ai', 0)}&tod=${arg('tod', 'day')}&weather=${arg('weather', 'clear')}&car=${arg('car', 'ford-mustang-gt500')}${arg('paint') ? `&paint=${arg('paint')}` : ''}`;
/** 페이지 안에 카메라 · 효과 · 조작을 바꿔 끼울 손잡이(window.__cap)를 단다. 규칙은 pose.mjs와 같다. */
function hook() {
  const g = window.__apexGame, t = g.track;
  const cap = (window.__cap = { cam: null, fx: 0 });
  const road = ([s, lat, up]) => { const n = t.count, i = ((Math.round(s / t.spacing) % n) + n) % n; return { x: t.px[i] + t.lx[i] * lat, y: t.py[i] + up, z: t.pz[i] + t.lz[i] * lat }; };
  window.__road = road;
  const ac = g.applyCamera.bind(g);
  g.applyCamera = (target) => {
    ac(target);
    const c = cap.cam; if (!c) return;
    const r = g.carView.model.root, e = r.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1;
    const f = { x: e[8] / l, z: e[10] / l }, p = r.position;
    const L = (x, y, z) => ({ x: p.x + f.x * z - f.z * x, y: p.y + y, z: p.z + f.z * z + f.x * x });
    const V = (a) => ({ x: a[0], y: a[1], z: a[2] });
    const pos = c.at ? road(c.at) : c.pos ? V(c.pos) : L(c.x ?? 0, c.y ?? 1, c.z ?? -6);
    const look = c.follow ? L(0, c.follow[1], c.follow[0]) : c.to ? road(c.to) : c.look ? V(c.look) : L(c.lx ?? 0, c.ly ?? 0.8, c.lz ?? 0);
    const cam = g.camera;
    if (c.aim) { // {yaw, pitch, D, fov, sx, sy}: 보는 방향(세계 각도)과 차가 설 화면 자리로 카메라 자리를 푼다
      const a = c.aim, R = Math.PI / 180, y = a.yaw * R, q = (a.pitch ?? 0) * R, h = Math.tan((a.fov * R) / 2), asp = 16 / 9;
      const F = [Math.sin(y) * Math.cos(q), Math.sin(q), Math.cos(y) * Math.cos(q)], Rt = [-Math.cos(y), 0, Math.sin(y)], U = [-Math.sin(y) * Math.sin(q), Math.cos(q), -Math.cos(y) * Math.sin(q)];
      const nx = (2 * a.sx - 1) * h * asp, ny = (1 - 2 * a.sy) * h, P = [p.x, p.y + 0.6, p.z];
      const C = P.map((v, i) => v - a.D * (F[i] + Rt[i] * nx + U[i] * ny));
      pos.x = C[0]; pos.y = C[1]; pos.z = C[2]; look.x = C[0] + F[0]; look.y = C[1] + F[1]; look.z = C[2] + F[2]; c.fov = a.fov;
    }
    cam.position.set(pos.x, pos.y, pos.z); cam.lookAt(look.x, look.y, look.z);
    if (c.roll) cam.rotateZ((c.roll * Math.PI) / 180);
    cam.fov = c.fov ?? 40; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    cap.look = look;
  };
  const eu = g.env.update.bind(g.env);
  g.env.update = (dt, focus, camera) => {
    const s = cap.shade;
    if (s) { const p = s === 'cam' ? camera.position : s === 'look' ? cap.look : { x: s[0], y: s[1], z: s[2] }; focus = focus.clone().set(p.x, p.y, p.z); }
    eu(dt, focus, camera);
  };
  const fu = g.feel.update.bind(g.feel);
  g.feel.update = (dt, sp, n) => { const s = fu(dt, sp, n), k = cap.fx; return { ...s, radial: s.radial * k, aberration: s.aberration * k, lines: s.lines * k, vignette: s.vignette * k, desaturate: s.desaturate * k, air: s.air * k, motionBlur: s.motionBlur * (cap.blur ?? k) }; };
  const drive = () => {
    const d = g.autoDriver, du = d.update.bind(d);
    d.update = (dt, all, input) => { du(dt, all, input); if (cap.in) Object.assign(input, cap.in); if (cap.steerAdd) input.steer = Math.max(-1, Math.min(1, input.steer + cap.steerAdd)); };
  };
  drive();
  // 차 바꾸기: 새 차의 물리 · 실사 모델 · 자동 운전자를 끼운다(모델이 다 올 때까지는 부르는 쪽이 프레임을 돌리며 기다린다).
  cap.swap = async (id, paint) => {
    const { CARS } = await import('/src/data/cars.ts');
    const i = CARS.findIndex((c) => c.id === id);
    g.carIndex = i; g.paint = paint; g.spawnCar(CARS[i]);
    g.racePack.reset(g.vehicle, g.rivals.list.map((r) => r.vehicle));
    g.autoDriver = new g.autoDriver.constructor(g.track, g.line, g.vehicle, { pace: 0.97, seed: 99, gripScale: g.conditions.grip });
    drive();
  };
  const lean = (view) => { const up = view.update.bind(view); view.update = (v, p, a) => { const k = cap.roll ?? 1, r = v.bodyRoll; v.bodyRoll = r * k; up(v, p, a); v.bodyRoll = r; }; };
  lean(g.carView); for (const r of g.rivals.list) lean(r.view);
}
async function boot(pg, url) {
  let fl = 0, last = Date.now();
  const on = () => { fl++; last = Date.now(); }, off = () => { fl = Math.max(0, fl - 1); last = Date.now(); };
  pg.on('request', on); pg.on('requestfinished', off); pg.on('requestfailed', off);
  await pg.goto(url);
  await pg.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 120000, polling: 200 });
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) { await pg.waitForTimeout(300); if (fl === 0 && Date.now() - last > 1500) break; }
  pg.off('request', on); pg.off('requestfinished', off); pg.off('requestfailed', off);
  await pg.evaluate(hook);
  const frames = (n) => pg.evaluate((k) => window.__shots.run(k), n);
  await pg.evaluate(() => window.__shots.reseed(12345));
  let guard = 0;
  while ((await pg.evaluate(() => document.documentElement.dataset.phase)) !== 'race') { await frames(30); if (++guard > 400) throw new Error('출발 안 함'); }
}
if (argv[0] === 'serve') {
  const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', `--remote-debugging-port=${port}`] });
  const big = argv.includes('--big');
  const ctx = await b.newContext({ viewport: big ? { width: 2560, height: 1440 } : { width: 1920, height: 1080 }, deviceScaleFactor: big ? 1.5 : 1 });
  await ctx.routeWebSocket(/localhost:5188/, () => {});
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 400)));
  await pg.addInitScript(clockScript);
  await boot(pg, URL_());
  console.log('ready', port);
  await new Promise(() => {});
}
const out = argv[1]; mkdirSync(out, { recursive: true });
const only = arg('only', '').split(',').filter(Boolean);
const list = JSON.parse(argv[2] === '-' ? readFileSync(0, 'utf8') : readFileSync(argv[2], 'utf8')).filter((x) => !only.length || only.some((o) => (o.endsWith('*') ? x.name.startsWith(o.slice(0, -1)) : x.name === o)));
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const pg = b.contexts()[0].pages()[0];
const frames = (n) => pg.evaluate((k) => window.__shots.run(k), n);
if (argv.includes('--open')) await boot(pg, URL_());
const tiles = [];
for (const x of list) {
  const changed = await pg.evaluate(([tod, weather]) => { const g = window.__apexGame; if ((tod && tod !== g.time) || (weather && weather !== g.weather)) { g.setConditions(tod ?? g.time, weather ?? g.weather); return true; } return false; }, [x.tod, x.weather]);
  if (changed) for (let k = 0; k < 60; k++) { await frames(4); if (await pg.evaluate(() => window.__apexGame.env.skySettled && window.__apexGame.trackScene.loaded)) break; await pg.waitForTimeout(150); }
  if (x.car) {
    const key = `${x.car}:${x.paint}`;
    if ((await pg.evaluate(() => window.__cap.car)) !== key) {
      await pg.evaluate(async ([id, paint, key]) => { await window.__cap.swap(id, paint); window.__cap.car = key; }, [x.car, x.paint ? parseInt(x.paint, 16) : undefined, key]);
      for (let k = 0; k < 80; k++) { await frames(2); if (await pg.evaluate(() => !window.__apexGame.carSwap.busy)) break; await pg.waitForTimeout(100); }
      await frames(4);
    }
  }
  const n = x.n ?? 50, v = x.v ?? 40;
  await pg.evaluate(([x, n, v]) => {
    const g = window.__apexGame, cap = window.__cap, L = g.track.length, m = (s) => ((s % L) + L) % L;
    g.fx.pool?.life?.fill?.(0);
    g.env.setShadowExtent(x.half ?? 85);
    cap.cam = x.cam; cap.shade = x.shade ?? null; cap.fx = x.fx ?? 0; cap.blur = x.blur ?? null; cap.in = x.in ?? null; cap.steerAdd = x.steerAdd ?? 0; cap.roll = x.roll ?? 1;
    const F = g.pipeline.finish; F.vignette = x.vig ?? 0.12; F.exposure = g.pipeline.baseExposure * (x.exp ?? 1);
    const put = (car, s, lat, sp) => { car.placeAt(g.track, m(s), lat); if (sp > 0) car.setSpeed(sp); };
    put(g.vehicle, x.s - (v * n) / 60, x.lat ?? 0, v);
    g.rivals.list.forEach((r, i) => { const w = (x.rivals ?? []).find((q) => q.i === i); if (w) put(r.vehicle, x.s + w.ds - ((w.v ?? v) * n) / 60, w.lat ?? 0, w.v ?? v); else put(r.vehicle, x.s + L / 2 + i * 14, 0, 20); });
    g.savePrev(); g.rivals.savePrev();
  }, [x, n, v]);
  const u = await frames(n);
  const info = await pg.evaluate(() => { const v = window.__apexGame.vehicle, c = window.__apexGame.camera.position; return `s${v.q.s.toFixed(0)} lat${v.q.lateral.toFixed(1)} v${v.speed.toFixed(0)} (${v.x.toFixed(0)},${v.y.toFixed(0)},${v.z.toFixed(0)}) cam(${c.x.toFixed(0)},${c.y.toFixed(0)},${c.z.toFixed(0)})`; });
  const f = join(out, `${x.name}.jpg`);
  await sharp(Buffer.from(u.split(',')[1], 'base64')).jpeg({ quality: 92 }).toFile(f);
  console.log(x.name, info);
  tiles.push([f, `${x.name} ${info}`, x.band ?? 0.5]);
}
const sheet = arg('sheet');
if (sheet) {
  const cols = +arg('cols', 2), full = argv.includes('--full'), W = full ? 640 : 1000, H = Math.round(W * (full ? 9 / 16 : BAND));
  const guide = argv.includes('--guide') ? `<path d="M0 ${H * 0.1}H${W}M0 ${H * 0.9}H${W}" stroke="#0ff" stroke-width="1" stroke-dasharray="6 6"/>` : '';
  const label = (t) => ({ input: Buffer.from(`<svg width="${W}" height="${H}">${guide}<rect width="${Math.min(W, t.length * 6.6 + 10)}" height="18" fill="black" fill-opacity=".6"/><text x="5" y="13" font-size="12" font-family="Helvetica" fill="white">${t}</text></svg>`) });
  const ts = await Promise.all(tiles.map(async ([f, t, c], i) => {
    const { width: w, height: h } = await sharp(f).metadata(), bh = Math.round(w * BAND);
    const cut = full ? sharp(f) : sharp(f).extract({ left: 0, top: Math.round(Math.min(h - bh, Math.max(0, c * h - bh / 2))), width: w, height: bh });
    return { left: (i % cols) * (W + 6), top: Math.floor(i / cols) * (H + 6), input: await sharp(await cut.resize(W, H, { fit: 'fill' }).toBuffer()).composite([label(t)]).toBuffer() };
  }));
  await sharp({ create: { width: (W + 6) * cols - 6, height: (H + 6) * Math.ceil(ts.length / cols) - 6, channels: 3, background: '#fff' } }).composite(ts).jpeg({ quality: 86 }).toFile(join(out, `${sheet}.jpg`));
}
await b.close();
process.exit(0);
