// 서킷이 넷일 때의 화면들(레이스 설정 · 기록 도전 설정 · 내 기록 · 랭킹 · 친구 방의 레이스 설정)을 여러 창 크기로 찍는다. 진짜 메뉴를 키보드로 열고, 계정의 답(/api)만 흉내 낸다.
//   개발 서버를 5188에 띄운 뒤: node docs/plans/2026-12-25-canyon-track/screens.mjs <폴더> [--only records,setup,challenge,board,room] [--state full,empty,nocanyon] [--sizes 1920x1080,1280x650] [--track canyon] [--quality high] [--url http://localhost:5188/]
import { chromium } from '@playwright/test'; import { mkdirSync } from 'node:fs';
const argv = process.argv.slice(2), out = argv[0]; mkdirSync(out, { recursive: true });
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return (i >= 0 ? argv[i + 1] : d).split(','); };
const only = arg('only', 'setup,challenge,records,board,room'), states = arg('state', 'full,empty,nocanyon'), sizes = arg('sizes', '1920x1080,1366x768,1280x720,1280x650,1024x768').map((s) => s.split('x').map(Number)), [track] = arg('track', 'canyon'), [quality] = arg('quality', 'high'), [url] = arg('url', 'http://localhost:5188/');
const CARS = ['porsche-911-gt3-rs', 'mercedes-amg-gt-black-series', 'bugatti-chiron-super-sport', 'ferrari-812-competizione', 'mazda-rx7', 'lamborghini-aventador-svj', 'nissan-gtr-nismo', 'mclaren-720s', 'audi-r8-v10', 'bmw-m4-csl', 'ford-mustang-gt500', 'porsche-taycan-turbo-gt'];
const LAP = { coast: 61234, canyon: 83281, alpine: 84412, city: 92876 }, TOD = ['day', 'sunset', 'night', 'day'], W = ['clear', 'rain', 'fog', 'snow'];
const answer = (state) => {
  const tracks = state === 'empty' ? [] : Object.keys(LAP).filter((t) => state !== 'nocanyon' || t !== 'canyon');
  return {
    id: 7, nickname: '붉은협곡',
    challenge: tracks.flatMap((t, i) => ['dry', 'wet', 'snow'].map((surface, k) => ({ sim: 4, trackId: t, surface, carId: CARS[(i * 3 + k) % 12], assists: 0, lapMs: Math.round(LAP[t] * [1.12, 1.24, 1.41][k]), date: '2026-12-24T10:00:00.000Z' }))),
    race: tracks.map((t, i) => ({ trackId: t, best: { lapMs: LAP[t], carId: CARS[(i * 5 + 1) % 12], timeOfDay: TOD[i], weather: W[i], date: '2026-12-24T10:00:00.000Z' }, races: 31, wins: 12, distanceKm: 341.2 })),
  };
};
const NAMES = ['산길을달리는', 'redrock', '노을', '드리프트장인', 'Moab', '협곡지킴이', '새벽반', 'apex', '붉은협곡', '느긋하게'];
const board = () => { const rows = NAMES.map((nickname, i) => ({ rank: i + 1, nickname, lapMs: 88210.4 + i * 731, carId: CARS[i % 12], assists: 0, me: nickname === '붉은협곡' })); return { top: rows, me: rows[8], total: 37 }; };
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const run = async (state) => {
  const c = await b.newContext({ viewport: { width: 1920, height: 1080 } }), p = await c.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.routeWebSocket(/localhost:5188/, () => {});
  await p.route('**/api/records*', (r) => r.fulfill({ json: r.request().url().includes('track=') ? {} : answer(state) }));
  await p.route('**/api/board*', (r) => r.fulfill({ json: board() }));
  await p.addInitScript(([trackId, quality]) => {
    localStorage.setItem('apex-overdrive:save', JSON.stringify({ version: 4, settings: { quality, assists: 0, volume: 0, qualityCheck: 'answered' }, last: { carId: 'mercedes-amg-gt-black-series', trackId, timeOfDay: 'day', weather: 'clear', laps: 3, opponents: 7 }, seen: { challengeIntro: true } }));
    localStorage.setItem('apex-overdrive:account', JSON.stringify({ nickname: '붉은협곡', id: 7 }));
  }, [track, quality]);
  await p.goto(`${url}?perfcheck=0`);
  await p.waitForFunction(() => { const v = document.querySelector('.scene-veil'); return document.documentElement.dataset.ready === '1' && (!v || Number(v.style.opacity || '1') < 0.01); }, undefined, { timeout: 60000 });
  await p.waitForTimeout(1200); await p.keyboard.press('Enter'); await p.waitForTimeout(900);
  const shots = async (name) => { for (const [w, h] of sizes) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(700); await p.screenshot({ path: `${out}/${name}-${w}x${h}.jpg`, type: 'jpeg', quality: 90 }); } await p.setViewportSize({ width: 1920, height: 1080 }); await p.waitForTimeout(200); };
  const open = async (label) => { await p.getByRole('button', { name: label, exact: false }).first().click(); await p.waitForTimeout(1100); };
  const back = async () => { await p.keyboard.press('Escape'); await p.waitForTimeout(500); };
  if (only.includes('records')) { await open('내 기록'); await shots(`records-${state}`); await back(); }
  if (state === states[0]) {
    if (only.includes('setup')) { await open('싱글 레이스'); await shots('setup'); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(300); await shots('setup-focus'); await back(); }
    if (only.includes('challenge')) { await open('기록 도전'); await shots('challenge'); if (only.includes('board')) { await p.keyboard.press('l'); await p.waitForTimeout(1200); await shots('board'); await back(); } await back(); }
  }
  console.log(state, 'ok'); await c.close();
};
// 진짜 친구 방: 개발 서버에 시험 계정을 만들어 방을 열고, 방장의 레이스 설정을 찍은 뒤 계정을 지운다(가입은 한 시간에 30번까지).
const room = async () => {
  const c = await b.newContext({ viewport: { width: 1920, height: 1080 } }), p = await c.newPage(), at = new URL(url).origin, headers = { Origin: at }, password = 'shots-pass-1234';
  p.on('pageerror', (e) => console.log('ERR', e.message)); await p.routeWebSocket(/token=/, () => {});
  const res = await p.request.post(`${at}/api/signup`, { data: { nickname: `sh${Math.random().toString(36).slice(2, 9)}`, password }, headers }); if (!res.ok()) return console.log('room 가입 실패', res.status(), await res.text());
  try {
    const me = await res.json();
    await p.addInitScript(([trackId, account]) => { localStorage.setItem('apex-overdrive:save', JSON.stringify({ version: 4, settings: { quality: 'high', assists: 0, volume: 0, qualityCheck: 'answered' }, last: { carId: 'mercedes-amg-gt-black-series', trackId, timeOfDay: 'day', weather: 'clear', laps: 3, opponents: 7 }, seen: { challengeIntro: true } })); localStorage.setItem('apex-overdrive:account', JSON.stringify(account)); }, [track, { nickname: me.nickname, id: me.id }]);
    await p.goto(`${url}?perfcheck=0`); await p.waitForFunction(() => { const v = document.querySelector('.scene-veil'); return document.documentElement.dataset.ready === '1' && (!v || Number(v.style.opacity || '1') < 0.01); }, undefined, { timeout: 60000 });
    await p.waitForTimeout(1200); await p.keyboard.press('Enter'); await p.waitForTimeout(900);
    await p.getByRole('button', { name: '친구와 레이스', exact: true }).click(); await p.getByRole('button', { name: '방 만들기', exact: true }).click(); await p.locator('.mn[data-screen="room"]').waitFor({ timeout: 20000 }); await p.waitForTimeout(3500);
    await p.locator('.mn[data-screen="room"]').getByRole('button', { name: /레이스 설정/ }).first().click(); await p.waitForTimeout(1600);
    for (const [w, h] of sizes) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(700); await p.screenshot({ path: `${out}/room-${w}x${h}.jpg`, type: 'jpeg', quality: 90 }); }
    console.log('room ok');
  } finally { console.log('시험 계정 지우기', (await p.request.delete(`${at}/api/me`, { data: { password }, headers })).status()); await c.close(); }
};
await Promise.all([...(only.some((o) => o !== 'room') ? states : []).map((s) => run(s).catch((e) => console.log(s, '실패', e.message.slice(0, 300)))), ...(only.includes('room') ? [room().catch((e) => console.log('room 실패', e.message.slice(0, 400)))] : [])]);
await b.close();
