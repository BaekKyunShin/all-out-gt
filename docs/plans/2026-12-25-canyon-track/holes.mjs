// 땅의 구멍 찾기: 하늘을 자홍으로 칠하고 코스를 따라 네 방향을 보며, 하늘과 이어지지 않은 자홍 덩어리(구멍)를 센다. 개발 서버를 5188에 띄운 뒤
//   node docs/plans/2026-12-25-canyon-track/holes.mjs <폴더> [--every 60] [--track canyon] [--part 0/2]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { clockScript } from '../../../scripts/perf/frameClock.mjs';
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const out = argv[0];
mkdirSync(out, { recursive: true });
const every = +arg('every', 60);
const [part, parts] = arg('part', '0/1').split('/').map(Number);
const [W, H] = [800, 450];
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const pg = await (await b.newContext({ viewport: { width: W, height: H } })).newPage();
  pg.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 300)));
  await pg.addInitScript(clockScript);
  await pg.goto(`http://localhost:5188/?quality=high&drs=0&perfcheck=0&hud=0&cine=0&autopilot=1&seed=7&laps=10&ai=0&tod=day&weather=clear&track=${arg('track', 'canyon')}`);
  await pg.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 120000, polling: 200 });
  await pg.waitForTimeout(4000);
  const count = await pg.evaluate(() => {
    const g = window.__apexGame;
    window.__cam = null;
    const was = g.applyCamera.bind(g);
    g.applyCamera = (t) => {
      was(t);
      const c = window.__cam;
      if (!c) return;
      g.camera.position.set(...c.pos);
      g.camera.lookAt(...c.look);
      g.camera.fov = 58;
      g.camera.updateProjectionMatrix();
      g.camera.updateMatrixWorld();
    };
    // 하늘 돔을 떼고 바탕을 자홍으로.
    g.env.sky.mesh.visible = false;
    g.renderer.setClearColor(0xff00ff, 1);
    g.scene.background = null;
    // 덤불 사이로 비치는 하늘은 구멍이 아니다.
    for (const n of ['brush', 'rocks', 'floodlights', 'floods']) { const o = g.scene.getObjectByName(n); if (o) o.visible = false; }
    const F = g.pipeline.finish;
    F.vignette = 0;
    return g.track.count;
  });
  const spacing = await pg.evaluate(() => window.__apexGame.track.spacing);
  let total = 0;
  const spots = Array.from({ length: Math.floor((count * spacing) / every) }, (_, k) => k * every).filter((_, k) => k % parts === part);
  for (const s of spots) for (let q = 0; q < 4; q++) {
    const url = await pg.evaluate(([at, turn]) => {
      const { track: t } = window.__apexGame;
      const i = Math.round(at / t.spacing) % t.count;
      const a = Math.atan2(t.tx[i], t.tz[i]) + (turn * Math.PI) / 2;
      const p = [t.px[i], t.py[i] + 1.9, t.pz[i]];
      window.__cam = { pos: p, look: [p[0] + Math.sin(a) * 10, p[1] + 0.25, p[2] + Math.cos(a) * 10] };
      window.__apexGame.carView.model.root.visible = false;
      return window.__shots.run(2);
    }, [s, q]);
    const buf = Buffer.from(url.split(',')[1], 'base64');
    const { data, info } = await sharp(buf).resize(W, H).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const pink = (k) => data[k] > 110 && data[k + 2] > 110 && data[k + 1] < Math.min(data[k], data[k + 2]) * 0.6;
    // 하늘과 이어지지 않은 자홍 덩어리만 센다(기둥이나 처마 아래의 하늘은 구멍이 아니다).
    const n = info.width * info.height;
    const seen = new Uint8Array(n);
    let holes = 0;
    for (let s0 = 0; s0 < n; s0++) {
      if (seen[s0] || !pink(s0 * 3)) continue;
      const stack = [s0];
      seen[s0] = 1;
      let [size, top] = [0, info.height];
      while (stack.length) {
        const k = stack.pop();
        size++;
        top = Math.min(top, Math.floor(k / info.width));
        const x = k % info.width;
        for (const o of [x > 0 ? k - 1 : -1, x < info.width - 1 ? k + 1 : -1, k - info.width, k + info.width]) if (o >= 0 && o < n && !seen[o] && pink(o * 3)) {
          seen[o] = 1;
          stack.push(o);
        }
      }
      if (top > 0) holes += size;
    }
    if (holes > 2) {
      total++;
      await sharp(buf).jpeg({ quality: 85 }).toFile(join(out, `s${s}_${q}.jpg`));
      console.log(`s=${s} 방향 ${q}: 구멍 ${holes}화소`);
    }
  }
  console.log(`${spots.length * 4}장 가운데 구멍이 보이는 것 ${total}장`);
} finally {
  await b.close();
}
