// 소개(랜딩) 사이트용 게임 화면: 개발 서버에서 실제 주행 장면을 고정 시간(1/60초씩)으로 돌리며 HUD 없이(hud=0) 원하는 카메라 자리에서 찍는다.
// 실행: 개발 서버를 띄운 뒤(npx vite --port 5188 --strictPort)
//   node scripts/docs/landing-shots.mjs <계획.json> [--url http://localhost:5188] [--out docs/screenshots/landing] [--only 이름,이름]
// 계획 파일: { "query": "track=city&tod=sunset&…", "shots": [{ "name", "at"(출발 뒤 초), "cam", "fx"(속도 효과 배수 0~1), "size"([w,h]), "crop"(선택: [x,y,w,h] 비율) }],
//            "explore": { "from", "to", "every", "cam" } }  — explore가 있으면 그 구간을 낮은 해상도로 훑어 접촉 인화(<이름>-sheet.jpg)를 만든다.
// cam: { "mode": "car"|"vel"|"world"|"abs", x(오른쪽)·y(위)·z(앞, 뒤는 음수), lx·ly·lz(볼 곳), fov, roll(도) } — car는 차에 붙은 카메라,
//      vel은 차 머리 대신 움직이는 방향 기준(드리프트 각이 보인다), world는 at 직전(lead초 전, 기본 1.5초) 차 기준 자리에 세워 두고
//      차를 따라 본다, abs는 pos·look 세계 좌표. 같은 계획을 다시 돌리면 같은 장면이 나온다(시드·고정 시간) — 시간대만 바꾸면 같은 자리의 낮·노을·밤.
// "drive": [{ at, dur, handbrake, brake, throttle, steer, steerAdd, nitro }] — 자동 운전 입력 위에 dur초 동안 덮는다(드리프트 장면).
// 카메라·속도 효과는 개발 서버에서만 보이는 window.__apexGame(Game)의 applyCamera·pipeline.render를 감싸서 바꾼다(게임 코드는 그대로).
// 시간은 scripts/perf/frameClock.mjs가 쥔다: 실제 속도와 무관하게 매 프레임 1/60초라 큰 화면(3840×2160)으로 그려도 모션 블러·물리가 같다.
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { clockScript } from '../perf/frameClock.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const planFile = argv[0];
if (!planFile || planFile.startsWith('--')) throw new Error('계획 파일(.json)이 필요하다');
const plan = JSON.parse(readFileSync(resolve(planFile), 'utf8'));
const url = arg('url', 'http://localhost:5188');
const OUT = resolve(arg('out', join(ROOT, 'docs/screenshots/landing')));
const only = arg('only', '').split(',').filter(Boolean);
mkdirSync(OUT, { recursive: true });

/** 훑어보기(낮은 해상도) 화면 크기 — 기기 배율 1.5라 1280×720으로 그린다. */
const SMALL = [854, 480];
/** 최종 화면 크기 — 기기 배율 1.5(높음 품질 상한)라 3840×2160으로 그려서 줄인다(초과 표본 = 매끈한 가장자리). */
const BIG = [2560, 1440];
const DPR = 1.5;

const gpuArgs = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
const browser = await chromium.launch({ args: gpuArgs });
const context = await browser.newContext({ viewport: { width: SMALL[0], height: SMALL[1] }, deviceScaleFactor: DPR });
const page = await context.newPage();
page.on('pageerror', (e) => console.warn('페이지 오류:', e.message));
await page.addInitScript(clockScript);
let inflight = 0;
let lastNet = Date.now();
page.on('request', () => {
  inflight++;
  lastNet = Date.now();
});
const settle = () => {
  inflight = Math.max(0, inflight - 1);
  lastNet = Date.now();
};
page.on('requestfinished', settle);
page.on('requestfailed', settle);

const BASE = 'quality=high&drs=0&perfcheck=0&hud=0&cine=0&autopilot=1';
await page.goto(`${url}/?${BASE}&${plan.query}`);
// 시계(frameClock)가 requestAnimationFrame을 붙잡아 두므로 시간으로 묻는다(기본값인 프레임마다 묻기는 영영 깨지 않는다)
await page.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 120_000, polling: 200 });
{
  const t0 = Date.now();
  while (Date.now() - t0 < 120_000) {
    await page.waitForTimeout(500);
    if (inflight === 0 && Date.now() - lastNet > 4000) break;
  }
}
await page.waitForTimeout(2000);

