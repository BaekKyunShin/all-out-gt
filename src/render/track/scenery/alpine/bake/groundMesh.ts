import { makeRaster, sample, slopeAt, type Raster } from '../../land/bake/raster.ts';
import { buildRtin } from './rtin.ts';

/** 꼭짓점 하나: 격자 x·높이·격자 z·빈칸(u16 × 4), 면 방향(i16 × 4). */
export const GROUND_VERTEX_BYTES = 16;

export interface GroundMesh {
  vertices: Uint8Array;
  index: Uint32Array;
  origin: [number, number, number];
  scale: [number, number, number];
  /** 네모 칸마다 색인 묶음과 세계 좌표 상자. */
  groups: { start: number; count: number; min: [number, number, number]; max: [number, number, number] }[];
}

/** 길 가운데 선까지의 거리(m)를 성긴 격자(cell m)로. */
export function roadDistance(h: Raster, road: readonly { x: number; z: number }[], cell: number): Raster {
  const w = Math.ceil(((h.w - 1) * h.step) / cell) + 1;
  const r = makeRaster(w, w, cell, h.x0, h.z0);
  for (let j = 0; j < w; j++) {
    for (let i = 0; i < w; i++) {
      let m = Infinity;
      for (let k = 0; k < road.length; k += 3) m = Math.min(m, (road[k]!.x - r.x0 - i * cell) ** 2 + (road[k]!.z - r.z0 - j * cell) ** 2);
      r.data[j * w + i] = Math.sqrt(m);
    }
  }
  return r;
}

/** 면 방향 성분 → i16. 10비트로 깎아 압축이 잘 되게 한다(0.1°). */
const unit = (v: number): number => Math.round(v * 511) * 64;

/** pixel: 화면 한 픽셀의 각도(라디안), tile: 묶음 네모(칸, 2의 거듭제곱), skirt: 바깥 가장자리에서 내리는 길이(m), fine: 길 곁 칸의 가장 큰 크기(칸, 기본 2), coarse: 길 곁도 잘게 나누지 않는다(차에 비치는 풍경용). */
export function buildGroundMesh(h: Raster, away: Raster, o: { pixel: number; tile: number; skirt: number; fine?: number; coarse?: boolean }): GroundMesh {
  const n = h.w;
  const fine = o.fine ?? 2;
  const far = (i: number, j: number): number => sample(away, h.x0 + i * h.step, h.z0 + j * h.step);
  const tri = buildRtin(h.data, n, {
    limit: 1,
    scale: (i, j) => 1 / Math.min(o.coarse ? 8 : 2, Math.max(o.coarse ? 1.5 : 0.05, (far(i, j) - 8) * o.pixel * 1.5)),
    maxSize: (i, j) => {
      if (o.coarse) return 64;
      const d = far(i, j);
      return d < 18 ? fine : d < 45 ? fine * 2 : d < 110 ? 16 : o.tile;
    },
  });
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of h.data) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  lo -= o.skirt + 1;
  const scaleY = (hi - lo) / 65535;
  const data: number[] = [];
  const ids = new Map<number, number>();
  const push = (g: number, drop: number): number => {
    const key = g * 2 + (drop > 0 ? 1 : 0);
    const have = ids.get(key);
    if (have !== undefined) return have;
    const i = g % n;
    const j = (g - i) / n;
    const [dx, dz] = slopeAt(h, h.x0 + i * h.step, h.z0 + j * h.step, Math.min(4, Math.max(1, far(i, j) * 0.02)));
    const l = Math.hypot(dx, 1, dz);
    data.push(i, Math.round((h.data[g]! - drop - lo) / scaleY), j, unit(-dx / l), unit(1 / l), unit(-dz / l));
    ids.set(key, ids.size);
    return ids.size - 1;
  };
  const across = (n - 1) / o.tile;
  const bins: number[][] = Array.from({ length: across * across }, () => []);
  const edge = (i: number, j: number): boolean => i === 0 || j === 0 || i === n - 1 || j === n - 1;
  for (let t = 0; t < tri.length; t += 3) {
    const g = [tri[t]!, tri[t + 1]!, tri[t + 2]!];
    const at = g.map((k) => [k % n, Math.floor(k / n)] as const);
    const mi = (at[0]![0] + at[1]![0] + at[2]![0]) / 3;
    const mj = (at[0]![1] + at[1]![1] + at[2]![1]) / 3;
    const bin = bins[Math.floor(mj / o.tile) * across + Math.floor(mi / o.tile)]!;
    bin.push(push(g[0]!, 0), push(g[1]!, 0), push(g[2]!, 0));
    for (let e = 0; e < 3; e++) {
      const p = at[e]!;
      const q = at[(e + 1) % 3]!;
      if ((p[0] !== q[0] && p[1] !== q[1]) || !edge(...p) || !edge(...q)) continue;
      const a = push(g[e]!, 0);
      const b = push(g[(e + 1) % 3]!, 0);
      const c = push(g[e]!, o.skirt);
      const d = push(g[(e + 1) % 3]!, o.skirt);
      bin.push(a, c, b, b, c, d);
    }
  }
  const vertices = new Uint8Array(ids.size * GROUND_VERTEX_BYTES);
  const view = new DataView(vertices.buffer);
  for (let k = 0; k < ids.size; k++) {
    for (let c = 0; c < 3; c++) view.setUint16(k * GROUND_VERTEX_BYTES + c * 2, data[k * 6 + c]!, true);
    for (let c = 0; c < 3; c++) view.setInt16(k * GROUND_VERTEX_BYTES + 8 + c * 2, data[k * 6 + 3 + c]!, true);
  }
  const index = new Uint32Array(bins.reduce((a, b) => a + b.length, 0));
  const groups: GroundMesh['groups'] = [];
  const origin: [number, number, number] = [h.x0, lo, h.z0];
  const scale: [number, number, number] = [h.step, scaleY, h.step];
  let start = 0;
  for (const b of bins) {
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (const k of b) {
      for (let c = 0; c < 3; c++) {
        const v = origin[c]! + data[k * 6 + c]! * scale[c]!;
        min[c] = Math.min(min[c]!, v);
        max[c] = Math.max(max[c]!, v);
      }
    }
    index.set(b, start);
    groups.push({ start, count: b.length, min, max });
    start += b.length;
  }
  return { vertices, index, origin, scale, groups };
}
