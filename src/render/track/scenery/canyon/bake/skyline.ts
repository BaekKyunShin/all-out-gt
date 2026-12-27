import type { Raster } from '../../land/bake/raster.ts';

/** 지구가 굽은 만큼 먼 땅이 낮아 보이는 높이(m). 공기가 빛을 굽혀 그 몫의 13%는 되돌아온다. */
export const risesTo = (distance: number): number => (distance * distance * 0.87) / (2 * 6_371_000);

export interface PanoramaBox {
  /** 방위(도, 0 = +z, 90 = +x)와 앙각(도)의 범위. */
  from: number;
  to: number;
  low: number;
  high: number;
  columns: number;
  rows: number;
  /** 이보다 가까운 땅은 보지 않는다(m, 게임의 땅 메시가 덮는 곳). */
  near?: number;
}

export interface Panorama {
  /** 칸(위에서 아래로, 왼쪽이 from)마다 그 방향에서 처음 만나는 땅의 번호(없으면 −1). */
  hit: Int32Array;
  /** 세로줄마다 능선의 앙각(도). */
  ridge: Float32Array;
}

/** 눈에서 본 먼 산: 세로줄마다 앞에서 뒤로 훑으며, 앞의 땅보다 높이 솟은 만큼만 채운다. */
export function panorama(h: Raster, eye: { x: number; y: number; z: number }, o: PanoramaBox): Panorama {
  const hit = new Int32Array(o.columns * o.rows).fill(-1);
  const ridge = new Float32Array(o.columns).fill(o.low);
  const far = Math.hypot(Math.max(Math.abs(h.x0 - eye.x), Math.abs(h.x0 + h.w * h.step - eye.x)), Math.max(Math.abs(h.z0 - eye.z), Math.abs(h.z0 + h.h * h.step - eye.z)));
  const D = 180 / Math.PI;
  for (let c = 0; c < o.columns; c++) {
    const a = (o.from + ((c + 0.5) / o.columns) * (o.to - o.from)) / D;
    const [dx, dz] = [Math.sin(a), Math.cos(a)];
    /** 아직 비어 있는 가장 낮은 줄. */
    let row = o.rows - 1;
    let top = -90;
    for (let t = Math.max(h.step, o.near ?? 0); t < far && row >= 0; t += h.step * 0.5) {
      const u = (eye.x + dx * t - h.x0) / h.step;
      const v = (eye.z + dz * t - h.z0) / h.step;
      if (u < 0 || v < 0 || u >= h.w - 1 || v >= h.h - 1) continue;
      const [i, j] = [Math.floor(u), Math.floor(v)];
      const [f, g] = [u - i, v - j];
      const k = j * h.w + i;
      const y = (h.data[k]! * (1 - f) + h.data[k + 1]! * f) * (1 - g) + (h.data[k + h.w]! * (1 - f) + h.data[k + h.w + 1]! * f) * g;
      const up = Math.atan2(y - eye.y - risesTo(t), t) * D;
      if (up <= top) continue;
      top = up;
      const near = (g < 0.5 ? j : j + 1) * h.w + (f < 0.5 ? i : i + 1);
      while (row >= 0 && o.high - ((row + 0.5) / o.rows) * (o.high - o.low) <= up) hit[row-- * o.columns + c] = near;
    }
    ridge[c] = Math.max(o.low, top);
  }
  return { hit, ridge };
}
