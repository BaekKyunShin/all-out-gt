// 노면·벽 실사 텍스처(Poly Haven, CC0) → public/assets/textures/<key>_{color,normal,orm}.jpg
// 실행: node scripts/assets/textures.mjs [키...]   (키를 주면 그것만 다시 만든다, 예: node scripts/assets/textures.mjs paving)
import { join } from 'node:path';
import sharp from 'sharp';
import { CACHE, DELIVERY_Q, OUT, addCredit, download, ensureDir, jpegOut, polyHavenAuthors } from './lib.mjs';

/** 게임 키 → Poly Haven 텍스처, 결과 크기(px), 색 화질(없으면 DELIVERY_Q.color). */
const TEXTURES = [
  { key: 'asphalt', id: 'asphalt_02', size: 2048, colorQ: DELIVERY_Q.asphaltColor },
  { key: 'concrete', id: 'concrete_wall_008', size: 1024 },
  { key: 'curb', id: 'concrete_pavement', size: 1024 },
  // 도시 보도·해안 산책로 포장(45cm 안팎 화강암풍 판석, 한 장 1.8m).
  { key: 'paving', id: 'concrete_pavement_02', size: 1024 },
];
const only = process.argv.slice(2);

const dir = ensureDir(join(OUT, 'textures'));
for (const t of TEXTURES.filter((t) => only.length === 0 || only.includes(t.key))) {
  const files = await (await fetch(`https://api.polyhaven.com/files/${t.id}`)).json();
  const get = async (map) => {
    const info = files[map]?.['2k']?.jpg;
    if (!info) return null;
    return download(info.url, join(CACHE, 'polyhaven', 'tex', t.id, `${map}.jpg`));
  };
  const base = join(dir, t.key);
  await sharp(await get('Diffuse')).resize(t.size, t.size).jpeg(jpegOut(t.colorQ ?? DELIVERY_Q.color)).toFile(`${base}_color.jpg`);
  await sharp(await get('nor_gl')).resize(t.size, t.size).jpeg(jpegOut(DELIVERY_Q.normal)).toFile(`${base}_normal.jpg`);
  // arm = AO·거칠기·금속성(glTF ORM과 같은 채널 순서)
  await sharp(await get('arm')).resize(t.size, t.size).jpeg(jpegOut(DELIVERY_Q.orm)).toFile(`${base}_orm.jpg`);
  addCredit({ key: `texture-${t.id}`, title: t.id, authors: await polyHavenAuthors(t.id), source: `https://polyhaven.com/a/${t.id}`, license: 'CC0' });
  console.log(t.key, t.id);
}
