// 그림 몇 장의 같은 자리를 잘라 위아래로 맞댄다: 승인본과 지금을 원래 크기로 견주는 데 쓴다(찍은 그림은 2560 × 1440).
// 실행: node docs/plans/2026-12-25-canyon-track/crop.mjs <나올 그림.jpg> <배율> <그림>:<x>,<y>,<너비>,<높이> …
//   예: … crop.mjs /tmp/a.jpg 1 .shots/gate2/raw4/c-soil.jpg:900,250,1500,600 .shots/<새 폴더>/c-soil.jpg:900,250,1500,600
import sharp from 'sharp';

const [out, scale, ...list] = process.argv.slice(2);
const cuts = await Promise.all(list.map(async (s) => {
  const at = s.lastIndexOf(':');
  const [left, top, width, height] = s.slice(at + 1).split(',').map(Number);
  const [w, h] = [Math.round(width * +scale), Math.round(height * +scale)];
  return { w, h, input: await sharp(s.slice(0, at)).extract({ left, top, width, height }).resize(w, h, { kernel: 'nearest' }).toBuffer() };
}));
let y = 0;
const layers = cuts.map(({ input, h }) => {
  const top = y;
  y += h + 6;
  return { input, left: 0, top };
});
await sharp({ create: { width: Math.max(...cuts.map((c) => c.w)), height: y, channels: 3, background: '#fff' } }).composite(layers).jpeg({ quality: 92 }).toFile(out);
