// 「달리는 뒷모습」 공유 이미지 10장: shots.json으로 찍은 장면(pose.mjs) + 로고(왼쪽 위) → 1200×630 JPG. 쓰는 것은 run-01(public/og-coast-sunset.jpg)
//   node docs/plans/2026-12-25-og-refresh/compose.mjs <장면 폴더> <결과 폴더> [run-01,run-02]
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
const [raw, out] = process.argv.slice(2).map((p) => resolve(p)); mkdirSync(out, { recursive: true });
const logo = `file://${resolve('.')}/public/assets/brand/logo.svg`;
// [결과, 장면, 필터, 왼쪽 위 그늘 색, 그늘 세기, 확대, 가로·세로 밀기(px)]
const L = [
  ['run-01', 'r-coast-sunset', 'contrast(1.1) saturate(1.22)', '10,8,10', 0.74, 1.05, -26, -14],
  ['run-02', 'r-alps-sunset', 'contrast(1.1) saturate(1.22) brightness(1.06)', '10,12,20', 0.62, 1.03, -18, -10],
  ['run-03', 'r-coast-rain', 'contrast(1.18) saturate(1.3)', '14,10,10', 0.74, 1.03, -18, -8],
  ['run-04', 'r-alps-peak2', 'contrast(1.1) saturate(1.2) brightness(1.06)', '16,10,8', 0.72, 1.03, -18, -8],
  ['run-05', 'r-city-rain2', 'contrast(1.2) saturate(1.28) brightness(.94)', '6,6,14', 0.72, 1.03, -18, -8],
  ['run-06', 'r-alps-snow2', 'contrast(1.16) saturate(1.3)', '14,20,30', 0.72, 1.02, -12, -6],
  ['run-07', 'r-coast-night', 'contrast(1.16) saturate(1.3) brightness(.96)', '4,8,14', 0.7, 1.03, -18, -8],
  ['run-08', 'r-alps-day', 'contrast(1.12) saturate(1.24)', '8,16,32', 0.74, 1.03, -18, -8],
  ['run-09', 'r-city-sunset2', 'contrast(1.12) saturate(1.25) brightness(1.04)', '10,8,10', 0.76, 1.03, -18, -8],
  ['run-10', 'r-coast-day', 'contrast(1.12) saturate(1.28)', '8,16,32', 0.74, 1.03, -18, -8],
];
const only = process.argv[4]?.split(',');
const br = await chromium.launch(); const pg = await br.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 });
for (const [name, src, filter, ink, a, k, dx, dy] of L) {
  if (only && !only.includes(name)) continue;
  const html = `<div style="position:absolute;left:${dx}px;top:${dy}px;width:${1200 * k}px;height:${630 * k}px;background:url(file://${raw}/${src}.jpg) center/100% 100%;filter:${filter}"></div>`
    + `<div style="position:absolute;inset:0;background:radial-gradient(640px 330px at 170px 60px,rgba(${ink},${a}) 0,rgba(${ink},${a * 0.72}) 42%,rgba(${ink},0) 100%),radial-gradient(92% 104% at 56% 54%,rgba(0,0,0,0) 62%,rgba(5,5,8,.46) 100%)"></div>`
    + `<img src="${logo}" style="position:absolute;left:50px;top:48px;width:390px;filter:drop-shadow(0 3px 16px rgba(0,0,0,.5))">`;
  const f = join(out, `${name}.html`); writeFileSync(f, `<!doctype html><meta charset="utf-8"><style>*{margin:0}body{width:1200px;height:630px;overflow:hidden;position:relative;background:#000}</style>${html}`);
  await pg.goto(`file://${f}`, { waitUntil: 'networkidle' });
  await sharp(await pg.screenshot()).resize(1200, 630, { kernel: 'lanczos3' }).jpeg({ quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4' }).toFile(join(out, `${name}.jpg`));
}
await br.close();
