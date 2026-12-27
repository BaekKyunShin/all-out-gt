// 여러 그림을 한 장에 늘어놓는다(이름을 위에 적는다). 한눈에 훑어보는 용도 — 견주기는 crop.mjs로 원래 크기에서 한다.
// 실행: node docs/plans/2026-12-25-canyon-track/sheet.mjs <나올 그림.jpg> <열 수> <한 칸 너비> <한 칸 높이> <그림>[::이름] …
import sharp from 'sharp';

const [out, cols, W, H, ...files] = process.argv.slice(2);
const [c, w, h] = [+cols, +W, +H];
const tiles = await Promise.all(files.map(async (f, i) => {
  const [path, label] = f.split('::');
  const name = Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="20" fill="black" fill-opacity=".55"/><text x="6" y="15" font-size="13" font-family="Helvetica" fill="white">${label ?? path.split('/').at(-1)}</text></svg>`);
  return { left: (i % c) * w, top: Math.floor(i / c) * h, input: await sharp(path).resize(w, h, { fit: 'cover' }).composite([{ input: name }]).toBuffer() };
}));
await sharp({ create: { width: w * c, height: h * Math.ceil(files.length / c), channels: 3, background: '#000' } }).composite(tiles).jpeg({ quality: 88 }).toFile(out);