// ── 카메라·속도 효과 손잡이 ──
await page.evaluate(() => {
  const g = window.__apexGame;
  if (!g) throw new Error('window.__apexGame 없음 — 개발 서버에서 돌린다');
  const cap = (window.__cap = { cam: null, fx: 1, anchor: null });
  const fwd = () => {
    const root = g.carView.model.root;
    const e = root.matrixWorld.elements;
    const l = Math.hypot(e[8], e[10]) || 1;
    return { p: root.position, f: { x: e[8] / l, z: e[10] / l } };
  };
  /** 차 기준 (x 오른쪽, y 위, z 앞) → 세계 좌표. */
  const local = (p, f, x, y, z) => ({ x: p.x + f.x * z - f.z * x, y: p.y + y, z: p.z + f.z * z + f.x * x });
  cap.local = (x, y, z) => {
    const { p, f } = fwd();
    return local(p, f, x, y, z);
  };
  const applyCamera = g.applyCamera.bind(g);
  g.applyCamera = (target) => {
    applyCamera(target);
    const c = cap.cam;
    if (!c) return;
    const cam = g.camera;
    let { p, f } = fwd();
    // vel: 차 머리 대신 움직이는 방향을 앞으로 삼는다(드리프트 때 미끄러지는 각이 보이게, 1/4초쯤 부드럽게).
    if (c.mode === 'vel') {
      if (cap.prevP) {
        const dx = p.x - cap.prevP.x;
        const dz = p.z - cap.prevP.z;
        const l = Math.hypot(dx, dz);
        if (l > 1e-3) {
          const v = cap.vel ?? { x: dx / l, z: dz / l };
          v.x += (dx / l - v.x) * 0.12;
          v.z += (dz / l - v.z) * 0.12;
          const n = Math.hypot(v.x, v.z) || 1;
          cap.vel = { x: v.x / n, z: v.z / n };
        }
      }
      cap.prevP = { x: p.x, z: p.z };
      if (cap.vel) f = cap.vel;
    }
    let pos;
    let look;
    if (c.mode === 'abs') {
      pos = { x: c.pos[0], y: c.pos[1], z: c.pos[2] };
      look = { x: c.look[0], y: c.look[1], z: c.look[2] };
    } else if (c.mode === 'world') {
      cap.anchor ??= local(p, f, c.x ?? 0, c.y ?? 1, c.z ?? 0);
      pos = cap.anchor;
      look = local(p, f, c.lx ?? 0, c.ly ?? 0.8, c.lz ?? 0);
    } else {
      pos = local(p, f, c.x ?? 0, c.y ?? 1, c.z ?? -6);
      look = local(p, f, c.lx ?? 0, c.ly ?? 0.8, c.lz ?? 6);
    }
    cam.position.set(pos.x, pos.y, pos.z);
    cam.lookAt(look.x, look.y, look.z);
    if (c.roll) cam.rotateZ((c.roll * Math.PI) / 180);
    cam.fov = c.fov ?? 50;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  };
  // 속도 효과 세기: SpeedFeel이 돌려주는 상태의 사본을 줄여서 넘긴다(원본은 감쇠 계산에 다시 쓰이므로 건드리지 않는다).
  const feel = g.feel;
  const feelUpdate = feel.update.bind(feel);
  feel.update = (dt, speed, nitro) => {
    const st = feelUpdate(dt, speed, nitro);
    const k = cap.fx;
    if (k === 1 && cap.blur == null) return st;
    return {
      ...st,
      radial: st.radial * k,
      aberration: st.aberration * k,
      lines: st.lines * k,
      vignette: st.vignette * k,
      desaturate: st.desaturate * k,
      air: st.air * k,
      motionBlur: st.motionBlur * (cap.blur ?? k),
    };
  };
  // 조작 덧씌우기(드리프트 장면): 자동 운전이 만든 입력 위에 plan.drive 구간 동안 값을 덮는다.
  const driver = g.autoDriver;
  if (driver) {
    const driverUpdate = driver.update.bind(driver);
    driver.update = (dt, all, input) => {
      driverUpdate(dt, all, input);
      const d = cap.drive;
      if (!d || window.__shots.frames >= cap.driveUntil) return;
      for (const k of ['handbrake', 'brake', 'throttle', 'steer', 'nitro']) if (d[k] !== undefined) input[k] = d[k];
      if (d.steerAdd) input.steer = Math.max(-1, Math.min(1, input.steer + d.steerAdd));
    };
  }
});

const frames = async (n) => page.evaluate((k) => window.__shots.run(k), n);
const png = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64');
const phase = () => page.evaluate(() => document.documentElement.dataset.phase);

