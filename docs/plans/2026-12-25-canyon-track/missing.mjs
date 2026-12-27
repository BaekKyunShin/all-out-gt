// 협곡 자료를 하나씩 못 받게 하고 달리는 화면을 찍는다(출발하는지 · 화면이 이상하지 않은지 눈으로 본다). 배포 빌드를 4175에 띄운 뒤
//   node docs/plans/2026-12-25-canyon-track/missing.mjs <폴더> [near,walls,wall1,detail …]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const [out, only] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const G = { none: null, near: /near_full\.bin/, far: /\/far\.bin/, floor: /floor\.bin/, under: /under\.bin|probe\.bin/, walls: /wall_\d+\.webp/, wall1: /wall_3\.webp/, ground: /ground_color/, farcolor: /far_color/, brush: /brush_/, plants: /plants/, rocks: /rocks\.bin/, skyline: /skyline/, detail: /detail_/, height: /height/, all: /assets\/canyon\// };
const list = (only ? only.split(',') : Object.keys(G));
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const one = async (name) => {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } }); const p = await ctx.newPage(); let cut = 0; const err = [];
  p.on('pageerror', (e) => err.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' || /GL_|협곡/.test(m.text())) err.push(m.text().slice(0, 120)); });
  if (G[name]) await ctx.route(G[name], (r) => { cut++; return r.abort(); });
  const t0 = Date.now();
  await p.goto('http://localhost:4175/play/?track=canyon&autopilot=1&ai=3&tod=day&weather=clear&hud=0&cine=0&quality=high&drs=0&seed=7');
  await p.waitForFunction(() => document.documentElement.dataset.ready === '1' && document.documentElement.dataset.phase === 'race', undefined, { timeout: 60000 }).catch(() => err.push('출발 못 함 ' ));
  const ready = Date.now() - t0;
  await p.waitForTimeout(16000); await p.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 88 });
  console.log(name.padEnd(9), '막은 요청', cut, '· 출발까지', ready, 'ms', [...new Set(err)].slice(0, 3).join(' | ')); await ctx.close();
};
const queue = [...list]; await Promise.all(Array.from({ length: 3 }, async () => { for (let n; (n = queue.shift()); ) await one(n); }));
await b.close();
