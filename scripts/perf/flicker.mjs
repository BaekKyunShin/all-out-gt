// 장면이 두 번에 걸쳐 바뀌거나 깜빡이는 곳을 찾는다: 메뉴를 실제 키와 클릭으로 돌며 프레임마다 게임 화면을 작게 읽어, 한 프레임에 확 바뀐 순간(뜀)을 단계마다 센다.
// 시간대나 날씨를 한 번 바꾸면 뜀은 한 번이어야 한다. 가림막(.curtain · .scene-veil)이 다 덮은 동안은 세지 않는다.
// 가림막이 걷히는 동안 뒤에서 바뀌는 것도 센다(첫 화면은 --open).
// 실행: 배포 빌드를 띄운 뒤(npx vite build && npx vite preview --port 4175 --strictPort)
//   node scripts/perf/flicker.mjs --url http://localhost:4175 [--track alpine] [--steps snow,clear,sunset,rain,day,clear,night] [--net 20 [--latency 40]] [--wait 6000] [--first 9000] [--jump 1.5] [--spot 14] [--shots <폴더>]
//   --steps: 시간대(day·sunset·night)·날씨(clear·rain·fog·snow)·서킷(coast·alpine·canyon·city)을 차례로 누른다. `snow+300`은 누른 뒤 300ms만 기다린다(빠르게 넘기기).
//   --first: 첫 화면이 열린 뒤 첫 단계까지 기다리는 시간(ms). 짧으면 미리 받기가 덜 끝난 채 누른다.
//   --jump · --spot: 화면 전체 · 한 칸(16×9칸 가운데 가장 크게 바뀐 칸)의 평균 차이(0~255)가 이보다 커야 뜀이다. 결과의 「세기 12.1/40」이 이 둘이다.
//     (밤 + 비는 번개가 쳐서 뜀으로 잡힌다.)
//   --open: 첫 화면(가림막이 걷히기 시작한 때부터 6초)도 한 단계로 센다. --garage N: 차 고르기에서 차를 N번 넘긴다(서킷·조건 단계 대신).
//   --shots: 뜀마다 앞뒤 화면을 나란히 붙인 그림을 남긴다.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const URL_ = new URL(arg('url', 'http://localhost:4175'));
if (URL_.pathname === '/') URL_.pathname = arg('path', '/play/');
const TRACK = arg('track', 'alpine');
const STEPS = arg('steps', 'snow,clear,sunset,rain,day,clear,night').split(',');
const NET = Number(arg('net', '0'));
const LATENCY = Number(arg('latency', '40'));
const WAIT = Number(arg('wait', '6000'));
const FIRST = Number(arg('first', '9000'));
const JUMP = Number(arg('jump', '1.5'));
const SPOT = Number(arg('spot', '14'));
const SHOTS = arg('shots');
const START = arg('from', 'day,clear').split(',');
const OPEN = process.argv.includes('--open');
const GARAGE = Number(arg('garage', '0'));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];

const LABEL = { day: '낮', sunset: '노을', night: '밤', clear: '맑음', rain: '비', fog: '안개', snow: '눈', coast: '크레센트 베이 서킷', alpine: '알프스 밸리 서킷', canyon: '레드 캐니언 서킷', city: '네오 시티 서킷' };

