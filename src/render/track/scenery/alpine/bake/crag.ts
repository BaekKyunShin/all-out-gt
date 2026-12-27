import type { Carved } from '../../land/bake/carve.ts';

/** 바위 벽 스캔의 높낮이(0~1, 정사각, 이어 붙는 그림). */
export interface Scan {
  n: number;
  data: Float32Array;
}

/** 세계 자리와 벽이 보는 쪽(nx·nz, 수평)에서 앞으로 나온 정도(m, 평균 0). */
export type Relief = (x: number, y: number, z: number, nx: number, nz: number) => number;

/**
 * 결 텍스처와 같은 자리·같은 크기로 읽는다(ground.ts의 0.033·0.13) → 그림의 금과 입체의 금이 겹친다.
 * 30m짜리 큰 덩어리와 7.7m짜리 모서리.
 */
const LAYERS = [{ scale: 0.033, deep: 7 }, { scale: 0.13, deep: 1.8 }] as const;

export function reliefOf(scan: Scan): Relief {
  const { n, data } = scan;
  let mean = 0;
  for (const v of data) mean += v / data.length;
  const at = (u: number, v: number): number => {
    const x = (u - Math.floor(u)) * n;
    const y = (v - Math.floor(v)) * n;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const f = x - i;
    const g = y - j;
    const p = (a: number, b: number): number => data[((j + b) % n) * n + ((i + a) % n)]!;
    return (p(0, 0) * (1 - f) + p(1, 0) * f) * (1 - g) + (p(0, 1) * (1 - f) + p(1, 1) * f) * g - mean;
  };
  return (x, y, z, nx, nz) => {
    const a = nx ** 4;
    const b = nz ** 4;
    const w = a + b > 0 ? a / (a + b) : 0.5;
    let out = 0;
    for (const { scale, deep } of LAYERS) {
      if (w > 0.02) out += w * deep * at(z * scale, y * scale);
      if (w < 0.98) out += (1 - w) * deep * at(x * scale, y * scale);
    }
    return out;
  };
}

const ss = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 깎은 벽의 매끈한 면에 바위 스캔의 요철을 얹는다(제자리에서 고친다). 벽에서 4m 안과 얕게 깎은 곳은 그대로. */
export function crag(c: Carved, relief: Relief): void {
  const { height, cut, away } = c;
  const { w, h, step, x0, z0 } = height;
  const from = Float32Array.from(height.data);
  for (let j = 1; j < h - 1; j++) {
    for (let i = 1; i < w - 1; i++) {
      const k = j * w + i;
      const deep = cut.data[k]!;
      if (deep < 0.8 || away.data[k]! <= 4) continue;
      const dx = (from[k + 1]! - from[k - 1]!) / (2 * step);
      const dz = (from[k + w]! - from[k - w]!) / (2 * step);
      const run = Math.hypot(dx, dz);
      const share = ss(0.8, 4, deep) * ss(4, 8, away.data[k]!) * ss(0.5, 1.2, run);
      if (share === 0) continue;
      const v = Math.min(from[k]! + deep, from[k]! + share * relief(x0 + i * step, from[k]!, z0 + j * step, dx / run, dz / run));
      height.data[k] = v;
      cut.data[k] = from[k]! + deep - v;
    }
  }
}
