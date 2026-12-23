// 알프스 굽기의 중간 파일(.assets-cache/alps/work): 월드 좌표 격자(Raster)를 .f32/.u8 + .json으로 두고, 일꾼 스레드와는 SharedArrayBuffer로 나눠 쓴다.
import { closeSync, openSync, readFileSync, readSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { toWorld } from '../../../src/render/track/scenery/alpine/bake/raster.ts';
import { AREA, DIR, files } from './fetch.mjs';

sharp.cache(false);
export const WORK = join(DIR, 'work');
const TYPES = { f32: Float32Array, u8: Uint8Array };

/** 다른 스레드와 같이 읽는 빈 격자. */
export function sharedRaster(w, h, step, x0, z0, ch = 1, type = 'f32') {
  const Data = TYPES[type];
  return { w, h, ch, step, x0, z0, data: new Data(new SharedArrayBuffer(w * h * ch * Data.BYTES_PER_ELEMENT)) };
}

export function saveRaster(name, r) {
  const type = r.data instanceof Uint8Array ? 'u8' : 'f32';
  const { data, ...meta } = r;
  const fd = openSync(join(WORK, `${name}.${type}`), 'w');
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  for (let p = 0; p < bytes.length; p += 1 << 30) writeSync(fd, bytes, p, Math.min(1 << 30, bytes.length - p));
  closeSync(fd);
  writeFileSync(join(WORK, `${name}.json`), JSON.stringify({ ...meta, type }));
}

export function loadRaster(name) {
  const { type, ...m } = JSON.parse(readFileSync(join(WORK, `${name}.json`), 'utf8'));
  const r = sharedRaster(m.w, m.h, m.step, m.x0, m.z0, m.ch, type);
  const bytes = new Uint8Array(r.data.buffer);
  const fd = openSync(join(WORK, `${name}.${type}`), 'r');
  for (let p = 0; p < bytes.length; ) p += readSync(fd, bytes, p, Math.min(1 << 30, bytes.length - p), p);
  closeSync(fd);
  return r;
}

/** 1km 칸 하나(높이 tif 또는 사진)를 월드 격자로. scale: 사진을 n분의 1로 줄여 읽기. */
export async function readTile(file, tile, scale = 1) {
  const [e, n] = tile.split('_').map(Number);
  const img = sharp(file, { limitInputPixels: false });
  const meta = await img.metadata();
  const isHeight = meta.depth === 'float';
  const size = Math.round(meta.width / scale);
  // 회색 한 채널 tif를 sharp가 세 채널로 부풀린다 → 첫 채널만.
  const one = isHeight ? img.extractChannel(0) : img;
  const pipe = scale === 1 ? one : one.resize(size, size, { kernel: 'cubic' });
  const { data, info } = isHeight
    ? await pipe.raw({ depth: 'float' }).toBuffer({ resolveWithObject: true })
    : await pipe.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const step = 1000 / info.width;
  const [x, z] = toWorld(e * 1000, (n + 1) * 1000);
  const arr = isHeight ? new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return { w: info.width, h: info.height, ch: info.channels, step, x0: x + step / 2, z0: z + step / 2, data: arr };
}

/** 산 전체 높이 2m 한 장(해발 − 1240m). */
export async function mosaicHeight() {
  const cols = AREA.e1 - AREA.e0 + 1;
  const rows = AREA.n1 - AREA.n0 + 1;
  const [x, z] = toWorld(AREA.e0 * 1000, (AREA.n1 + 1) * 1000);
  const r = sharedRaster(cols * 500, rows * 500, 2, x + 1, z + 1);
  const jobs = [];
  for (let e = AREA.e0; e <= AREA.e1; e++) for (let n = AREA.n0; n <= AREA.n1; n++) jobs.push([e, n]);
  await Promise.all(jobs.map(async ([e, n]) => {
    const t = await readTile(files.h2(`${e}_${n}`), `${e}_${n}`);
    if (t.w !== 500) throw new Error(`${e}_${n}: ${t.w}칸`);
    const c = (e - AREA.e0) * 500;
    const row = (AREA.n1 - n) * 500;
    for (let j = 0; j < 500; j++) for (let i = 0; i < 500; i++) r.data[(row + j) * r.w + c + i] = t.data[j * 500 + i] - 1240;
  }));
  return r;
}
