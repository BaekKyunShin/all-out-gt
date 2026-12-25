// 게임 첫 로딩 화면의 자리 그림(index.html head의 `#boot-art` 바탕 — 문서 안에 넣은 작은 webp)을 로딩 사진에서 다시 만든다: node scripts/site/boot-lqip.mjs
// 크게 늘려 보이므로 줄인 뒤 흐리게 해서 압축 블록(계단·줄무늬)이 보이지 않게 한다.
// 로딩 사진은 랜딩 첫 화면의 세 장이다(누른 순간 떠 있던 사진 — data-boot-photo, 처음 값은 첫 장). 사진을 바꾸면 다시 돌린다.
// src/ui/bootLqip.test.ts가 사진과 닮았는지 본다.
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const HTML = 'index.html';
const PHOTOS = { 'sunset-lambo': ':root {', 'alpine-amg': ":root[data-boot-photo='alpine-amg'] {", 'feature-cars': ":root[data-boot-photo='feature-cars'] {" };
const URL_RE = /url\(data:image\/webp;base64,[A-Za-z0-9+/=]+\)/;

let html = readFileSync(HTML, 'utf8');
for (const [name, rule] of Object.entries(PHOTOS)) {
  const buf = await sharp(`public/site/${name}-960.webp`).resize(128, 72).blur(1.6).webp({ quality: 70 }).toBuffer();
  const at = html.indexOf(rule);
  const end = html.indexOf('}', at);
  if (at < 0 || !URL_RE.test(html.slice(at, end))) throw new Error(`${HTML}의 「${rule}」에 자리 그림(url(data:image/webp;base64,…))이 없다`);
  html = html.slice(0, at) + html.slice(at, end).replace(URL_RE, `url(data:image/webp;base64,${buf.toString('base64')})`) + html.slice(end);
  console.log(`${name} 자리 그림 ${buf.length}바이트(base64 ${buf.toString('base64').length}자)`);
}
writeFileSync(HTML, html);
