// 친구 방의 레이스(사람 여덟, 봇 일곱)와 혼자 하는 레이스(AI 일곱)를 느린 PC 흉내(크로미움 CPU 배율)로 견준다: 프레임 간격 · 프레임의 JS · 판을 도는 시간(되감기 포함).
// 출발 신호부터 --record ms를 재고, 방에서는 그 가운데 R을 눌러 모두가 반투명하게 바뀌는 순간의 간격을 따로 낸다. 수직 동기는 끈다.
// 측정 빌드를 먼저 띄운다(방과 계정이 있는 미리보기 서버):
//   npx vite build --mode perf --outDir dist-perf && npx vite preview --outDir dist-perf --port 4174 --strictPort
// 실행: node scripts/perf/room.mjs [--url http://localhost:4174] [--quality medium] [--slow 4] [--n 7] [--record 20000] [--track coast] [--only room|solo]
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const URL_BASE = arg('url', 'http://localhost:4174'), quality = arg('quality', 'medium'), slow = Number(arg('slow', '4')), n = Number(arg('n', '7'));
const RECORD_MS = Number(arg('record', '20000')), track = arg('track', 'coast'), only = arg('only', '');
/** R을 누르는 때(출발부터 ms)와, 바뀌는 동안으로 치는 시간. */
const RECOVER_AT = 8000, SWAP_MS = 400;
const PASSWORD = 'perf-pass-1234';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (v) => v.toFixed(2);

/** 새 브라우저의 게임 화면. */
async function open(run) {
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
  try {
    const page = await (await browser.newContext({ baseURL: URL_BASE, viewport: { width: 1280, height: 720 } })).newPage();
    const cdp = await page.context().newCDPSession(page);
    return await run(page, () => cdp.send('Emulation.setCPUThrottlingRate', { rate: slow }));
  } finally {
    await browser.close();
  }
}

/** 출발하면 곧바로 잰다. */
async function record(page, throttle) {
  await page.waitForFunction(() => window.__apexLab, undefined, { timeout: 60_000 });
  await throttle();
  await page.waitForFunction(() => document.documentElement.dataset.phase === 'race', undefined, { timeout: 120_000 });
  return page.evaluate((ms) => window.__apexLab.record(ms), RECORD_MS);
}

const solo = () => open(async (page, throttle) => {
  await page.goto(`/play/?lab=1&track=${track}&tod=day&weather=clear&quality=${quality}&drs=0&autopilot=1&cine=0&ai=${n}&laps=3&seed=7&perfcheck=0`);
  return record(page, throttle);
});

const room = () => open(async (page, throttle) => {
  const bots = spawn('node', ['scripts/room/bots.mjs', '--n', String(n - 1), '--laps', '3', '--track', track, '--url', URL_BASE], { cwd: resolve(import.meta.dirname, '../..'), stdio: ['ignore', 'pipe', 'inherit'] });
  const headers = { Origin: URL_BASE };
  try {
    let said = '';
    bots.stdout.on('data', (d) => (said += d));
    for (let i = 0; i < 200 && !said.includes('앉았다'); i++) await wait(200);
    const code = /만들었다: (\d{6})/.exec(said)[1];
    const { id, nickname } = await (await page.request.post('/api/signup', { data: { nickname: `pf${Math.random().toString(36).slice(2, 8)}`, password: PASSWORD }, headers })).json();
    await page.addInitScript(([account, back]) => {
      localStorage.setItem('apex-overdrive:account', account);
      sessionStorage.setItem('apex-overdrive:quick-start', back);
    }, [JSON.stringify({ nickname, id }), `room:${code}`]);
    await page.goto(`/play/?lab=1&autopilot=1&quality=${quality}&drs=0&perfcheck=0`);
    const go = page.locator('.rm-go');
    await go.waitFor({ timeout: 60_000 });
    await wait(4000); // 친구 차를 모두 짓는다
    await go.click();
    void page.waitForFunction(() => document.documentElement.dataset.phase === 'race', undefined, { timeout: 120_000 })
      .then(() => wait(RECOVER_AT)).then(() => page.keyboard.press('KeyR', { delay: 50 })).catch(() => {});
    const got = await record(page, throttle);
    await page.request.delete('/api/me', { data: { password: PASSWORD }, headers });
    return got;
  } finally {
    bots.kill('SIGINT');
    await wait(500);
  }
});

const ranks = (values) => {
  const s = [...values].sort((a, b) => a - b), at = (q) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] ?? NaN;
  return `${f(at(0.5))} / ${f(at(0.95))} / ${f(at(0.99))} / ${f(at(1))}`;
};
console.log(`${track} · 낮 맑음 · 품질 ${quality} · CPU ${slow}배 느리게 · 1280×720 · 출발부터 ${RECORD_MS / 1000}초 (중앙 / 95% / 99% / 최대, ms)\n`);
console.log('| 판 | 프레임 | 간격 | 프레임의 JS | 판을 도는 시간 | 그리기 |\n|---|---|---|---|---|---|');
for (const [name, run] of [['solo', solo], ['room', room]]) {
  if (only && only !== name) continue;
  const { raw, frames, calls } = await run();
  console.log(`| ${name === 'solo' ? `혼자(AI ${n})` : `친구 방(봇 ${n})`} | ${frames} | ${ranks(raw.interval)} | ${ranks(raw.cpu)} | ${ranks(raw.physics)} | ${Math.round(calls)} |`);
  if (name === 'solo') continue;
  let t = 0;
  const swap = raw.interval.filter((v) => (t += v) > RECOVER_AT && t < RECOVER_AT + SWAP_MS);
  console.log(`| └ R을 누른 뒤 ${SWAP_MS / 1000}초 | ${swap.length} | ${ranks(swap)} | | | |`);
}
