// 코너 표지판의 반사지 재질(ambientCG, CC0 — 도로 표지에 쓰는 벌집 무늬 반사지) → 게임용 두 장. 실행: node scripts/assets/signs.mjs
//  - sheet: 깨끗한 반사지(Sign027A)의 노멀 x·y와 거칠기를 R·G·B에 담는다(512, 한 장이 가로세로 0.3m).
//  - grime: 때 탄 반사지(Sign027B)의 색에서 벌집 무늬를 지우고 얼룩만 남긴 회색조(512). 큰 배율로 깔아도 벌집이 커 보이지 않는다.
//  - 결과: public/assets/signs/{sheet,grime}.jpg, 출처는 credits.json(게임 크레딧 화면).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { CACHE, DELIVERY_Q, OUT, addCredit, download, ensureDir, jpegOut } from './lib.mjs';

const SIZE = 512;
const out = ensureDir(join(OUT, 'signs'));

async function maps(id) {
  const dir = join(CACHE, 'ambientcg', id);
  const file = (map) => join(dir, `${id}_1K-JPG_${map}.jpg`);
  if (!existsSync(file('Color'))) {
    const zip = await download(`https://ambientcg.com/get?file=${id}_1K-JPG.zip`, join(CACHE, 'ambientcg', `${id}_1K.zip`));
    ensureDir(dir);
    execFileSync('unzip', ['-oq', zip, '-d', dir]);
  }
  addCredit({ key: `prop-${id}`, title: id, authors: ['ambientCG (Lennart Demes)'], source: `https://ambientcg.com/a/${id}`, license: 'CC0' });
  return file;
}

const channel = (file, c) => sharp(file).resize(SIZE, SIZE, { kernel: 'lanczos3' }).toColourspace('srgb').removeAlpha().extractChannel(c).raw().toBuffer();

const clean = await maps('Sign027A');
const [nx, ny, rough] = await Promise.all([channel(clean('NormalGL'), 0), channel(clean('NormalGL'), 1), sharp(clean('Roughness')).resize(SIZE, SIZE, { kernel: 'lanczos3' }).greyscale().raw().toBuffer()]);
const rgb = Buffer.alloc(SIZE * SIZE * 3);
for (let i = 0; i < SIZE * SIZE; i++) rgb.set([nx[i], ny[i], rough[i]], i * 3);
// 세 채널이 서로 상관없는 값이라 색을 솎지 않는다(4:4:4).
const a = await sharp(rgb, { raw: { width: SIZE, height: SIZE, channels: 3 } }).jpeg(jpegOut(DELIVERY_Q.normal, '4:4:4')).toFile(join(out, 'sheet.jpg'));

const dirty = await maps('Sign027B');
const b = await sharp(dirty('Color')).greyscale().median(9).blur(5).resize(SIZE, SIZE).normalise().jpeg(jpegOut(DELIVERY_Q.color)).toFile(join(out, 'grime.jpg'));
console.log(`sheet ${(a.size / 1024).toFixed(0)}KB, grime ${(b.size / 1024).toFixed(0)}KB`);
