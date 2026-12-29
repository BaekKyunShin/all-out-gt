// README 스크린샷: 배포 빌드를 실제로 띄워 차고·레이스 설정·시네마틱·조작 안내·주행·결과 화면을 찍어 docs/images/*.jpg로 저장한다.
// 실행: 배포 빌드를 띄운 뒤(npx vite build && npx vite preview --port 4182 --strictPort)
//   node scripts/docs/readme-shots.mjs [--url http://localhost:4182] [--only garage,hero] [--at 30,40,50]
// 맥에서는 헤드리스 크로미움을 GPU(Metal)로 돌린다(playwright.config.ts와 같은 플래그). 화면은 1280×720을 2배 밀도로 찍어 1600×900으로 줄인다.
// 주행 장면은 실시간이라 찍을 때마다 조금씩 다르다 — 마음에 안 들면 다시 돌리거나 SHOTS의 초(at)를 바꾼다.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'docs/images');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const url = arg('url', 'http://localhost:4182');
const only = arg('only', '')
  .split(',')
  .filter(Boolean);
const want = (name) => only.length === 0 || only.includes(name);

/** 모든 장면 공통: 높은 품질 고정(해상도 자동 조절 끔), 저사양 안내 없음. */
const BASE = 'quality=high&drs=0&perfcheck=0';
const RACE = `${BASE}&ai=7&laps=3&autopilot=1&cine=0&seed=7`;

mkdirSync(OUT, { recursive: true });
const gpuArgs = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
const browser = await chromium.launch({ args: gpuArgs });

/** 새 창(저장 기록 없음 = 처음 온 사람)으로 열고, 에셋을 다 받을 때까지 기다린다. */
async function open(query) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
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
  page.on('pageerror', (e) => console.warn('페이지 오류:', e.message));
  await page.goto(`${url}/play/?${query}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 60_000 });
  const t0 = Date.now();
  while (Date.now() - t0 < 90_000) {
    await page.waitForTimeout(500);
    if (inflight === 0 && Date.now() - lastNet > 3000) break;
  }
  return page;
}

async function save(page, name) {
  const png = await page.screenshot({ type: 'png' });
  const file = join(OUT, `${name}.jpg`);
  await sharp(png).resize(1600, 900, { kernel: 'lanczos3' }).jpeg({ quality: 84, mozjpeg: true }).toFile(file);
  console.log('찍음', file);
}

const phase = (page, p) => page.waitForFunction((want) => document.documentElement.dataset.phase === want, p, { timeout: 120_000 });

// ── 메뉴 흐름: 타이틀 → 메인 → 레이스 설정 → 차 고르기 → 출발 시네마틱 → 카운트다운(조작 안내) ──
if (['garage', 'setup', 'cinematic', 'controls'].some(want)) {
  const page = await open(BASE);
  await page.locator('.mn-title').waitFor();
  await page.waitForTimeout(7000); // 첫 화면: 가림막이 걷히고 카메라가 다가오는 연출
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '싱글 레이스' }).waitFor();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: '싱글 레이스' }).click();
  await page.locator('.mn-head', { hasText: '레이스 설정' }).waitFor();
  await page.getByRole('button', { name: '차 바꾸기' }).click();
  await page.waitForTimeout(4000);
  if (want('garage')) await save(page, 'garage');
  await page.keyboard.press('Escape');
  await page.locator('.mn-head', { hasText: '레이스 설정' }).waitFor();
  await page.waitForTimeout(3000);
  if (want('setup')) await save(page, 'setup');
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await phase(page, 'intro');
  await page.waitForTimeout(1200); // 트랙 이름 카드가 가장 선명한 때(showtime.ts SHOW.title 0.8~1.9초)
  if (want('cinematic')) await save(page, 'cinematic');
  await page.keyboard.press('Space');
  await phase(page, 'grid');
  await page.waitForTimeout(1500);
  if (want('controls')) await save(page, 'controls');
  await page.context().close();
}

// ── 주행 장면(자동 운전): 출발 뒤 at초에 찍는다 ──
const SHOTS = [
  { name: 'hero', query: `${RACE}&track=coast&tod=sunset&weather=clear&car=lamborghini-aventador-svj`, at: 52 },
  { name: 'city-night-rain', query: `${RACE}&track=city&tod=night&weather=rain&car=porsche-911-gt3-rs`, at: 12 },
  { name: 'coast-day', query: `${RACE}&track=coast&tod=day&weather=clear&car=ferrari-812-competizione`, at: 22 },
];
for (const shot of SHOTS) {
  if (!want(shot.name)) continue;
  const page = await open(shot.query);
  await phase(page, 'race');
  // --at 30,40,50: 시점 고르기용 후보를 <이름>-<초>.jpg로 여러 장 찍는다.
  const times = arg('at', '') ? arg('at', '').split(',').map(Number) : [shot.at];
  let t = 0;
  for (const at of times) {
    await page.waitForTimeout((at - t) * 1000);
    t = at;
    await save(page, times.length > 1 ? `${shot.name}-${at}` : shot.name);
  }
  await page.context().close();
}

// ── 결과표: 1랩·8배속으로 끝까지 ──
if (want('results')) {
  const page = await open(`${BASE}&ai=7&laps=1&autopilot=1&cine=0&seed=7&timescale=8&track=coast&tod=sunset&weather=clear`);
  await page.locator('.hud-results').waitFor({ timeout: 200_000 });
  await page.waitForTimeout(4000);
  await save(page, 'results');
  await page.context().close();
}

await browser.close();
