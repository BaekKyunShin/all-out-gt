// 친구 방 출발 영상(시안 확인용): 개발 서버의 실제 게임을 방의 출발 자리에 세우고 한 프레임씩 찍어 mp4로 묶는다(신호가 꺼지기 1.2초 전 ~ 5초 뒤).
// 실행: 개발 서버를 띄운 뒤  node scripts/docs/race-start-video.mjs --out <폴더> [--url http://localhost:5187] [--only two,six,ai]
//   two = 두 명 · six = 여섯 명(나는 둘째 줄) · ai = 사람 둘 + AI 다섯. ffmpeg이 있어야 한다. 영상은 저장소에 넣지 않는다.
// 움직임은 저마다 실제 물리(Vehicle)를 AI 운전으로 달린 것이다(lab/raceStart.ts). 게임 시계를 손으로 밀어 어느 컴퓨터에서나 초당 60장이다.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const url = arg('url', 'http://localhost:5187');
const out = arg('out');
if (!out) throw new Error('--out <폴더>가 필요합니다(저장소 밖)');
const LEAD = 72;
const RUN = 300;

const browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] });
for (const name of arg('only', 'two,six,ai').split(',')) {
  const dir = join(out, `frames-${name}`);
  mkdirSync(dir, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', (e) => console.warn('페이지 오류:', e.message));
  await page.goto(`${url}/?track=coast&tod=day&weather=clear&ai=0&laps=2&cine=0&hud=0&quality=high&drs=0&perfcheck=0&autopilot=1&car=lamborghini-aventador-svj&seed=7`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1' && !!window.__apexGame, undefined, { timeout: 60_000 });
  // 카운트다운이 끝나기 전에 세운다: 실사 모델이 올 때까지 멈춰 두고(시계는 손으로만 민다) 그다음 돌린다.
  await page.evaluate(async (cast) => {
    window.__start = await (await import('/lab/raceStart.ts')).raceStart(cast);
    await new Promise((r) => setTimeout(r, 9000));
  }, name);
  let n = 0;
  let go = -1;
  for (;;) {
    const s = await page.evaluate(() => window.__start.step());
    if (s.phase === 'racing' && go < 0) go = n;
    if (s.lights >= 4 || go >= 0) await page.screenshot({ path: join(dir, `${String(n++).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 94 });
    if (go >= 0 && n - go >= RUN) break;
  }
  await page.close();
  const file = join(out, `start-${name}.mp4`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '60', '-start_number', String(Math.max(0, go - LEAD)), '-i', join(dir, '%04d.jpg'), '-c:v', 'libx264', '-crf', '26', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file]);
  console.log('저장', file, `신호 전 ${Math.min(go, LEAD)}장 + ${RUN}장`);
}
await browser.close();
