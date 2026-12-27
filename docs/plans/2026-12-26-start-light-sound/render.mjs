// 출발 장면의 소리를 게임과 같은 그래프로 뽑아 WAV로 남긴다(귀로 견주기 · 크기 재기). 화면은 열지 않는다.
//   node docs/plans/2026-12-26-start-light-sound/render.mjs <폴더> '[{"name":"a-911","car":"porsche-911-gt3-rs","tones":"game","step":0.8,"hold":0.7,"after":3}]'
// tones: { light, go } = 음원 주소(저장소 뿌리부터), "game"이면 게임에 든 것, 없으면 신호음 없이. only: tones | engine. volume: 설정의 소리 크기(기본 보통).
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

const [out, plan] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const server = await createServer({ configFile: process.env.VITE_CONFIG ?? 'vite.config.ts', server: { port: 5197, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('ERR', e.message));
  await page.goto('http://localhost:5197/robots.txt');
  for (const { name, tones, ...o } of JSON.parse(plan)) {
    const b64 = await page.evaluate(async ({ tones, o }) => {
      const dir = '/docs/plans/2026-12-26-start-light-sound';
      const { renderStart } = await import(`${dir}/mix.ts`);
      const { START_CLIPS } = await import('/src/audio/startVoice.ts');
      const [l, r] = await renderStart({ ...o, tones: tones === 'game' ? START_CLIPS : tones });
      const pcm = new Float32Array(l.length * 2);
      for (let i = 0; i < l.length; i++) (pcm[i * 2] = l[i]), (pcm[i * 2 + 1] = r[i]);
      const bytes = new Uint8Array(pcm.buffer);
      let s = '';
      for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(s);
    }, { tones, o });
    const data = Buffer.from(b64, 'base64');
    const head = Buffer.alloc(44);
    head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
    head.writeUInt16LE(3, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(44100, 24); head.writeUInt32LE(44100 * 8, 28);
    head.writeUInt16LE(8, 32); head.writeUInt16LE(32, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
    writeFileSync(join(out, `${name}.wav`), Buffer.concat([head, data]));
    console.log(name, (data.length / 8 / 44100).toFixed(2) + '초');
  }
} finally {
  await browser.close();
  await server.close();
}
