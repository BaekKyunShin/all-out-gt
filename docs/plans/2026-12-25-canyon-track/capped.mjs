// 플레이어가 보는 그대로(화면 주기에 맞춘 채) 신호 3초 전부터 달리는 동안의 긴 프레임. 배포 빌드를 4175에 띄운 뒤, 서킷마다 따로 불러 새 브라우저에서 번갈아 잰다:
//   node docs/plans/2026-12-25-canyon-track/capped.mjs http://localhost:4175 medium 5 canyon [--cold]   (--cold = GPU 드라이버가 셰이더를 처음 보게 한다)
import { chromium } from '@playwright/test';
const cold = process.argv.includes('--cold'); const [url, q, sec, tracks, cine = '0'] = process.argv.slice(2).filter((a) => a !== '--cold');
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const track of tracks.split(',')) { const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.addInitScript(() => { const F = (window.__f = []); let last = 0; const tick = () => { const n = performance.now(); if (last) F.push([n, n - last, document.documentElement?.dataset.phase]); last = n; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  // 처음 온 플레이어: 원주율을 눈에 안 띄게 바꿔 GPU 드라이버가 셰이더를 처음 보게 한다(맥은 한 번 만든 것을 기억한다).
  if (cold) await p.addInitScript((k) => { const P = WebGL2RenderingContext.prototype, o = P.shaderSource; P.shaderSource = function (s, t) { return o.call(this, s, t.replace('#define PI 3.141592653589793', '#define PI ' + (3.141592653589793 + k * 2.4e-7).toFixed(12))); }; }, 1 + Math.floor(Math.random() * 900));
  await p.goto(`${url}/play/?track=${track}&tod=day&weather=clear&quality=${q}&autopilot=1&autostart=1&cine=${cine}&ai=7&laps=9&perfcheck=0`);
  await p.waitForFunction(() => document.documentElement.dataset.phase === 'race', undefined, { timeout: 60000 }); await p.waitForTimeout(+sec * 1000);
  const F = await p.evaluate(() => window.__f); const go = F.find((f) => f[2] === 'race')[0]; const G = F.filter((f) => f[0] > go - 3000); const d = G.map((f) => f[1]); d.sort((a, c) => a - c);
  console.log(track.padEnd(7), q, `프레임 ${G.length} 가운데 ${d[d.length >> 1].toFixed(1)} · 평균 ${(d.reduce((a, v) => a + v, 0) / d.length).toFixed(2)} · 25ms 넘는 것:`, G.filter((f) => f[1] > 25).map((f) => `${((f[0] - go) / 1000).toFixed(2)}초 ${f[1].toFixed(0)}`).join(', ') || '없음'); await p.close(); }
await b.close();
