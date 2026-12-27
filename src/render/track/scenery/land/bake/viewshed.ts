import { makeRaster, type Raster } from './raster.ts';

export interface Eye {
  x: number;
  y: number;
  z: number;
}

export interface ViewOptions {
  /** 한 바퀴를 몇 방향으로 훑을지. */
  azimuths: number;
  /** 재는 거리(m). */
  near: number;
  far: number;
  /** 화면 한 픽셀의 각도(라디안). */
  pixel: number;
  /** 이 방위(라디안, +z에서 +x 쪽으로) 둘레 half만 본다(없으면 한 바퀴). */
  arc?: { az: number; half: number };
}

export interface Viewshed {
  /** 화면 한 픽셀이 덮는 길이(m) — 여러 눈 가운데 가장 촘촘한 값. 안 보이면 무한대. */
  need: Raster;
  /** 차지하는 화면 넓이(픽셀², 모든 눈의 합). */
  share: Raster;
}

/** 눈마다 방위를 훑으며 지금까지의 최대 앙각을 넘는 땅만 보이는 것으로 센다. */
export function viewshed(h: Raster, eyes: readonly Eye[], o: ViewOptions): Viewshed {
  const need = makeRaster(h.w, h.h, h.step, h.x0, h.z0);
  need.data.fill(Infinity);
  const share = makeRaster(h.w, h.h, h.step, h.x0, h.z0);
  const dAz = (2 * Math.PI) / o.azimuths;
  const H = h.data;
  const { w } = h;
  for (const e of eyes) {
    const u0 = (e.x - h.x0) / h.step;
    const v0 = (e.z - h.z0) / h.step;
    for (let a = 0; a < o.azimuths; a++) {
      if (o.arc && Math.cos(a * dAz - o.arc.az) < Math.cos(o.arc.half)) continue;
      const sx = Math.sin(a * dAz) / h.step;
      const sz = Math.cos(a * dAz) / h.step;
      let top = -Infinity;
      let topAngle = 0;
      for (let d = o.near; d < o.far; d += Math.max(h.step * 0.75, d * 0.0015)) {
        const u = u0 + sx * d;
        const v = v0 + sz * d;
        if (u < 0 || v < 0 || u >= w - 1 || v >= h.h - 1) break;
        const i = u | 0;
        const j = v | 0;
        const f = u - i;
        const g = v - j;
        const k = j * w + i;
        const y = (H[k]! * (1 - f) + H[k + 1]! * f) * (1 - g) + (H[k + w]! * (1 - f) + H[k + w + 1]! * f) * g;
        const t = (y - e.y) / d;
        if (t <= top) continue;
        const angle = Math.atan(t);
        const cell = (g < 0.5 ? k : k + w) + (f < 0.5 ? 0 : 1);
        if (top > -Infinity) share.data[cell]! += ((angle - topAngle) / o.pixel) * (dAz / o.pixel);
        top = t;
        topAngle = angle;
        const size = Math.hypot(d, y - e.y) * o.pixel;
        if (size < need.data[cell]!) need.data[cell] = size;
      }
    }
  }
  return { need, share };
}

/** seen에 보이던 칸은 그대로, 새 눈(more)에만 보이는 칸은 coarse배 성기게 더한다. */
export function behind(seen: Raster, more: Raster, coarse: number): Raster {
  const data = Float32Array.from(seen.data, (v, k) => (v < Infinity ? v : more.data[k]! * coarse));
  return makeRaster(seen.w, seen.h, seen.step, seen.x0, seen.z0, 1, data);
}

/** 칸마다 둘레 cells칸(정사각)의 가장 작은 값 — 훑는 선 사이로 빠진 칸과 보이는 땅의 가장자리를 메운다. */
export function spread(r: Raster, cells: number): Raster {
  const { w, h } = r;
  const pass = (src: Float32Array, stride: number, count: number, lines: number, lineStride: number): Float32Array => {
    const out = new Float32Array(src.length);
    for (let l = 0; l < lines; l++) {
      const base = l * lineStride;
      for (let i = 0; i < count; i++) {
        let m = Infinity;
        for (let q = Math.max(0, i - cells); q <= Math.min(count - 1, i + cells); q++) {
          const v = src[base + q * stride]!;
          if (v < m) m = v;
        }
        out[base + i * stride] = m;
      }
    }
    return out;
  };
  const data = pass(pass(r.data as Float32Array, 1, w, h, w), w, h, w, 1);
  return makeRaster(w, h, r.step, r.x0, r.z0, 1, data);
}
