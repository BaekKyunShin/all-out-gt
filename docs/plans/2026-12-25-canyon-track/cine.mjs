// 출발 전 영상을 실제 게임 화면 그대로(글자까지) 녹화한다: 프레임마다 그림 한 장 + ffmpeg에 넘길 list.txt + 시각 times.json.
// 배포 빌드를 4175에 띄운 뒤(npx vite build && npx vite preview --port 4175 --strictPort) node docs/plans/2026-12-25-canyon-track/cine.mjs <폴더> <이름> "track=canyon&car=…&tod=day&weather=clear&ai=7&quality=high&drs=0" [초] [가로x세로] [주소]
// 영상으로: ffmpeg -f concat -safe 0 -i <폴더>/<이름>/list.txt -vf fps=30,scale=1280:720 -c:v libx264 -crf 23 -pix_fmt yuv420p out.mp4
import { chromium } from '@playwright/test'; import { mkdirSync, writeFileSync } from 'node:fs';
const [out, name, query, sec = '12', size = '1920x1080', base = 'http://localhost:4175'] = process.argv.slice(2); const [w, h] = size.split('x').map(Number);
const dir = `${out}/${name}`; mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage(); p.on('pageerror', (e) => console.log('ERR', e.message));
await p.addInitScript(() => { const t = []; window.__ph = t; let last; const tick = () => { const x = document.documentElement?.dataset.phase; if (x !== last) t.push([Date.now(), (last = x)]); requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
const cdp = await p.context().newCDPSession(p); const frames = [];
cdp.on('Page.screencastFrame', async (f) => { frames.push([f.metadata.timestamp * 1000, f.data]); await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
await p.goto(`${base}/play/?${query}&cine=1&autostart=1&perfcheck=0`, { waitUntil: 'commit' });
await p.waitForFunction(() => document.documentElement.dataset.phase === 'intro', undefined, { timeout: 60000 });
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1, maxWidth: w, maxHeight: h });
await p.waitForTimeout(Number(sec) * 1000); await cdp.send('Page.stopScreencast'); const ph = await p.evaluate(() => window.__ph); await b.close();
const t0 = frames[0][0]; let list = ''; frames.forEach(([t, d], k) => { const f = `f${String(k).padStart(4, '0')}.jpg`; writeFileSync(`${dir}/${f}`, Buffer.from(d, 'base64')); const next = frames[k + 1]?.[0] ?? t + 33; list += `file '${f}'\nduration ${((next - t) / 1000).toFixed(4)}\n`; });
writeFileSync(`${dir}/list.txt`, list); writeFileSync(`${dir}/times.json`, JSON.stringify({ frames: frames.map(([t]) => Math.round(t - t0)), phases: ph.map(([t, x]) => [Math.round(t - t0), x]) }));
console.log(name, frames.length, '장', ((frames.at(-1)[0] - t0) / 1000).toFixed(1), '초', JSON.stringify(ph.map(([t, x]) => [Math.round(t - t0), x])));
