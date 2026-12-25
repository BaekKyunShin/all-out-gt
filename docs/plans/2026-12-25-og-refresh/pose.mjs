// 공유 이미지 촬영(landing-photos/pose.mjs에서 — 1200×630 비율 · 차만 오려 내는 마스크): 차를 서킷의 정한 자리(s)에 놓고 잠깐 달리게 한 뒤 원하는 카메라로 찍는다. 개발 서버를 5188에 띄운 뒤(npx vite --port 5188 --strictPort)
//   node docs/plans/2026-12-25-og-refresh/pose.mjs docs/plans/2026-12-25-og-refresh/shots.json <폴더> --big [--only a,b] [--sheet 이름 --cols n]
// 계획: { sets: [{ q: "car=…&tod=…", shots: [{ name, s, lat?, v?, n?, cam:{x,y,z,lx,ly,lz,fov,roll}|{pos,look,fov}, fx?, blur?, rivals?:[{i,ds,lat,v}], steer?, handbrake? }] }] }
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
const big = argv.includes('--big');
const sheet = arg('sheet'); const cols = +arg('cols', 4);
const VP = big ? [2400, 1260] : [1200, 630]; const DPR = big ? 1.5 : 1;
const tiles = []; const sheetDone = false;
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  for (const set of plan.sets) {
    const shots = set.shots.filter((x) => !only.length || only.includes(x.name));
    if (!shots.length) continue;
    const ctx = await b.newContext({ viewport: { width: VP[0], height: VP[1] }, deviceScaleFactor: DPR });
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 300)));
    await pg.addInitScript(clockScript);
    let fl = 0, last = Date.now();
    pg.on('request', () => { fl++; last = Date.now(); });
    const st = () => { fl = Math.max(0, fl - 1); last = Date.now(); };
    pg.on('requestfinished', st); pg.on('requestfailed', st);
    await pg.goto(`http://localhost:5188/?quality=high&drs=0&perfcheck=0&hud=0&cine=0&autopilot=1&seed=7&laps=10&${set.q}`);
    await pg.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 120000, polling: 200 });
    const t0 = Date.now();
    while (Date.now() - t0 < 90000) { await pg.waitForTimeout(400); if (fl === 0 && Date.now() - last > 3000) break; }
    await pg.waitForTimeout(1500);
    if (set.grid) { // 상대 차를 정한 차종·색으로 다시 세운다: [[차 id, 색], …]
      await pg.evaluate(async (grid) => {
        const { CARS } = await import('/src/data/cars.ts'), g = window.__apexGame, o = g.rivals.list[0];
        g.rivals.spawn(grid.map(([id, c]) => ({ spec: CARS.find((k) => k.id === id), driver: o.driver, team: o.team, paint: parseInt(c, 16), color: `#${c}` })), grid.map((_, i) => ({ s: 900 + i * 14, lateral: 0 })), 7, 1);
      }, set.grid);
      const t1 = Date.now(); last = Date.now();
      while (Date.now() - t1 < 60000) { await pg.evaluate(() => window.__shots.run(4).then(() => 0)); await pg.waitForTimeout(200); if (fl === 0 && Date.now() - last > 2500 && !(await pg.evaluate(() => window.__apexGame.rivals.loadingTemplates))) break; }
    }
    await pg.evaluate(() => {
      const g = window.__apexGame;
      const cap = (window.__cap = { cam: null, fx: 1 });
      const ac = g.applyCamera.bind(g);
      g.applyCamera = (t) => {
        ac(t);
        if (cap.gantry != null) g.gantryLights?.set(cap.gantry);
        const c = cap.cam; if (!c) return;
        const r = g.carView.model.root, e = r.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1;
        const f = { x: e[8] / l, z: e[10] / l }, p = r.position;
        const L = (x, y, z) => ({ x: p.x + f.x * z - f.z * x, y: p.y + y, z: p.z + f.z * z + f.x * x });
        const pos = c.pos ? { x: c.pos[0], y: c.pos[1], z: c.pos[2] } : L(c.x ?? 0, c.y ?? 1, c.z ?? -6);
        const look = c.look ? { x: c.look[0], y: c.look[1], z: c.look[2] } : L(c.lx ?? 0, c.ly ?? 0.8, c.lz ?? 0);
        const cam = g.camera;
        if (c.aim) { // {yaw 또는 rel(차 머리 기준 각도), pitch, D, fov, sx, sy}: 보는 방향(세계 각도)과 차가 설 화면 자리로 카메라 자리를 푼다
          const a = c.aim, R = Math.PI / 180, y = a.rel != null ? Math.atan2(f.x, f.z) + a.rel * R : a.yaw * R, q = (a.pitch ?? 0) * R, t = Math.tan((a.fov * R) / 2), asp = 1200 / 630;
          const F = [Math.sin(y) * Math.cos(q), Math.sin(q), Math.cos(y) * Math.cos(q)], Rt = [-Math.cos(y), 0, Math.sin(y)], U = [-Math.sin(y) * Math.sin(q), Math.cos(q), -Math.cos(y) * Math.sin(q)];
          const nx = (2 * a.sx - 1) * t * asp, ny = (1 - 2 * a.sy) * t, P = [p.x, p.y + 0.6, p.z];
          const C = P.map((v, i) => v - a.D * (F[i] + Rt[i] * nx + U[i] * ny));
          pos.x = C[0]; pos.y = C[1]; pos.z = C[2]; look.x = C[0] + F[0]; look.y = C[1] + F[1]; look.z = C[2] + F[2]; c.fov = a.fov;
        }
        cam.position.set(pos.x, pos.y, pos.z); cam.lookAt(look.x, look.y, look.z);
        if (c.roll) cam.rotateZ((c.roll * Math.PI) / 180);
        cam.fov = c.fov ?? 40; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      };
      const fu = g.feel.update.bind(g.feel);
      g.feel.update = (dt, sp, n) => { const s = fu(dt, sp, n), k = cap.fx; return { ...s, radial: s.radial * k, aberration: s.aberration * k, lines: s.lines * k, vignette: s.vignette * k, desaturate: s.desaturate * k, air: s.air * k, motionBlur: s.motionBlur * (cap.blur ?? k) }; };
      const d = g.autoDriver, du = d.update.bind(d);
      d.update = (dt, all, input) => { du(dt, all, input); if (cap.in) Object.assign(input, cap.in); if (cap.steerAdd) input.steer = Math.max(-1, Math.min(1, input.steer + cap.steerAdd)); };
    });
    await pg.evaluate(() => { const cv = window.__apexGame.carView, up = cv.update.bind(cv); cv.update = (v, p, a) => { const c = window.__cap, k = c.roll ?? 1, r = v.bodyRoll, br = v.brake; if (c.brake) v.brake = 1; v.bodyRoll = r * k; up(v, p, a); v.bodyRoll = r; v.brake = br; }; { const pl = window.__apexGame.pipeline, rn = pl.render.bind(pl); pl.render = (...a) => { const h = window.__cap.hl ?? 1; if (h !== 1) for (const l of window.__apexGame.headLights) l.intensity *= h; return rn(...a); }; } for (const rv of window.__apexGame.rivals.list) { const w = rv.view, u2 = w.update.bind(w); w.update = (v, p, a) => { const c = window.__cap, k = c.roll ?? 1, r = v.bodyRoll, br = v.brake; if (c.brake) v.brake = 1; v.bodyRoll = r * k; u2(v, p, a); v.bodyRoll = r; v.brake = br; }; } });
    const frames = (n) => pg.evaluate((k) => window.__shots.run(k), n);
    await pg.evaluate(() => window.__shots.reseed(12345));
    let guard = 0;
    while ((await pg.evaluate(() => document.documentElement.dataset.phase)) !== 'race') { await frames(30); if (++guard > 400) throw new Error('출발 안 함'); }
    for (const x of shots) {
      const n = x.n ?? 50, v = x.v ?? 40;
      if (x !== shots[0]) { // 앞 장면의 연기가 사라지도록 멀리서 잠깐 달린다
        await pg.evaluate(() => { const g = window.__apexGame, L = g.track.length; window.__cap.in = null; g.vehicle.placeAt(g.track, 300, 0); g.rivals.list.forEach((r, i) => r.vehicle.placeAt(g.track, (L / 2 + i * 14) % L, 0)); g.savePrev(); g.rivals.savePrev(); });
        await frames(170);
      }
      await pg.evaluate(([x, n, v]) => {
        const g = window.__apexGame, cap = window.__cap, L = g.track.length, m = (s) => ((s % L) + L) % L;
        cap.cam = x.cam; cap.fx = x.fx ?? 0; cap.blur = x.blur ?? null; cap.in = x.in ?? null; cap.steerAdd = x.steerAdd ?? 0; cap.hl = x.hl ?? 1; cap.gantry = x.gantry ?? null; cap.brake = x.rbrake ?? 0; cap.roll = x.roll ?? 1; { const F = g.pipeline.finish; F.vignette = x.vig ?? 0.35; F.exposure = g.pipeline.baseExposure * (x.exp ?? 1); }
        const put = (car, s, lat, sp) => { car.placeAt(g.track, m(s), lat); if (sp > 0) car.setSpeed(sp); };
        put(g.vehicle, x.s - (v * n) / 60, x.lat ?? 0, v);
        const rs = g.rivals.list;
        rs.forEach((r, i) => { const w = (x.rivals ?? []).find((q) => q.i === i); if (w) put(r.vehicle, x.s + w.ds - ((w.v ?? v) * n) / 60, w.lat ?? 0, w.v ?? v); else put(r.vehicle, x.s + L / 2 + i * 14, 0, 20); });
        g.savePrev(); g.rivals.savePrev();
      }, [x, n, v]);
      const u = await frames(n);
      const info = await pg.evaluate(() => { const g = window.__apexGame, v = g.vehicle; const root = g.carView.model.root; root.updateMatrixWorld(true); const e = root.matrixWorld.elements; const q = { ...v.q };
        const gap = [[0.8, 1.3], [-0.8, 1.3], [0.8, -1.3], [-0.8, -1.3]].map(([a, b]) => { const X = e[0] * a + e[8] * b + e[12], Y = e[1] * a + e[9] * b + e[13], Z = e[2] * a + e[10] * b + e[14]; const o = { index: -1 }; Object.assign(o, q, { index: v.q.index }); g.track.query(X, Y, Z, o); return ((Y - o.height) * 100).toFixed(0); }).join('/');
        return `gap ${gap}cm roll${((v.bodyRoll * 180) / Math.PI).toFixed(1)} pitch${((v.bodyPitch * 180) / Math.PI).toFixed(1)} air${v.airborne ? 1 : 0} s${v.q.s.toFixed(0)} lat${v.q.lateral.toFixed(1)} v${v.speed.toFixed(0)} (${v.x.toFixed(0)},${v.y.toFixed(0)},${v.z.toFixed(0)}) yaw${((v.yaw * 180) / Math.PI).toFixed(0)}`; });
      if (x.mask) { // 차만 흰색으로 다시 그려 오려 내기 마스크를 만든다(rivals면 상대 차까지)
        const m = await pg.evaluate(async (who) => {
          const url = performance.getEntriesByType('resource').map((r) => r.name).find((n) => /deps\/three\.js/.test(n)) ?? '/.vite-agent-cache/deps/three.js';
          const T = await import(url), g = window.__apexGame, s = g.scene, r = g.pipeline.renderer;
          const keep = new Set([g.carView.model.root, ...(who === 'all' ? g.rivals.list.map((v) => v.view.model.root) : [])]);
          const off = who === 'land' ? s.children.filter((c) => c.visible && (c === g.env.sky.mesh || c.isPoints || c.material?.transparent)) : s.children.filter((c) => !keep.has(c) && c.visible); off.forEach((c) => (c.visible = false));
          const flat = []; for (const k of keep) k.traverse((o) => { if (!o.isMesh || !o.geometry) return; if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); const z = o.geometry.boundingBox.getSize(new T.Vector3()).toArray().sort((a, b) => a - b); if (z[0] < 0.01 && z[1] > 1) { if (o.visible) { o.visible = false; flat.push(o); } } });
          const bg = s.background, fog = s.fog; s.background = null; s.fog = null; s.overrideMaterial = new T.MeshBasicMaterial({ color: 0xffffff, side: T.DoubleSide, toneMapped: false });
          const col = new T.Color(); r.getClearColor(col); const al = r.getClearAlpha(); const auto = r.autoClear; r.autoClear = true;
          r.setRenderTarget(null); r.setClearColor(0, 1); r.setViewport(0, 0, r.domElement.clientWidth || innerWidth, r.domElement.clientHeight || innerHeight); r.clear(); r.render(s, g.camera);
          const d = r.domElement.toDataURL('image/png');
          s.overrideMaterial = null; s.background = bg; s.fog = fog; r.setClearColor(col, al); r.autoClear = auto; off.forEach((c) => (c.visible = true)); flat.forEach((o) => (o.visible = true));
          return d;
        }, x.mask);
        await sharp(Buffer.from(m.split(',')[1], 'base64')).resize(big ? 2400 : 1200, big ? 1260 : 630).greyscale().png().toFile(join(out, `${x.name}.mask.png`));
      }
      const buf = Buffer.from(u.split(',')[1], 'base64');
      const f = join(out, `${x.name}.jpg`);
      await sharp(buf).resize(big ? 2400 : 1200, big ? 1260 : 630, { kernel: 'lanczos3' }).jpeg({ quality: big ? 92 : 88, mozjpeg: true }).toFile(f);
      console.log(x.name, info, x.rivals && !sheetDone ? await pg.evaluate(() => window.__apexGame.rivals.list.map((r, i) => `${i}:${r.spec.id}#${r.paint.toString(16)}`).join(" ")) : "");
      if (sheet) tiles.push([f, `${x.name} ${info}`]);
    }
    await ctx.close();
  }
} finally { await b.close(); }
if (sheet) {
  const W = 800, H = 420;
  const ts = await Promise.all(tiles.map(async ([f, t], i) => ({ left: (i % cols) * W, top: Math.floor(i / cols) * H, input: await sharp(f).resize(W, H).composite([{ input: Buffer.from(`<svg width="${W}" height="${H}"><rect width="${W}" height="22" fill="black" fill-opacity=".6"/><text x="6" y="16" font-size="14" font-family="Helvetica" fill="white">${t}</text></svg>`) }]).toBuffer() })));
  await sharp({ create: { width: W * cols, height: H * Math.ceil(ts.length / cols), channels: 3, background: '#000' } }).composite(ts).jpeg({ quality: 84 }).toFile(join(out, `${sheet}.jpg`));
}
