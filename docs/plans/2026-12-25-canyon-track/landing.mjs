// 랜딩에서 서킷이 나오는 자리(내 기록 표 · 서킷 띠 · 흐르는 사진 띠 · 소식 · 버그 제보)를 여러 창 크기로 찍는다. 계정의 답(/api)만 흉내 낸다.
//   개발 서버를 5188에 띄운 뒤: node docs/plans/2026-12-25-canyon-track/landing.mjs <폴더> [--sizes 1920x1080,phone] [--only top,records,circuits,bands,gallery,bug] [--url http://localhost:5188/site/]
import { chromium, devices } from '@playwright/test'; import { mkdirSync } from 'node:fs';
const argv = process.argv.slice(2), out = argv[0]; mkdirSync(out, { recursive: true });
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return (i >= 0 ? argv[i + 1] : d).split(','); };
const sizes = arg('sizes', '3840x2160,2560x1440,1920x1080,1366x768,1280x650,1024x768,phone'), only = arg('only', 'top,records,circuits,bands,gallery,bug'), [url] = arg('url', 'http://localhost:5188/site/');
const LAP = { coast: 61234, canyon: 83281, alpine: 84412, city: 92876 };
const answer = { id: 7, nickname: '붉은협곡', race: Object.entries(LAP).map(([trackId, lapMs]) => ({ trackId, best: { lapMs, carId: 'mazda-rx7', timeOfDay: 'day', weather: 'clear', date: '2026-12-24T10:00:00.000Z' }, races: 3, wins: 1, distanceKm: 30 })), challenge: Object.entries(LAP).filter(([t]) => t !== 'canyon').map(([trackId, l]) => ({ sim: 4, trackId, surface: 'dry', carId: 'mazda-rx7', assists: 0, lapMs: l * 1.1, date: '2026-12-24T10:00:00.000Z' })) };
// 맥 GPU로 그린다: 소프트웨어로 그리면 띠 아래 그늘이 한 조각씩 빠져 찍힌다(실제 화면에는 없다).
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const run = async (size) => {
  const phone = size === 'phone', [width, height] = phone ? [390, 844] : size.split('x').map(Number);
  const open = async (over = {}, login = false) => {
    const c = await b.newContext({ ...(phone ? devices['iPhone 13'] : { viewport: { width, height } }), ...over }), p = await c.newPage(); p.on('pageerror', (e) => console.log(size, 'ERR', e.message));
    await p.routeWebSocket(/localhost:/, () => {});
    await p.route('**/api/records*', (r) => r.fulfill({ json: answer }));
    if (login) await p.addInitScript(() => localStorage.setItem('apex-overdrive:account', JSON.stringify({ nickname: '붉은협곡', id: 7 })));
    await p.goto(url, { waitUntil: 'load' }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500);
    return p;
  };
  const save = (p, name, over = {}) => p.screenshot({ path: `${out}/${name}-${size}.jpg`, type: 'jpeg', quality: 90, ...over });
  // 움직임을 줄인 화면: 칸 하나를 통째로
  const still = await open({ reducedMotion: 'reduce' });
  const whole = async (sel, name, p = still) => {
    const el = p.locator(sel); await el.scrollIntoViewIfNeeded();
    await p.evaluate(async (s) => { for (const i of document.querySelectorAll(`${s} img`)) { i.loading = 'eager'; await i.decode().catch(() => {}); } }, sel);
    // 띠는 본문 칸 밖(창의 좌우 끝)까지 나간다 → 창 폭 전체를, 붙박이 머리띠는 빼고
    await p.addStyleTag({ content: '.gnb,.skip{visibility:hidden!important}' }); await p.waitForTimeout(250);
    const box = await el.evaluate((n) => { const r = n.getBoundingClientRect(); return { x: 0, y: r.top + scrollY, width: innerWidth, height: r.height }; });
    const part = await el.evaluate((n) => { const r = n.getBoundingClientRect(); return { x: r.left, y: r.top + scrollY, width: r.width, height: r.height }; });
    await p.screenshot({ path: `${out}/${name}-${size}.jpg`, type: 'jpeg', quality: 90, animations: 'disabled', fullPage: true, clip: name === 'circuits' ? box : part });
  };
  if (only.includes('circuits')) await whole('#circuits', 'circuits', still);
  if (only.includes('bug')) { await still.evaluate(() => document.querySelector('[data-info-open="bug"]')?.click()); await still.waitForTimeout(400); await save(still, 'bug'); console.log(size, '어디에서:', (await still.locator('#bug-where option').allTextContents()).join(' · ')); await still.keyboard.press('Escape'); }
  if (only.includes('records') && !phone) { await whole('.portal, #records', 'records-out', still).catch(() => whole('#records', 'records-out', still)); const p = await open({ reducedMotion: 'reduce' }, true); await p.waitForFunction(() => document.documentElement.dataset.auth === 'in'); await whole('#records', 'records-in', p); await p.context().close(); }
  // 보통 화면: 스크롤에 맞춰 열리는 모습 그대로
  const live = await open();
  if (only.includes('top')) { await live.waitForTimeout(1500); await save(live, 'top'); }
  const centre = async (sel, name, wait = 900) => { const el = live.locator(sel).first(); if (!(await el.count())) return; await el.evaluate((n) => { const r = n.getBoundingClientRect(); window.scrollTo({ top: scrollY + r.top + r.height / 2 - innerHeight / 2, behavior: 'instant' }); }); await live.waitForTimeout(wait); await el.evaluate((n) => { const r = n.getBoundingClientRect(); window.scrollTo({ top: scrollY + r.top + r.height / 2 - innerHeight / 2, behavior: 'instant' }); }); await live.waitForTimeout(wait); await save(live, name); };
  if (only.includes('bands')) for (const id of ['coast', 'canyon', 'alpine', 'city']) await centre(`.circuit--${id}`, `band-${id}`);
  if (only.includes('gallery')) await centre('.gallery__stage', 'gallery', 1400);
  const over = await live.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  console.log(size, 'ok', over > 0 ? `가로로 ${over}px 넘친다` : ''); await live.context().close(); await still.context().close();
};
await Promise.all(sizes.map((s) => run(s).catch((e) => console.log(s, '실패', e.message.slice(0, 300)))));
await b.close();
