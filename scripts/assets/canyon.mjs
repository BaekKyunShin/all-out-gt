// 레드 캐니언 서킷의 땅과 절벽을 실제 지형에서 굽는다 → public/assets/canyon/ + src/data/canyonMeta.json. 설계: docs/plans/2026-12-25-canyon-track-design.md 4절.
// 원본(USGS·USDA·위키미디어·Poly Haven)과 중간 결과는 .assets-cache/canyon/에만 둔다. 계산은 src/render/track/scenery/canyon/bake/*.ts(단위 시험), 여기는 파일을 읽고 쓰고 일꾼에게 나눠 준다.
// 실행: node scripts/assets/canyon.mjs <단계…>   처음부터: 아래 STAGES 차례 그대로(중간 결과가 남아 있으면 바꾼 단계부터만)
// fetch는 지형 · 항공사진 · 레이저 점만 받는다. 절벽 사진과 재질 스캔은 손으로 받아 .assets-cache/canyon/에 둔다(canyon/photos.mjs 첫 주석).
import { brush } from './canyon/brush.mjs';
import { credits } from './canyon/credits.mjs';
import { detail } from './canyon/detail.mjs';
import { land, ring } from './canyon/far.mjs';
import { fetchAll } from './canyon/fetch.mjs';
import { grade } from './canyon/grade.mjs';
import { soil, soilFar } from './canyon/ground.mjs';
import { mesh } from './canyon/mesh.mjs';
import { paint, unwrap } from './canyon/paint.mjs';
import { plants, plantsFar } from './canyon/plants.mjs';
import { rocks } from './canyon/rocks.mjs';
import { skyline } from './canyon/skyline.mjs';
import { surface } from './canyon/surface.mjs';
import { write } from './canyon/write.mjs';

const STAGES = {
  fetch: fetchAll,
  surface,
  grade,
  mesh,
  land,
  ring,
  soil,
  soilFar,
  unwrap,
  paint,
  detail,
  brush,
  plants,
  plantsFar,
  rocks,
  skyline,
  write,
  credits,
};

const wanted = process.argv.slice(2);
if (wanted.length === 0 || wanted.some((s) => !(s in STAGES))) {
  console.error(`단계를 고른다: ${Object.keys(STAGES).join(' ')}`);
  process.exit(1);
}
for (const s of wanted) {
  const t0 = Date.now();
  await STAGES[s]();
  console.log(`[${s}] ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
