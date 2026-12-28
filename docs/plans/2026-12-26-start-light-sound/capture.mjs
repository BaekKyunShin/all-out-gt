// 진짜 게임을 띄워 출발 장면의 화면(캔버스)과 소리를 함께 녹화하고, 등이 켜진 프레임과 신호음이 시작한 때의 차이를 잰다.
//   node docs/plans/2026-12-26-start-light-sound/capture.mjs <폴더> <이름> '<주소 뒤 쿼리>' [초]
// 맥 GPU로 실제 시간에 돈다. 소리는 녹화에만 담기고 스피커로는 나오지 않는다(--mute-audio).
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

const [out, name, query, seconds = '9'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const server = await createServer({ configFile: process.env.VITE_CONFIG ?? 'vite.config.ts', server: { port: 5197, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.addInitScript(() => {
    const log = (window.__log = { lamps: [], tones: [] });
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to === this.context.destination) {
        window.__ctx = this.context;
        window.__tap ??= this.context.createMediaStreamDestination();
        connect.call(this, window.__tap);
      }
      return connect.call(this, to, ...rest);
    };
    // 신호음만 두 채널짜리 버퍼다(출발음이 조금 더 길다)
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) {
      if (this.buffer?.numberOfChannels === 2) log.tones.push({ at: performance.now(), late: a[0] - this.context.currentTime, long: this.buffer.duration > 1.32 });
      return start.apply(this, a);
    };
    let last = '';
    const watch = () => {
      const lamps = document.querySelector('.hud-lights');
      const now = `${lamps && !lamps.hidden ? document.querySelectorAll('.hud-lights__lamp.is-on').length : 0}|${document.documentElement.dataset.phase}`;
      if (now !== last) log.lamps.push({ at: performance.now(), now: (last = now) });
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  await page.goto(`http://localhost:5197/?${query}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 60000 });
  await page.waitForLoadState('networkidle');
  // 아무 키나 누르면 소리가 켜지고 출발 전 영상을 건너뛴다(첫 화면이 그려지기 전의 키는 건너뛰기로 치지 않아 될 때까지 누른다)
  const phase = () => page.evaluate(() => document.documentElement.dataset.phase);
  for (let k = 0; k < 40 && (await phase()) !== 'grid'; k++) {
    await page.keyboard.press('KeyX');
    await page.waitForTimeout(250);
  }
  await page.keyboard.down('ArrowUp'); // 누른 채 두면 출발하자마자 튀어 나간다
  await page.waitForFunction(() => window.__tap);
  const b64 = await page.evaluate(async (seconds) => {
    const stream = new MediaStream([...document.querySelector('canvas').captureStream(60).getVideoTracks(), ...window.__tap.stream.getAudioTracks()]);
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9,opus', videoBitsPerSecond: 12e6, audioBitsPerSecond: 256e3 });
    const parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start();
    await new Promise((r) => setTimeout(r, seconds * 1000));
    rec.stop();
    await done;
    return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(new Blob(parts)); });
  }, +seconds);
  writeFileSync(join(out, `${name}.webm`), Buffer.from(b64, 'base64'));
  const log = await page.evaluate(() => ({ ...window.__log, latency: [window.__ctx.baseLatency, window.__ctx.outputLatency] }));
  const seen = log.lamps.filter((l) => /^[1-5]\|/.test(l.now) || l.now === '0|race');
  console.log('등 → 소리(ms):', log.tones.map((t, i) => `${seen[i]?.now} ${(t.at - seen[i]?.at).toFixed(1)}${t.long ? ' 출발음' : ''}`).join(' · '));
  console.log('등 사이(초):', seen.slice(1).map((l, i) => ((l.at - seen[i].at) / 1000).toFixed(3)).join(' '), '· 지연', log.latency, '· 오류', errors.length ? errors : '없음');
} finally {
  await browser.close();
  await server.close();
}