/** 페이지 안: 게임이 한 프레임을 그린 바로 뒤에(같은 rAF 안에서) 캔버스를 W×H로 줄여 읽는다. */
function record({ track, time, weather, on }) {
  localStorage.setItem('apex-overdrive:save', JSON.stringify({ version: 4, settings: { quality: 'high', assists: 0, volume: 0, qualityCheck: 'answered' }, last: { carId: 'lamborghini-aventador-svj', trackId: track, timeOfDay: time, weather, laps: 3, opponents: 7 }, seen: { challengeIntro: true } }));
  const [W, H] = [320, 180];
  const small = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = small.getContext('2d', { willReadFrequently: true });
  const rec = (window.__rec = { on, frames: [], W, H });
  const op = (sel) => {
    const e = document.querySelector(sel);
    return !e || e.hidden ? 0 : Number(e.style.opacity || '1');
  };
  const raf = window.requestAnimationFrame.bind(window);
  let last = -1;
  window.requestAnimationFrame = (cb) =>
    raf((t) => {
      cb(t);
      const gl = document.querySelector('canvas');
      if (!rec.on || !gl || t === last) return;
      queueMicrotask(() => {
        if (t === last) return;
        last = t;
        g.drawImage(gl, 0, 0, W, H);
        const covered = (op('.scene-veil') || op('.curtain')) >= 1;
        // 다 덮인 화면은 마지막 한 장만 둔다(오래 기다리면 쌓이기만 한다).
        if (covered && rec.frames.at(-1)?.cover >= 1) rec.frames.pop();
        rec.frames.push({ t: performance.now(), cover: Math.max(op('.curtain'), op('.scene-veil')), px: g.getImageData(0, 0, W, H).data });
      });
    });
}

/**
 * 페이지 안: 모은 프레임에서 뜀을 찾는다. 화면 전체의 평균 차이(d)와 가장 크게 바뀐 칸(16×9칸)의 차이(spot — 차 한 대, 나무 몇 그루가 바뀌는 것)를 함께 본다.
 * 눈·비·파도와 천천히 움직이는 카메라는 프레임마다 조금씩 다르다: 앞뒤 스무 프레임의 가운데 값보다 또렷이 커야 뜀이다.
 */
function analyse({ jump, spot, from }) {
  const { frames, W, H } = window.__rec;
  const B = 20;
  const cols = W / B;
  const diff = (a, b) => {
    const cell = new Float32Array(cols * (H / B));
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i += 4) cell[Math.floor(y / B) * cols + Math.floor(x / B)] += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    let sum = 0;
    let top = 0;
    cell.forEach((v, k) => {
      sum += v;
      if (v > cell[top]) top = k;
    });
    return { d: sum / (W * H * 3), spot: cell[top] / (B * B * 3), at: `${top % cols},${Math.floor(top / cols)}` };
  };
  const step = frames.map((f, i) => (i ? diff(f.px, frames[i - 1].px) : { d: 0, spot: 0, at: '' }));
  const usual = (i, key) => {
    const near = step.slice(Math.max(1, i - 10), i + 11).map((s) => s[key]).sort((a, b) => a - b);
    return near[near.length >> 1];
  };
  const out = [];
  let gap = 0;
  for (let i = 1; i < frames.length; i++) {
    if (i > 1 && frames[i - 1].cover < 1) gap = Math.max(gap, frames[i].t - frames[i - 1].t);
    if (frames[i].cover >= 0.97 || frames[i - 1].cover >= 0.97) continue;
    const s = step[i];
    if ((s.d >= jump && s.d >= usual(i, 'd') * 2.2) || (s.spot >= spot && s.spot >= usual(i, 'spot') * 3))
      out.push({ i, at: Math.round(frames[i].t - from), d: +s.d.toFixed(1), spot: Math.round(s.spot), cell: s.at, toEnd: +diff(frames[i].px, frames.at(-1).px).d.toFixed(1) });
  }
  return { count: frames.length, jumps: out, gap: Math.round(gap) };
}

/** 페이지 안: 프레임 여러 장을 가로로 붙인 JPEG. */
function sheet(ids) {
  const { frames, W, H } = window.__rec;
  const c = Object.assign(document.createElement('canvas'), { width: W * ids.length, height: H });
  const g = c.getContext('2d');
  ids.forEach((id, k) => g.putImageData(new ImageData(new Uint8ClampedArray(frames[Math.max(0, Math.min(frames.length - 1, id))].px), W, H), W * k, 0));
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
}

