/**
 * 실제 지형을 굽는 스크립트(scripts/assets/alps.mjs · canyon.mjs) 공용: 월드 좌표에 놓인 격자 자료. 게임 코드는 이 폴더를 쓰지 않는다.
 * 굽는 파일끼리만 `.ts`를 붙여 가져온다(Node가 그대로 불러오도록).
 */
export interface Raster {
  w: number;
  h: number;
  /** 한 칸의 값 수(높이 1, 색 3). */
  ch: number;
  /** 첫 칸 **가운데**의 월드 좌표(+x 동, +z 남)와 칸 간격(m). */
  x0: number;
  z0: number;
  step: number;
  data: Float32Array | Uint8Array;
}

export function makeRaster(w: number, h: number, step: number, x0: number, z0: number, ch = 1, data: Raster['data'] = new Float32Array(w * h * ch)): Raster {
  return { w, h, ch, x0, z0, step, data };
}

/** 두 방향 직선 보간. 밖은 가장자리 값. */
export function sample(r: Raster, x: number, z: number, c = 0): number {
  let u = (x - r.x0) / r.step;
  let v = (z - r.z0) / r.step;
  u = u < 0 ? 0 : u > r.w - 1 ? r.w - 1 : u;
  v = v < 0 ? 0 : v > r.h - 1 ? r.h - 1 : v;
  const i = Math.min(Math.floor(u), r.w - 2);
  const j = Math.min(Math.floor(v), r.h - 2);
  const f = u - i;
  const g = v - j;
  const { ch, data } = r;
  const k = (j * r.w + i) * ch + c;
  const row = r.w * ch;
  return (data[k]! * (1 - f) + data[k + ch]! * f) * (1 - g) + (data[k + row]! * (1 - f) + data[k + row + ch]! * f) * g;
}

/** 가운데가 (x, z)이고 한 변이 size(m)인 칸에 든 값 가운데 가장 큰 것. 칸이 격자 밖에 걸치면 없다. */
export function peakIn(r: Raster, x: number, z: number, size: number): number | undefined {
  const n = Math.round(size / r.step);
  const i = Math.round((x - size / 2 - r.x0) / r.step + 0.5);
  const j = Math.round((z - size / 2 - r.z0) / r.step + 0.5);
  if (i < 0 || j < 0 || i + n > r.w || j + n > r.h) return undefined;
  let v = -Infinity;
  for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) v = Math.max(v, r.data[(j + b) * r.w + i + a]!);
  return v;
}

/** 가운데 차분 기울기 [∂h/∂x, ∂h/∂z], e = 떨어진 거리(m). */
export function slopeAt(r: Raster, x: number, z: number, e: number): [number, number] {
  return [(sample(r, x + e, z) - sample(r, x - e, z)) / (2 * e), (sample(r, x, z + e) - sample(r, x, z - e)) / (2 * e)];
}

/** 절반 크기(2 × 2 평균). 새 칸의 가운데는 넷의 가운데다. */
export function halve(r: Raster): Raster {
  const w = r.w >> 1;
  const h = r.h >> 1;
  const { ch } = r;
  const Data = r.data instanceof Uint8Array ? Uint8Array : Float32Array;
  const out = makeRaster(w, h, r.step * 2, r.x0 + r.step / 2, r.z0 + r.step / 2, ch, new Data(w * h * ch));
  const round = r.data instanceof Uint8Array ? 0.5 : 0;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      for (let c = 0; c < ch; c++) {
        const a = (j * 2 * r.w + i * 2) * ch + c;
        const b = a + r.w * ch;
        out.data[(j * w + i) * ch + c] = (r.data[a]! + r.data[a + ch]! + r.data[b]! + r.data[b + ch]!) / 4 + round;
      }
    }
  }
  return out;
}
