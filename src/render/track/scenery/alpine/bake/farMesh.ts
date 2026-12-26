import { chartUv, type Chart } from './charts.ts';
import { slopeAt, type Raster } from '../../land/bake/raster.ts';
import { buildRtin } from './rtin.ts';

/** 꼭짓점 하나: 격자 x·높이·격자 z·층(u16 × 4), 층 안 텍스처 자리(u16 × 2, 0~1), 면 방향(i8 × 4). */
export const VERTEX_BYTES = 16;

export interface FarMesh {
  vertices: Uint8Array;
  index: Uint32Array;
  /** 세계 = origin + 저장값 × scale. */
  origin: [number, number, number];
  scale: [number, number, number];
  /** 가운데에서 본 방향별 색인 묶음(화면 밖 묶음은 그리지 않는다). */
  groups: { start: number; count: number }[];
}

export interface FarMeshOptions {
  /** 허용 어긋남(화면 픽셀). */
  limit: number;
  /** 가까운 땅이 맡는 네모(격자 눈금에 맞는다). */
  hole: { x0: number; z0: number; x1: number; z1: number };
  /** 방향별로 나눌 때의 가운데. */
  center: [x: number, z: number];
  sectors: number;
  /** 텍스처 층의 한 변(칸). */
  side: number;
  /** 네모 가장자리에서 아래로 내리는 길이(m) — 두 메시의 촘촘함이 달라 생기는 틈을 가린다. */
  skirt: number;
}

