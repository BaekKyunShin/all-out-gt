// 조작법 사진 촬영: 실제로 레이스를 달리다가(자동 주행) 정한 자리에서 드리프트·부스트를 걸고 원하는 카메라로 찍는다. 계기판이 있는 화면과 없는 화면을 같은 순간에 남긴다.
// 개발 서버를 띄운 뒤(npx vite --port 5193 --strictPort):
//   node docs/plans/2026-12-26-guide-photo/shoot.mjs docs/plans/2026-12-26-guide-photo/shots.json <폴더> [--big] [--only a,b] [--sheet 이름 --cols n] [--port 5193] [--dpr 2(고른 사진을 마지막으로 찍을 때)]
// shots.json은 지금 쓰는 사진, candidates.json은 고르지 않은 시안(처음 11장 · 1위 장면을 차와 동작만 바꾼 8장).
// 계획: { sets: [{ q, grid?: [[차 id, 색], …], jump?: true(달려가지 않고 바로 놓는다 — 자리 훑기용), shots: [{ name, s, n(찍기 전 프레임), v?, lat?, in?(누르는 키 — 마지막 inN 프레임 동안), inN?,
//         in.drift: 도는 쪽으로 그만큼 꺾으며 Space,  rivals?: [{i, ds, lat, v?}], cam | cams: [{ rel | yaw, pitch, D, fov, sx, sy, roll?, base?: 'vel'|'car' }], blur?, fx?, roll?, vig?, exp?, hl?, brake? }] }] }
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { clockScript } from '../../../scripts/perf/frameClock.mjs';
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const plan = JSON.parse(readFileSync(argv[0], 'utf8'));
const out = argv[1]; mkdirSync(out, { recursive: true });
const only = arg('only', '').split(',').filter(Boolean);
const big = argv.includes('--big'), port = arg('port', '5193');
const sheet = arg('sheet'), cols = +arg('cols', 4);
const VP = big ? { width: 1920, height: 1080 } : { width: 1280, height: 720 }, DPR = big ? +arg('dpr', 4 / 3) : 1, W = big ? 2560 : 1280, H = big ? 1440 : 720;
const tiles = [];
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  for (const set of plan.sets) {
    const shots = set.shots.filter((x) => !only.length || only.includes(x.name));
    if (!shots.length) continue;
    // 달려서 찍는 장면은 한 장마다 새 판(순위·시간이 진짜로 이어지게), 훑기는 한 판에서 모두.
    for (const group of set.jump ? [shots] : shots.map((x) => [x])) {
      const pg = await b.newPage({ viewport: VP, deviceScaleFactor: DPR });
      pg.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 300)));
      await pg.addInitScript(clockScript);
      let fl = 0, last = Date.now();
      pg.on('request', () => { fl++; last = Date.now(); });
      const st = () => { fl = Math.max(0, fl - 1); last = Date.now(); };
      pg.on('requestfinished', st); pg.on('requestfailed', st);
      await pg.goto(`http://localhost:${port}/?quality=high&drs=0&perfcheck=0&cine=0&autopilot=1&seed=7&laps=3&timescale=8&${set.q}`);
      await pg.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 120000, polling: 200 });
      const t0 = Date.now();
      while (Date.now() - t0 < 90000) { await pg.waitForTimeout(300); if (fl === 0 && Date.now() - last > 2500) break; }
      const run = (n) => pg.evaluate((k) => window.__shots.run(k).then(() => 0), n);
      await pg.evaluate(() => window.__shots.reseed(12345));
      if (set.grid) { // 상대 차의 차종·색을 정한다(이름·팀은 그대로)
        await pg.evaluate(async (grid) => {
          const { CARS } = await import('/src/data/cars.ts'), g = window.__apexGame, old = g.rivals.list;
          const slots = old.map((r) => ({ s: r.vehicle.q.s, lateral: r.vehicle.q.lateral }));
          g.rivals.spawn(old.map((r, i) => { const [id, c] = grid[i % grid.length]; return { spec: CARS.find((k) => k.id === id), driver: r.driver, team: r.team, paint: parseInt(c, 16), color: `#${c}` }; }), slots, 7, 1);
          for (const e of g.session.entrants) { const r = g.rivals.list.find((q) => q.id === e.id); if (r) e.s = () => r.vehicle.q.s; } // 순위표가 새 차를 따라가게
        }, set.grid);
        const t1 = Date.now(); last = Date.now();
        while (Date.now() - t1 < 60000) { await run(4); await pg.waitForTimeout(200); if (fl === 0 && Date.now() - last > 2000 && !(await pg.evaluate(() => window.__apexGame.rivals.loadingTemplates))) break; }
      }
      await pg.evaluate(() => {
        const g = window.__apexGame, cap = (window.__cap = { cam: null, fx: 1 });
        const ac = g.applyCamera.bind(g), R = Math.PI / 180;
        g.applyCamera = (t) => {
          ac(t);
          const a = cap.cam; if (!a) return;
          const r = g.carView.model.root, e = r.matrixWorld.elements, p = r.position, v = g.vehicle, cam = g.camera;
          const head = a.base === 'vel' ? Math.atan2(v.vx, v.vz) : Math.atan2(e[8], e[10]);
          const y = a.yaw != null ? a.yaw * R : head + (a.rel ?? 0) * R, q = (a.pitch ?? 0) * R, tn = Math.tan((a.fov * R) / 2), asp = 16 / 9;
          const F = [Math.sin(y) * Math.cos(q), Math.sin(q), Math.cos(y) * Math.cos(q)], Rt = [-Math.cos(y), 0, Math.sin(y)], U = [-Math.sin(y) * Math.sin(q), Math.cos(q), -Math.cos(y) * Math.sin(q)];
          const nx = (2 * a.sx - 1) * tn * asp, ny = (1 - 2 * a.sy) * tn, C = [p.x, p.y + 0.6, p.z].map((w, i) => w - a.D * (F[i] + Rt[i] * nx + U[i] * ny));
          cam.position.set(C[0], C[1], C[2]); cam.lookAt(C[0] + F[0], C[1] + F[1], C[2] + F[2]);
          if (a.roll) cam.rotateZ(a.roll * R);
          cam.fov = a.fov; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
        };
        const fu = g.feel.update.bind(g.feel);
        g.feel.update = (dt, sp, n) => { const s = fu(dt, sp, n), k = cap.fx; return { ...s, radial: s.radial * k, aberration: s.aberration * k, lines: s.lines * k, vignette: s.vignette * k, desaturate: s.desaturate * k, air: s.air * k, motionBlur: s.motionBlur * (cap.blur ?? k) }; };
        const d = g.autoDriver, du = d.update.bind(d);
        d.update = (dt, all, input) => { du(dt, all, input); const k = cap.in; if (!k) return; if (k.drift) { cap.side ??= k.side ?? (Math.sign(input.steer) || 1); Object.assign(input, { handbrake: true, steer: cap.side * k.drift, throttle: 1, brake: 0, nitro: false }); } else Object.assign(input, k); };
        const wrap = (view) => { const up = view.update.bind(view); view.update = (v, p, a) => { const k = cap.roll ?? 1, r = v.bodyRoll, br = v.brake; if (cap.brake) v.brake = 1; v.bodyRoll = r * k; up(v, p, a); v.bodyRoll = r; v.brake = br; }; };
        wrap(g.carView); for (const r of g.rivals.list) wrap(r.view);
        const pl = g.pipeline, rn = pl.render.bind(pl);
        pl.render = (...a) => { if (cap.skip) return; const h = cap.hl ?? 1; if (h !== 1) for (const l of g.headLights) l.intensity *= h; return rn(...a); };
      });
      let guard = 0;
      while ((await pg.evaluate(() => document.documentElement.dataset.phase)) !== 'race') { await run(10); if (++guard > 400) throw new Error('출발 안 함'); }
      if (set.jump) await pg.evaluate(() => { window.__apexGame.timeScale = 1; });
      for (const x of group) {
        const n = x.n ?? 45, v = x.v ?? 40, cams = x.cams ?? [x.cam];
        if (!set.jump) { // 정한 자리 앞까지 8배속으로(그리지 않고) 달려간 뒤 제 속도로
          await pg.evaluate(() => { window.__cap.skip = true; });
          for (let k = 0; ; k++) {
            const left = await pg.evaluate((s) => { const g = window.__apexGame, L = g.track.length, st = g.track.startS ?? 0; const d = (((s - g.vehicle.q.s) % L) + L) % L; return d; }, x.s - (v * n) / 60);
            if (left < 60 || k > 900) break;
            await run(left > 400 ? 8 : 2);
          }
          await pg.evaluate(() => { window.__apexGame.timeScale = 1; window.__cap.skip = false; });
          await run(50);
        }
        await pg.evaluate(([x, n, v, jump]) => {
          const g = window.__apexGame, cap = window.__cap, L = g.track.length, m = (s) => ((s % L) + L) % L;
          cap.fx = x.fx ?? 0; cap.blur = x.blur ?? 1; cap.side = null; cap.in = x.inN ? { nitro: false } : (x.in ?? { nitro: false }); cap.hl = x.hl ?? 1; cap.brake = x.brake ?? 0; cap.roll = x.roll ?? 0.4;
          const F = g.pipeline.finish; F.vignette = x.vig ?? 0.18; F.exposure = g.pipeline.baseExposure * (x.exp ?? 1);
          const put = (car, s, lat, sp) => { car.placeAt(g.track, m(s), lat); if (sp > 0) car.setSpeed(sp); };
          const keep = g.vehicle.nitro; put(g.vehicle, x.s - (v * n) / 60, x.lat ?? 0, v); g.vehicle.nitro = x.nitro ?? keep;
          g.rivals.list.forEach((r, i) => { const w = (x.rivals ?? []).find((q) => q.i === i); if (w) put(r.vehicle, x.s + w.ds - ((w.v ?? v) * n) / 60, w.lat ?? 0, w.v ?? v); else if (jump) put(r.vehicle, x.s + L / 2 + i * 14, 0, 20); else put(r.vehicle, x.s + (i % 2 ? -1 : 1) * (160 + i * 25), 0, v); });
          g.session.gapToLeaderMs = (id) => { const o = g.session.standings(), d = (k) => g.session.entrants.find((e) => e.id === k).progress.distance; return ((d(o[0].id) - d(id)) / v) * 1000; }; // 옮겨 놓은 차의 간격은 지난 시각이 아니라 거리에서
          g.savePrev(); g.rivals.savePrev();
          cap.cam = (x.cams ?? [x.cam])[0];
        }, [x, n, v, !!set.jump]);
        const inN = x.inN ? Math.min(x.inN, n) : 0;
        await run(n - inN || 1);
        if (inN) { await pg.evaluate((i) => { window.__cap.in = i; }, x.in); await run(inN); }
        for (let ci = 0; ci < cams.length; ci++) {
          await pg.evaluate((c) => { window.__cap.cam = c; }, cams[ci]);
          const u = await pg.evaluate((k) => window.__shots.run(k), ci ? 4 : 2);
          const name = cams.length > 1 ? `${x.name}-${'abcdefgh'[ci]}` : x.name;
          const f = join(out, `${name}.jpg`);
          await sharp(Buffer.from(u.split(',')[1], 'base64')).resize(W, H, { kernel: 'lanczos3' }).jpeg({ quality: big ? 93 : 86, mozjpeg: true }).toFile(f);
          if (!set.jump) await sharp(await pg.screenshot({ type: 'png' })).resize(W, H, { kernel: 'lanczos3' }).jpeg({ quality: big ? 93 : 86, mozjpeg: true }).toFile(join(out, `${name}.hud.jpg`));
          const info = await pg.evaluate(() => { const v = window.__apexGame.vehicle; return `s${v.q.s.toFixed(0)} lat${v.q.lateral.toFixed(1)} v${v.speed.toFixed(0)} slip${(v.bodySlipAngle * 57.3).toFixed(0)} yaw${((v.yaw * 57.3) % 360).toFixed(0)}`; });
          console.log(name, info);
          tiles.push([f, `${name} ${info}`]);
          if (!set.jump) tiles.push([join(out, `${name}.hud.jpg`), `${name} HUD`]);
        }
      }
      await pg.close();
    }
  }
} finally { await b.close(); }
if (sheet) {
  const w = 640, h = 360;
  const ts = await Promise.all(tiles.map(async ([f, t], i) => ({ left: (i % cols) * w, top: Math.floor(i / cols) * h, input: await sharp(f).resize(w, h).composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="22" fill="black" fill-opacity=".6"/><text x="6" y="16" font-size="14" font-family="Helvetica" fill="white">${t}</text></svg>`) }]).toBuffer() })));
  await sharp({ create: { width: w * cols, height: h * Math.ceil(ts.length / cols), channels: 3, background: '#000' } }).composite(ts).jpeg({ quality: 82 }).toFile(join(out, `${sheet}.jpg`));
}