// 출발 신호까지(그리드·카운트다운) 돌린다.
await page.evaluate(() => window.__shots.reseed(12345));
{
  let guard = 0;
  while ((await phase()) !== 'race') {
    await frames(30);
    if (++guard > 400) throw new Error('출발하지 않았다');
  }
}
let t = 0; // 출발 뒤 초
const driveEvents = [...(plan.drive ?? [])].sort((a, b) => a.at - b.at);
const step = async (at) => {
  const n = Math.round((at - t) * 60);
  let last = null;
  if (n > 0) last = await frames(n);
  t = Math.max(t, at);
  return last;
};
/** at초까지 돌린다. 조작 덧씌우기(plan.drive: at·dur·handbrake·steer·steerAdd…)는 그 시각에서 끊어 dur초 동안 덮는다. */
const advanceTo = async (at) => {
  while (driveEvents.length && driveEvents[0].at <= at) {
    const e = driveEvents.shift();
    await step(e.at);
    await page.evaluate((ev) => {
      window.__cap.drive = ev;
      window.__cap.driveUntil = window.__shots.frames + Math.round(ev.dur * 60);
    }, e);
  }
  return step(at);
};
const setCam = (cam, fx, blur) =>
  page.evaluate(([c, k, b]) => {
    window.__cap.cam = c;
    window.__cap.anchor = null;
    window.__cap.fx = k;
    window.__cap.blur = b;
  }, [cam ?? null, fx ?? 1, blur ?? null]);

const label = (text, w, h) =>
  Buffer.from(`<svg width="${w}" height="${h}"><rect x="0" y="${h - 34}" width="${w}" height="34" fill="black" fill-opacity="0.6"/><text x="10" y="${h - 10}" font-size="24" font-family="Helvetica" fill="white">${text}</text></svg>`);

if (plan.explore && only.length === 0) {
  const ex = plan.explore;
  const tiles = [];
  const cams = ex.cams ?? [ex.cam];
  for (let at0 = ex.from; at0 <= ex.to; at0 += ex.every) {
    for (let j = 0; j < cams.length; j++) {
      const at = +(at0 + j * 0.6).toFixed(2);
      await advanceTo(at - 0.5);
      await setCam(cams[j], ex.fx ?? 1, ex.blur);
      const shot = await advanceTo(at);
      const pose = await page.evaluate(() => {
        const r = window.__apexGame.carView.model.root.position;
        return `${r.x.toFixed(0)},${r.z.toFixed(0)}`;
      });
      tiles.push(await sharp(png(shot)).resize(640, 360).composite([{ input: label(`${at}s c${j} ${pose}`, 640, 360), top: 0, left: 0 }]).toBuffer());
    }
  }
  const cols = ex.cols ?? 4;
  const rows = Math.ceil(tiles.length / cols);
  const sheet = sharp({ create: { width: 640 * cols, height: 360 * rows, channels: 3, background: '#000' } });
  const file = join(OUT, `${plan.name ?? 'explore'}-sheet.jpg`);
  await sheet
    .composite(tiles.map((input, i) => ({ input, left: (i % cols) * 640, top: Math.floor(i / cols) * 360 })))
    .jpeg({ quality: 80 })
    .toFile(file);
  console.log('훑음', file);
}

const shots = (plan.shots ?? []).filter((s) => only.length === 0 || only.includes(s.name)).sort((a, b) => a.at - b.at);
let big = false;
for (const s of shots) {
  if (s.at < t) {
    console.warn('건너뜀(이미 지난 시각):', s.name);
    continue;
  }
  const lead = s.lead ?? 1.5;
  // 사이 구간은 작은 화면으로 빨리 돌리고, 찍기 직전(lead+0.5초)만 큰 화면으로 그린다(크기 바꾼 뒤 노출·반사 버퍼가 자리 잡게).
  if (s.at - lead - 0.5 - t > 1 && big) {
    await page.setViewportSize({ width: SMALL[0], height: SMALL[1] });
    big = false;
  }
  await advanceTo(Math.max(t, s.at - lead - 0.5));
  if (!big) {
    await page.setViewportSize({ width: BIG[0], height: BIG[1] });
    big = true;
  }
  await advanceTo(Math.max(t, s.at - lead));
  await setCam(s.cam, s.fx ?? 1, s.blur);
  const shot = await advanceTo(s.at);
  const size = s.size ?? [2560, 1440];
  let img = sharp(png(shot));
  if (s.crop) {
    const meta = await sharp(png(shot)).metadata();
    const [cx, cy, cw, ch] = s.crop;
    img = sharp(
      await img
        .extract({ left: Math.round(cx * meta.width), top: Math.round(cy * meta.height), width: Math.round(cw * meta.width), height: Math.round(ch * meta.height) })
        .toBuffer(),
    );
  }
  const file = join(OUT, `${s.name}.jpg`);
  await img.resize(size[0], size[1], { kernel: 'lanczos3', fit: 'cover' }).jpeg({ quality: s.q ?? 90, mozjpeg: true }).toFile(file);
  console.log('찍음', file);
}

await browser.close();