/** need: 높이와 같은 격자의 화면 한 픽셀 크기(m, 안 보이면 무한대). 조각은 층에 채워져 있어야 한다(packCharts). */
export function buildFarMesh(h: Raster, need: Raster, charts: readonly Chart[], o: FarMeshOptions): FarMesh {
  const n = h.w;
  const { step } = h;
  // 조각 찾기 표(가장 작은 조각 크기 칸).
  const unit = Math.min(...charts.map((c) => c.size));
  const across = Math.round(((n - 1) * step) / unit);
  const owner = new Int16Array(across * across).fill(-1);
  charts.forEach((c, k) => {
    const i0 = Math.round((c.x0 - h.x0) / unit);
    const j0 = Math.round((c.z0 - h.z0) / unit);
    const m = Math.round(c.size / unit);
    for (let j = j0; j < Math.min(across, j0 + m); j++) for (let i = i0; i < Math.min(across, i0 + m); i++) owner[j * across + i] = k;
  });
  const cells = unit / step;
  const chartAt = (i: number, j: number): number => owner[Math.min(across - 1, Math.floor(j / cells)) * across + Math.min(across - 1, Math.floor(i / cells))]!;
  // 보이는 칸 수의 누적 합: 네모 안에 보이는 땅이 있는지 바로 안다.
  const sum = new Uint32Array((n + 1) * (n + 1));
  for (let j = 0; j < n; j++) {
    let row = 0;
    for (let i = 0; i < n; i++) {
      if (need.data[j * n + i]! < Infinity) row++;
      sum[(j + 1) * (n + 1) + i + 1] = sum[j * (n + 1) + i + 1]! + row;
    }
  }
  const seen = (i0: number, j0: number, i1: number, j1: number): boolean =>
    sum[(j1 + 1) * (n + 1) + i1 + 1]! - sum[j0 * (n + 1) + i1 + 1]! - sum[(j1 + 1) * (n + 1) + i0]! + sum[j0 * (n + 1) + i0]! > 0;
  const hi0 = (o.hole.x0 - h.x0) / step;
  const hi1 = (o.hole.x1 - h.x0) / step;
  const hj0 = (o.hole.z0 - h.z0) / step;
  const hj1 = (o.hole.z1 - h.z0) / step;
  const inHole = (i: number, j: number): boolean => i > hi0 && i < hi1 && j > hj0 && j < hj1;

  // 텍스처 밖으로 나가는 꼭짓점(능선 뒤 안 보이는 땅)이 낀 삼각형은 끝까지 나눠, 보이는 쪽 그림이 늘어지지 않게 한다.
  const off = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const c = chartAt(i, j);
      if (c < 0) continue;
      const [u, v] = chartUv(charts[c]!, h.x0 + i * step, h.data[j * n + i]!, h.z0 + j * step);
      if (u < 0 || v < 0 || u > 1 || v > 1) off[j * n + i] = 1;
    }
  }
  const bounds = (f: typeof seen) => (ax: number, az: number, bx: number, bz: number, cx: number, cz: number): boolean =>
    f(Math.min(ax, bx, cx), Math.min(az, bz, cz), Math.max(ax, bx, cx), Math.max(az, bz, cz));
  const seenIn = bounds(seen);

  const tri = buildRtin(h.data, n, {
    limit: o.limit,
    // 안 보이는 땅도 조금은 지킨다 — 뒷면이 능선 위로 솟아 윤곽을 바꾸지 않게.
    scale: (i, j) => (inHole(i, j) ? 0 : Math.max(1 / need.data[j * n + i]!, 0.02)),
    maxSize: (i, j) => {
      const c = chartAt(i, j);
      return c < 0 ? n : charts[c]!.size / step;
    },
    split: (ax, az, bx, bz, cx, cz) => (off[az * n + ax]! | off[bz * n + bx]! | off[cz * n + cx]!) === 1 && seenIn(ax, az, bx, bz, cx, cz),
    keep: (ax, az, bx, bz, cx, cz) => {
      if (inHole((ax + bx + cx) / 3, (az + bz + cz) / 3)) return false;
      if (chartAt((ax + bx + cx) / 3, (az + bz + cz) / 3) < 0) return false;
      return seenIn(ax, az, bx, bz, cx, cz);
    },
  });

  let lo = Infinity;
  let hi = -Infinity;
  for (const k of tri) {
    lo = Math.min(lo, h.data[k]!);
    hi = Math.max(hi, h.data[k]!);
  }
  lo -= o.skirt + 1;
  const scaleY = (hi - lo) / 65535;

  const data: number[] = [];
  const ids = new Map<number, number>();
  let count = 0;
  const push = (g: number, chart: number, drop: number): number => {
    const key = ((g * charts.length + chart) * 2 + (drop > 0 ? 1 : 0));
    const have = ids.get(key);
    if (have !== undefined) return have;
    const i = g % n;
    const j = (g - i) / n;
    const x = h.x0 + i * step;
    const z = h.z0 + j * step;
    const y = h.data[g]! - drop;
    // 치마도 가장자리와 같은 색을 읽는다.
    const c = charts[chart]!;
    const [u, v] = chartUv(c, x, h.data[g]!, z);
    const [dx, dz] = slopeAt(h, x, z, step);
    const l = Math.hypot(dx, 1, dz);
    data.push(i, Math.round((y - lo) / scaleY), j, c.layer, Math.round(((c.px + clamp01(u) * c.w) / o.side) * 65535), Math.round(((c.py + clamp01(v) * c.h) / o.side) * 65535), Math.round((-dx / l) * 127), Math.round((1 / l) * 127), Math.round((-dz / l) * 127));
    ids.set(key, count);
    return count++;
  };

  const bins: number[][] = Array.from({ length: o.sectors }, () => []);
  const onHole = (i: number, j: number): boolean => ((i === hi0 || i === hi1) && j >= hj0 && j <= hj1) || ((j === hj0 || j === hj1) && i >= hi0 && i <= hi1);
  for (let t = 0; t < tri.length; t += 3) {
    const g = [tri[t]!, tri[t + 1]!, tri[t + 2]!];
    const at = g.map((k) => [k % n, Math.floor(k / n)] as const);
    const mi = (at[0]![0] + at[1]![0] + at[2]![0]) / 3;
    const mj = (at[0]![1] + at[1]![1] + at[2]![1]) / 3;
    const chart = chartAt(mi, mj);
    const a = Math.atan2(h.x0 + mi * step - o.center[0], h.z0 + mj * step - o.center[1]) / (2 * Math.PI) + 0.5;
    const bin = bins[Math.min(o.sectors - 1, Math.floor(a * o.sectors))]!;
    bin.push(push(g[0]!, chart, 0), push(g[1]!, chart, 0), push(g[2]!, chart, 0));
    for (let e = 0; e < 3; e++) {
      const [pi, pj] = at[e]!;
      const [qi, qj] = at[(e + 1) % 3]!;
      if ((pi !== qi && pj !== qj) || !onHole(pi, pj) || !onHole(qi, qj)) continue;
      const p = g[e]!;
      const q = g[(e + 1) % 3]!;
      const pd = push(p, chart, o.skirt);
      const qd = push(q, chart, o.skirt);
      const pu = push(p, chart, 0);
      const qu = push(q, chart, 0);
      bin.push(pu, pd, qu, qu, pd, qd);
    }
  }

  const vertices = new Uint8Array(count * VERTEX_BYTES);
  const view = new DataView(vertices.buffer);
  for (let k = 0; k < count; k++) {
    for (let c = 0; c < 6; c++) view.setUint16(k * VERTEX_BYTES + c * 2, data[k * 9 + c]!, true);
    for (let c = 0; c < 3; c++) view.setInt8(k * VERTEX_BYTES + 12 + c, data[k * 9 + 6 + c]!);
  }
  const index = new Uint32Array(bins.reduce((a, b) => a + b.length, 0));
  const groups: FarMesh['groups'] = [];
  let at = 0;
  for (const b of bins) {
    if (b.length === 0) continue;
    index.set(b, at);
    groups.push({ start: at, count: b.length });
    at += b.length;
  }
  return { vertices, index, origin: [h.x0, lo, h.z0], scale: [step, scaleY, step], groups };
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
