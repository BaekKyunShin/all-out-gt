// 진짜 메뉴를 진짜 차례(타이틀 → 메인 → 레이스 설정 → 차 고르기 → 설정 → 크레딧)로 넘기며 찍는다. 배포 빌드를 4175에 띄운 뒤
//   [CAR=ford-mustang-gt500 TRACK=canyon] node docs/plans/2026-12-25-canyon-track/menus.mjs <폴더> day-clear,night-rain [1280x720] [주소]
import { chromium } from '@playwright/test'; import { mkdirSync } from 'node:fs';
const [out, conds, size = '1920x1080', url = 'http://localhost:4175/play/?perfcheck=0'] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const [w, h] = size.split('x').map(Number);
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const one = async (cond) => {
  const [tod, weather] = cond.split('-');
  const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage(); p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.addInitScript(([tod, weather, carId, trackId]) => { localStorage.setItem('apex-overdrive:save', JSON.stringify({ version: 4, settings: { quality: 'high', assists: 0, volume: 0, qualityCheck: 'answered' }, last: { carId, trackId, timeOfDay: tod, weather, laps: 3, opponents: 7 }, seen: { challengeIntro: true } })); }, [tod, weather, process.env.CAR ?? 'lamborghini-aventador-svj', process.env.TRACK ?? 'canyon']);
  await p.goto(url); await p.waitForFunction(() => { const v = document.querySelector('.scene-veil'); return document.documentElement.dataset.ready === '1' && (!v || Number(v.style.opacity || '1') < 0.01); }, undefined, { timeout: 60000 });
  const shot = async (name) => { await p.waitForTimeout(2600); await p.screenshot({ path: `${out}/${name}-${cond}${w === 1920 ? '' : `-${h}`}.jpg`, type: 'jpeg', quality: 90 }); };
  await p.waitForTimeout(1500); await shot('title');
  await p.keyboard.press('Enter'); await shot('main');
  await p.getByRole('button', { name: '싱글 레이스' }).first().click(); await shot('setup');
  await p.getByRole('button', { name: '차 바꾸기' }).first().click(); await p.waitForTimeout(1500); await shot('garage');
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  await p.getByRole('button', { name: '설정' }).first().click(); await shot('settings');
  await p.keyboard.press('Escape'); await p.waitForTimeout(400); await p.getByRole('button', { name: '크레딧' }).first().click(); await shot('credits');
  console.log(cond, 'ok'); await p.context().close();
};
const q = conds.split(','); await Promise.all([0, 1].map(async () => { for (let c; (c = q.shift()); ) await one(c).catch((e) => console.log(c, '실패', e.message.slice(0, 200))); }));
await b.close();
