// 붉은 협곡의 원본 받기: USGS 3DEP 지형 · USDA NAIP 항공사진(내셔널 맵 이미지 서버, 열쇠 없음) · 레이저 점(ept.mjs). 모두 퍼블릭 도메인이고 .assets-cache/canyon/에만 둔다.
//   서버는 한 번에 큰 그림을 내주지 못하고(3600²은 500 오류) 붐비면 504를 준다 → 1000칸씩, 셋씩만, 끈질기게 묻는다. 받은 칸은 남으므로 끊겨도 이어진다.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { toEast } from '../../../src/render/track/scenery/canyon/bake/geo.ts';
import { sharedRaster } from '../land/store.mjs';
import { points } from './ept.mjs';
import { DEM, DIR, NAIP, POINTS } from './plan.mjs';

sharp.cache(false);
const TILE = 1000;
const SERVICE = {
  dem: 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage',
  naip: 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage',
};

async function ask(url) {
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      const type = r.headers.get('content-type') ?? '';
      if (!r.ok || !type.startsWith('image')) throw new Error(`${r.status} ${type}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (k === 14) throw new Error(`${e.message}: ${url}`);
      await new Promise((ok) => setTimeout(ok, Math.min(20_000, 2000 * (k + 1))));
    }
  }
}

/** box를 step(m)칸 격자로 나눠 받아 합친다. 첫 칸의 **가운데**가 box의 x0·z0 + step/2다. */
async function mosaic(kind, name, { x0, z0, w, h, step }) {
  const dir = join(DIR, kind, name);
  mkdirSync(dir, { recursive: true });
  const ch = kind === 'naip' ? 4 : 1;
  const out = sharedRaster(w, h, step, x0 + step / 2, z0 + step / 2, ch, kind === 'naip' ? 'u8' : 'f32');
  const jobs = [];
  for (let j = 0; j < h; j += TILE) for (let i = 0; i < w; i += TILE) jobs.push([i, j]);
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < jobs.length) {
      const [i, j] = jobs[next++];
      const tw = Math.min(TILE, w - i);
      const th = Math.min(TILE, h - j);
      const file = join(dir, `${i}_${j}.${kind === 'naip' ? 'png' : 'tif'}`);
      if (!existsSync(file)) {
        const [e0, n1] = toEast(x0 + i * step, z0 + j * step);
        const q = new URLSearchParams({ bbox: [e0, n1 - th * step, e0 + tw * step, n1].join(), bboxSR: '26912', imageSR: '26912', size: `${tw},${th}`, f: 'image', interpolation: 'RSP_BilinearInterpolation', ...(kind === 'naip' ? { format: 'png32', bandIds: '0,1,2,3' } : { format: 'tiff', pixelType: 'F32' }) });
        writeFileSync(file, await ask(`${SERVICE[kind]}?${q}`));
      }
      const img = sharp(file, { limitInputPixels: false });
      const { data, info } = await (kind === 'naip' ? img.raw() : img.extractChannel(0).raw({ depth: 'float' })).toBuffer({ resolveWithObject: true });
      const px = kind === 'naip' ? data : new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
      if (info.width !== tw || info.height !== th || info.channels !== ch) throw new Error(`${file}: ${info.width}×${info.height}×${info.channels}`);
      for (let r = 0; r < th; r++) out.data.set(px.subarray(r * tw * ch, (r + 1) * tw * ch), ((j + r) * w + i) * ch);
    }
  }));
  return out;
}

export const dem = (name) => mosaic('dem', name, DEM[name]);
export const naip = (name) => mosaic('naip', name, NAIP[name]);

export async function fetchAll() {
  for (const name of Object.keys(DEM)) await dem(name);
  for (const name of Object.keys(NAIP)) await naip(name);
  for (const [name, { box, depth }] of Object.entries(POINTS)) await points(name, box, depth);
}
