// 랜딩 사진 촬영: 차를 서킷의 정한 자리(s)에 놓고 잠깐 달리게 한 뒤 원하는 카메라로 찍는다. 개발 서버를 5188에 띄운 뒤(npx vite --port 5188 --strictPort, 워크트리에서는 --config vite.agent.config.ts도)
//   node docs/plans/2026-12-25-landing-photos/pose.mjs docs/plans/2026-12-25-landing-photos/shots.json <폴더> --big [--only a,b,앞글자*] [--width 3840] [--over] [--quality high|medium|low] [--sheet 이름 --cols n]
//   이미 있는 그림은 덮어쓰지 않는다(견줄 「전」을 잃지 않게) — 다시 찍을 때는 새 폴더에, 정말 덮어쓰려면 --over. --big은 2560 × 1440으로 줄여 담고, --width 3840이면 그린 크기 그대로다.
// 계획: { sets: [{ q: "car=…&tod=…", shots: [{ name, s, lat?, v?, n?, cam:{x,y,z,lx,ly,lz,fov,roll}|{pos,look,fov}, fx?, blur?, rivals?:[{i,ds,lat,v}], steer?, handbrake? }] }] }
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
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
const wide = +arg('width', big ? 2560 : 1280);
const VP = big ? [2560, 1440] : [1280, 720]; const DPR = big ? 1.5 : 1;
const wanted = (x) => !only.length || only.some((o) => (o.endsWith('*') ? x.name.startsWith(o.slice(0, -1)) : x.name === o));
const there = argv.includes('--over') ? [] : plan.sets.flatMap((s) => s.shots.filter(wanted)).filter((x) => existsSync(join(out, `${x.name}.jpg`)));
if (there.length) { console.error(`이미 있는 그림 ${there.length}장(${there.slice(0, 3).map((x) => x.name).join(' · ')} …). 새 폴더에 찍거나 --over를 준다.`); process.exit(1); }
const tiles = []; const sheetDone = false;
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  for (const set of plan.sets) {
    const shots = set.shots.filter(wanted);
    if (!shots.length) continue;
    const ctx = await b.newContext({ viewport: { width: VP[0], height: VP[1] }, deviceScaleFactor: DPR });
    // 찍는 동안 코드를 고쳐도 페이지가 다시 열리지 않게 한다(개발 서버의 새로 고침 신호를 막는다).
    await ctx.routeWebSocket(/localhost:5188/, () => {});
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 300)));
    await pg.addInitScript(clockScript);
    let fl = 0, last = Date.now();
    pg.on('request', () => { fl++; last = Date.now(); });
    const st = () => { fl = Math.max(0, fl - 1); last = Date.now(); };
    pg.on('requestfinished', st); pg.on('requestfailed', st);
    await pg.goto(`http://localhost:5188/?quality=${arg('quality', 'high')}&drs=0&perfcheck=0&hud=0&cine=0&autopilot=1&seed=7&laps=10&${set.q}`);
    await pg.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 120000, polling: 200 });
    const t0 = Date.now();
    while (Date.now() - t0 < 90000) { await pg.waitForTimeout(400); if (fl === 0 && Date.now() - last > 3000) break; }
    await pg.waitForTimeout(1500);
    await pg.evaluate(() => {
      const g = window.__apexGame;
      const cap = (window.__cap = { cam: null, fx: 1 });
      const ac = g.applyCamera.bind(g);
      g.applyCamera = (t) => {
        ac(t);
        const c = cap.cam; if (!c) return;
        const r = g.carView.model.root, e = r.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1;
        const f = { x: e[8] / l, z: e[10] / l }, p = r.position;
        const L = (x, y, z) => ({ x: p.x + f.x * z - f.z * x, y: p.y + y, z: p.z + f.z * z + f.x * x });
        const pos = c.pos ? { x: c.pos[0], y: c.pos[1], z: c.pos[2] } : L(c.x ?? 0, c.y ?? 1, c.z ?? -6);
        const look = c.look ? { x: c.look[0], y: c.look[1], z: c.look[2] } : L(c.lx ?? 0, c.ly ?? 0.8, c.lz ?? 0);
        const cam = g.camera;
        if (c.aim) { // {yaw, pitch, D, fov, sx, sy}: 보는 방향(세계 각도)과 차가 설 화면 자리로 카메라 자리를 푼다
          const a = c.aim, R = Math.PI / 180, y = a.yaw * R, q = (a.pitch ?? 0) * R, t = Math.tan((a.fov * R) / 2), asp = 16 / 9;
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
    await pg.evaluate(() => { const cv = window.__apexGame.carView, up = cv.update.bind(cv); cv.update = (v, p, a) => { const k = window.__cap.roll ?? 1, r = v.bodyRoll; v.bodyRoll = r * k; up(v, p, a); v.bodyRoll = r; }; for (const rv of window.__apexGame.rivals.list) { const w = rv.view, u2 = w.update.bind(w); w.update = (v, p, a) => { const k = window.__cap.roll ?? 1, r = v.bodyRoll; v.bodyRoll = r * k; u2(v, p, a); v.bodyRoll = r; }; } });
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
        cap.cam = x.cam; cap.fx = x.fx ?? 0; cap.blur = x.blur ?? null; cap.in = x.in ?? null; cap.steerAdd = x.steerAdd ?? 0; cap.roll = x.roll ?? 1; { const F = g.pipeline.finish; F.vignette = x.vig ?? 0.35; F.exposure = g.pipeline.baseExposure * (x.exp ?? 1); }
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
      const buf = Buffer.from(u.split(',')[1], 'base64');
      const f = join(out, `${x.name}.jpg`);
      await sharp(buf).resize(wide, Math.round((wide * 9) / 16), { kernel: 'lanczos3' }).jpeg({ quality: big ? 92 : 88, mozjpeg: true }).toFile(f);
      console.log(x.name, info, x.rivals && !sheetDone ? await pg.evaluate(() => window.__apexGame.rivals.list.map((r, i) => `${i}:${r.spec.id}#${r.paint.toString(16)}`).join(" ")) : "");
      if (sheet) tiles.push([f, `${x.name} ${info}`]);
    }
    await ctx.close();
  }
} finally { await b.close(); }
if (sheet) {
  const W = 640, H = 360;
  const ts = await Promise.all(tiles.map(async ([f, t], i) => ({ left: (i % cols) * W, top: Math.floor(i / cols) * H, input: await sharp(f).resize(W, H).composite([{ input: Buffer.from(`<svg width="${W}" height="${H}"><rect width="${W}" height="22" fill="black" fill-opacity=".6"/><text x="6" y="16" font-size="14" font-family="Helvetica" fill="white">${t}</text></svg>`) }]).toBuffer() })));
  await sharp({ create: { width: W * cols, height: H * Math.ceil(ts.length / cols), channels: 3, background: '#000' } }).composite(ts).jpeg({ quality: 84 }).toFile(join(out, `${sheet}.jpg`));
}
