// 실제 지형 굽기의 중간 파일: 월드 좌표 격자(Raster)를 .f32/.u8/.u16 + .json으로 두고, 일꾼 스레드와는 SharedArrayBuffer로 나눠 쓴다. 폴더는 부르는 쪽(alps · canyon)이 정한다.
import { closeSync, openSync, readFileSync, readSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';

const TYPES = { f32: Float32Array, u8: Uint8Array, u16: Uint16Array };
const typeOf = (data) => Object.keys(TYPES).find((t) => data instanceof TYPES[t]);

/** 다른 스레드와 같이 읽는 빈 격자. x0·z0은 첫 칸의 가운데. */
export function sharedRaster(w, h, step, x0, z0, ch = 1, type = 'f32') {
  const Data = TYPES[type];
  return { w, h, ch, step, x0, z0, data: new Data(new SharedArrayBuffer(w * h * ch * Data.BYTES_PER_ELEMENT)) };
}

/** dir 폴더에 이름으로 두고 꺼내는 짝. */
export function store(dir) {
  return {
    saveRaster(name, r) {
      const type = typeOf(r.data);
      const { data, ...meta } = r;
      const fd = openSync(join(dir, `${name}.${type}`), 'w');
      const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      for (let p = 0; p < bytes.length; p += 1 << 30) writeSync(fd, bytes, p, Math.min(1 << 30, bytes.length - p));
      closeSync(fd);
      writeFileSync(join(dir, `${name}.json`), JSON.stringify({ ...meta, type }));
    },
    loadRaster(name) {
      const { type, ...m } = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'));
      const r = sharedRaster(m.w, m.h, m.step, m.x0, m.z0, m.ch, type);
      const bytes = new Uint8Array(r.data.buffer);
      const fd = openSync(join(dir, `${name}.${type}`), 'r');
      for (let p = 0; p < bytes.length; ) p += readSync(fd, bytes, p, Math.min(1 << 30, bytes.length - p), p);
      closeSync(fd);
      return r;
    },
  };
}