const browser = await chromium.launch({ args });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
const page = await ctx.newPage();
page.on('console', (m) => (m.type() === 'warning' || m.type() === 'error') && console.log(`  [${m.type()}] ${m.text()}`));
await page.addInitScript(record, { track: TRACK, time: START[0], weather: START[1], on: OPEN });
if (NET > 0) {
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: LATENCY, downloadThroughput: (NET * 1e6) / 8, uploadThroughput: (NET * 1e6) / 8 });
}
await page.goto(`${URL_.href}?perfcheck=0&drs=0`);
if (NET > 0) console.log(`망 흉내 ${NET}Mbps · 지연 ${LATENCY}ms`);
console.log(`${TRACK} · ${START.join(' ')}에서 시작`);
let bad = 0;
/** 지금까지 모은 프레임을 센다. want = 이만큼까지는 뛰어도 된다. */
async function report(name, from, want = 1) {
  const r = await page.evaluate(analyse, { jump: JUMP, spot: SPOT, from });
  const { jumps } = r;
  if (jumps.length > want) bad++;
  console.log(`${jumps.length > want ? '✗' : ' '} ${name.padEnd(10)} 뜀 ${jumps.length}번 · 가장 긴 프레임 ${r.gap}ms · ${jumps.slice(0, 6).map((j) => `${j.at}ms(세기 ${j.d}/${j.spot} 칸 ${j.cell}, 끝과의 차이 ${j.toEnd})`).join('  →  ') || '없음'}`);
  if (SHOTS) {
    // 뜀이 있으면 뜀마다 앞뒤, 없으면 처음부터 끝까지 고르게 여덟 장.
    const ids = jumps.length ? [jumps[0].i - 1, ...jumps.slice(0, 8).map((j) => j.i), r.count - 1] : Array.from({ length: 8 }, (_, k) => Math.round((k * (r.count - 1)) / 7));
    writeFileSync(`${SHOTS}/${name.replace(/[^\w가-힣]/g, '_')}.jpg`, Buffer.from(await page.evaluate(sheet, ids), 'base64'));
  }
  await page.evaluate(() => (window.__rec.on = false));
}
/** 프레임을 새로 모으기 시작한다(페이지 시각을 돌려준다). */
const begin = () =>
  page.evaluate(() => {
    window.__rec.frames.length = 0;
    window.__rec.on = true;
    return performance.now();
  });

const veil = () => Number(document.querySelector('.scene-veil')?.style.opacity || '1');
await page.waitForFunction(`document.documentElement.dataset.ready === '1' && (${veil})() < 1`, undefined, { timeout: 120_000 });
if (OPEN) {
  const from = await page.evaluate(() => performance.now());
  await page.waitForTimeout(6000);
  await report('첫 화면', from, 0);
}
await page.waitForFunction(() => !document.querySelector('.scene-veil'), undefined, { timeout: 120_000 });
await page.keyboard.press('Enter');
if (GARAGE > 0) {
  await page.getByRole('button', { name: '싱글 레이스' }).first().click();
  await page.getByRole('button', { name: '차 바꾸기' }).first().click();
  await page.waitForTimeout(FIRST);
  for (let k = 0; k < GARAGE; k++) {
    const from = await begin();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(WAIT);
    await report(`차 ${k + 1}`, from);
  }
} else {
  await page.getByRole('button', { name: '싱글 레이스' }).first().click();
  await page.waitForTimeout(FIRST);
  for (const [k, raw] of STEPS.entries()) {
    const [step, hold] = raw.split('+');
    const from = await begin();
    await page.locator('.mn-setup .k-seg').getByRole('radio', { name: LABEL[step], exact: true }).click();
    await page.waitForTimeout(hold ? Number(hold) : WAIT);
    await report(`${k + 1} ${raw}`, from, ['coast', 'alpine', 'canyon', 'city'].includes(step) ? 0 : 1);
  }
}
await browser.close();
console.log(bad ? `두 번 넘게 바뀐 단계 ${bad}개` : '모든 단계가 한 번에 바뀌었다');
