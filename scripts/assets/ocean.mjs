// 바다 수면 텍스처 굽기(자체 제작, 내려받기 없음): 바다 스펙트럼 FFT 법선맵 + 셀룰러 물거품 무늬. 계산은 src/render/water/oceanBake.ts.
// → public/assets/water/ocean_normal.jpg (1024², 이음매 없음, RGB = 법선·0.5+0.5, 탄젠트 공간 +Z 위, OpenGL 방식 +Y = 이미지 위쪽, 바람 = +u;
//   JPEG 90·4:4:4 — PNG 1.1MB → 약 0.26MB, 법선 평균 오차 1° 안팎. 2026-12-20 다시 압축)
//   public/assets/water/ocean_foam.png   (512², 이음매 없음, 회색조 거품 두께 — 재질에서 문턱으로 잘라 쓴다)
// 실행: node scripts/assets/ocean.mjs   (자체 제작물이라 credits.json 항목은 없다. 시드·옵션이 같으면 결과도 같다)
import { statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { NORMAL_BAKE_DEFAULTS, bakeFoam, bakeNormalMap, seamRatio } from '../../src/render/water/oceanBake.ts';
import { OUT, ensureDir, jpegOut } from './lib.mjs';

const DIR = ensureDir(join(OUT, 'water'));
const FOAM_SIZE = 512;
const FOAM_SEED = 3;

/** 타일 경계가 안쪽 이웃보다 튀면(이음매) 멈춘다. */
function checkSeam(name, data, size, channels, list) {
  for (const ch of list) {
    const r = seamRatio(data, size, channels, ch);
    console.log(`  이음매 지표 ${name}[${ch}] = ${r.toFixed(3)} (1.2 미만이면 통과)`);
    if (!(r < 1.2)) {
      console.error(`이음매 검사 실패: ${name} 채널 ${ch}`);
      process.exit(1);
    }
  }
}

async function save(file, data, size, channels) {
  const img = sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width: size, height: size, channels } });
  await (file.endsWith('.jpg') ? img.jpeg(jpegOut(90, '4:4:4')) : img.png({ compressionLevel: 9, adaptiveFiltering: true })).toFile(file);
  console.log(`  → ${file} (${(statSync(file).size / 1024).toFixed(0)} KB)`);
}

let t0 = performance.now();
const o = NORMAL_BAKE_DEFAULTS;
console.log(`법선맵 ${o.size}² (봉우리 ${o.peak}, 잘림 ${o.cutoff}, 바람 강조 ${o.directional}, 기울기 RMS ${o.slopeRms})`);
const normal = bakeNormalMap(o);
console.log(`  계산 ${(performance.now() - t0).toFixed(0)} ms`);
checkSeam('normal', normal, o.size, 3, [0, 1]);
await save(join(DIR, 'ocean_normal.jpg'), normal, o.size, 3);

t0 = performance.now();
console.log(`물거품 ${FOAM_SIZE}² (시드 ${FOAM_SEED})`);
const foam = bakeFoam(FOAM_SIZE, FOAM_SEED);
console.log(`  계산 ${(performance.now() - t0).toFixed(0)} ms`);
checkSeam('foam', foam, FOAM_SIZE, 1, [0]);
await save(join(DIR, 'ocean_foam.png'), foam, FOAM_SIZE, 1);
