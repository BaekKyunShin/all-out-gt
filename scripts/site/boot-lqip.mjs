// 게임 첫 로딩 화면의 자리 그림(index.html head의 `#boot-art` 바탕 — 문서 안에 넣은 작은 webp)을 로딩 사진에서 다시 만든다: node scripts/site/boot-lqip.mjs
// 크게 늘려 보이므로 줄인 뒤 흐리게 해서 압축 블록(계단·줄무늬)이 보이지 않게 한다.
// 로딩 사진(public/site/sunset-lambo-*.webp — 랜딩 첫 장)을 바꾸면 다시 돌린다. src/ui/bootLqip.test.ts가 사진과 닮았는지 본다.
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const SRC = 'public/site/sunset-lambo-960.webp';
const HTML = 'index.html';
const URL_RE = /url\(data:image\/webp;base64,[A-Za-z0-9+/=]+\)/;

const buf = await sharp(SRC).resize(128, 72).blur(1.6).webp({ quality: 70 }).toBuffer();
const html = readFileSync(HTML, 'utf8');
if (!URL_RE.test(html)) throw new Error(`${HTML}에 자리 그림(url(data:image/webp;base64,…))이 없다`);
writeFileSync(HTML, html.replace(URL_RE, `url(data:image/webp;base64,${buf.toString('base64')})`));
console.log(`자리 그림 ${buf.length}바이트(base64 ${buf.toString('base64').length}자)`);
