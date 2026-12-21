// 커밋된 텍스처를 생성 스크립트와 같은 배포 화질(lib.mjs DELIVERY_Q)로 다시 굽는다 — 원본 캐시(.assets-cache)가 없을 때용.
// 원본에서 다시 만들면(textures·facades·trees.mjs) 같은 설정이 바로 들어가므로 이 단계는 필요 없다. 원본이 있으면 그쪽이 낫다
// (이 단계는 이미 JPEG·WebP인 파일을 한 번 더 굽는 것이라 손실이 한 번 더 생긴다).
// 10% 넘게 줄어들 때만 덮어쓴다 → 이미 배포 화질인 파일은 건드리지 않아 두 번 돌려도 거듭 깎이지 않는다.
// 관중·나무 법선(crowd_normal·trees_normal)은 B 채널에 다른 값(윗옷 표시·잎덩이 차폐)이 있어 다시 구우면 크게 어긋나 넣지 않는다.
// 실행: node scripts/assets/recompress.mjs [--dry]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { DELIVERY_Q, OUT, jpegOut } from './lib.mjs';

const KEEP_BELOW = 0.9;
const dry = process.argv.includes('--dry');

/** 파일(public/assets 기준) → sharp 인코딩. */
const JOBS = [
  ['textures/asphalt_color.jpg', (s) => s.jpeg(jpegOut(DELIVERY_Q.asphaltColor))],
  ...['asphalt', 'paving', 'curb', 'concrete'].flatMap((k) => [
    [`textures/${k}_normal.jpg`, (s) => s.jpeg(jpegOut(DELIVERY_Q.normal))],
    [`textures/${k}_orm.jpg`, (s) => s.jpeg(jpegOut(DELIVERY_Q.orm))],
  ]),
  ...['brick', 'glass', 'office', 'pillar', 'stone'].flatMap((k) => [
    [`facades/${k}_normal.jpg`, (s) => s.jpeg(jpegOut(DELIVERY_Q.normal))],
    [`facades/${k}_orm.jpg`, (s) => s.jpeg(jpegOut(DELIVERY_Q.orm))],
  ]),
  ['trees/trees_color.webp', (s) => s.webp({ quality: DELIVERY_Q.treesColor, alphaQuality: 100, smartSubsample: true, effort: 6 })],
];

let before = 0;
let after = 0;
for (const [rel, encode] of JOBS) {
  const file = join(OUT, rel);
  const src = readFileSync(file);
  const out = await encode(sharp(src)).toBuffer();
  const take = out.length <= src.length * KEEP_BELOW;
  before += src.length;
  after += take ? out.length : src.length;
  console.log(`${take ? '바꿈' : '그대로'} ${rel} ${(src.length / 1024).toFixed(0)} → ${(out.length / 1024).toFixed(0)} KB`);
  if (take && !dry) writeFileSync(file, out);
}
console.log(`합계 ${(before / 1048576).toFixed(2)} → ${(after / 1048576).toFixed(2)} MB${dry ? ' (--dry: 쓰지 않음)' : ''}`);
