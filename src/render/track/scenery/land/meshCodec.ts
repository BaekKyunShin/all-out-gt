/**
 * 구운 산·땅 꼭짓점(16바이트, bake/farMesh·groundMesh의 꼴)을 작게 담는 법. 잃는 것은 없다 — 풀면 바이트까지 같다.
 * 1. 다른 값에서 나오는 값은 어긋난 만큼만 둔다: 면 방향의 위쪽 = √(1 − x² − z²), 산의 그림 자리 = 조각(chart)에 비춘 자리.
 * 2. 앞 꼭짓점과의 차이를 낮은 바이트끼리·높은 바이트끼리 모은다 → 같은 값이 이어져 deflate가 잘 줄인다.
 */
export interface Placement {
  origin: readonly number[];
  scale: readonly number[];
}

/** 조각에서 꼭짓점의 그림 자리를 되짚는 데 드는 값(bake/charts.ts의 Chart 가운데). */
export interface ChartRow {
  u: readonly number[];
  v: readonly number[];
  u0: number;
  v0: number;
  texel: number;
  w: number;
  h: number;
  layer: number;
  px: number;
  py: number;
}

export interface ChartTable {
  /** 조각마다 CHART_FLOATS개. */
  table: Float32Array;
  /** 그림 한 층의 한 변(칸). */
  side: number;
}

export const CHART_FLOATS = 14;

export function chartRows(charts: readonly ChartRow[]): Float32Array {
  return Float32Array.from(charts.flatMap((c) => [...c.u, ...c.v, c.u0, c.v0, c.texel, c.w, c.h, c.layer, c.px, c.py]));
}

/** 세로줄 수: 산 = x·y·z·조각·그림 자리 둘·면 방향 셋, 땅 = x·y·z·면 방향 셋. sky = 마지막 바이트(하늘이 보이는 정도)까지. */
const columnsOf = (far: boolean, sky: boolean): number => (far ? 9 : 6) + (sky ? 1 : 0);
/** 담은 꼭짓점 n개의 바이트 수(줄마다 낮은 바이트 n개 + 높은 바이트 n개). */
export const planesOf = (n: number, far: boolean, sky = false): number => n * 2 * columnsOf(far, sky);

/** 조각 c에 비춘 그림 자리(u16). axis 0 = 가로, 1 = 세로. */
function spot({ table, side }: ChartTable, c: number, axis: 0 | 1, x: number, y: number, z: number): number {
  const o = c * CHART_FLOATS;
  const d = o + axis * 3;
  const size = table[o + 9 + axis]!;
  const t = (table[d]! * x + table[d + 1]! * y + table[d + 2]! * z - table[o + 6 + axis]!) / (table[o + 8]! * size);
  return Math.round(((table[o + 12 + axis]! + Math.min(1, Math.max(0, t)) * size) / side) * 65535);
}

/** 단위 벡터의 위쪽 성분(one = 1을 나타내는 정수). */
const up = (nx: number, nz: number, one: number): number => Math.round(Math.sqrt(Math.max(0, one * one - nx * nx - nz * nz)));

const views = (b: Uint8Array): { u16: Uint16Array; i16: Int16Array; i8: Int8Array } => {
  const n = b.byteLength >> 1;
  return { u16: new Uint16Array(b.buffer, b.byteOffset, n), i16: new Int16Array(b.buffer, b.byteOffset, n), i8: new Int8Array(b.buffer, b.byteOffset, b.byteLength) };
};

/** 굽기 쪽: 꼭짓점 → 세로줄. charts를 주면 산·절벽, 없으면 땅. */
export function packVertices(vertices: Uint8Array, at: Placement, charts?: ChartTable, sky = false): Uint8Array {
  const n = vertices.length / 16;
  const bytes = vertices.slice();
  const { u16, i16, i8 } = views(bytes);
  const out = new Uint8Array(planesOf(n, charts !== undefined, sky));
  const cols = columnsOf(charts !== undefined, sky);
  const last = new Int32Array(cols);
  const row = new Int32Array(cols);
  for (let k = 0; k < n; k++) {
    const o = k * 8;
    row[0] = u16[o]!;
    row[1] = u16[o + 1]!;
    row[2] = u16[o + 2]!;
    if (charts) {
      const [x, y, z] = world(at, row[0], row[1], row[2]);
      const c = owner(charts, u16[o + 3]!, u16[o + 4]!, u16[o + 5]!, x, y, z);
      row[3] = c;
      row[4] = u16[o + 4]! - spot(charts, c, 0, x, y, z);
      row[5] = u16[o + 5]! - spot(charts, c, 1, x, y, z);
      row[6] = i8[k * 16 + 12]!;
      row[7] = i8[k * 16 + 14]!;
      row[8] = i8[k * 16 + 13]! - up(row[6], row[7], 127);
    } else {
      row[3] = i16[o + 4]! / 64;
      row[4] = i16[o + 6]! / 64;
      row[5] = i16[o + 5]! / 64 - up(row[3], row[4], 511);
    }
    if (sky) row[cols - 1] = bytes[k * 16 + 15]!;
    for (let c = 0; c < cols; c++) {
      const d = ((row[c]! - last[c]!) << 16) >> 16;
      const zig = ((d << 1) ^ (d >> 31)) & 0xffff;
      out[c * 2 * n + k] = zig & 255;
      out[(c * 2 + 1) * n + k] = zig >> 8;
      last[c] = row[c]!;
    }
  }
  return out;
}

/** 게임 쪽: 세로줄 → 꼭짓점(16바이트). */
export function unpackVertices(planes: Uint8Array, n: number, at: Placement, charts?: ChartTable, sky = false): Uint8Array {
  const out = new Uint8Array(n * 16);
  const { u16, i16, i8 } = views(out);
  const cols = columnsOf(charts !== undefined, sky);
  const row = new Int32Array(cols);
  for (let k = 0; k < n; k++) {
    for (let c = 0; c < cols; c++) {
      const zig = planes[c * 2 * n + k]! | (planes[(c * 2 + 1) * n + k]! << 8);
      row[c] = ((row[c]! + ((zig >> 1) ^ -(zig & 1))) << 16) >> 16;
    }
    const o = k * 8;
    const i = row[0]! & 0xffff;
    const j = row[1]! & 0xffff;
    const l = row[2]! & 0xffff;
    u16[o] = i;
    u16[o + 1] = j;
    u16[o + 2] = l;
    if (charts) {
      const [x, y, z] = world(at, i, j, l);
      const c = row[3]!;
      u16[o + 3] = charts.table[c * CHART_FLOATS + 11]!;
      u16[o + 4] = spot(charts, c, 0, x, y, z) + row[4]!;
      u16[o + 5] = spot(charts, c, 1, x, y, z) + row[5]!;
      i8[k * 16 + 12] = row[6]!;
      i8[k * 16 + 13] = up(row[6]!, row[7]!, 127) + row[8]!;
      i8[k * 16 + 14] = row[7]!;
    } else {
      i16[o + 4] = row[3]! * 64;
      i16[o + 5] = (up(row[3]!, row[4]!, 511) + row[5]!) * 64;
      i16[o + 6] = row[4]! * 64;
    }
    if (sky) out[k * 16 + 15] = row[cols - 1]!;
  }
  return out;
}

const world = ({ origin, scale }: Placement, i: number, j: number, l: number): [number, number, number] => [origin[0]! + i * scale[0]!, origin[1]! + j * scale[1]!, origin[2]! + l * scale[2]!];

/** 이 그림 자리가 든 조각(맞닿은 가장자리면 되짚은 자리가 더 가까운 쪽). */
function owner(charts: ChartTable, layer: number, u: number, v: number, x: number, y: number, z: number): number {
  const { table, side } = charts;
  const a = (u / 65535) * side;
  const b = (v / 65535) * side;
  let best = -1;
  let miss = Infinity;
  for (let c = 0; c * CHART_FLOATS < table.length; c++) {
    const o = c * CHART_FLOATS;
    if (table[o + 11] !== layer) continue;
    const da = a - table[o + 12]!;
    const db = b - table[o + 13]!;
    if (da < -0.05 || db < -0.05 || da > table[o + 9]! + 0.05 || db > table[o + 10]! + 0.05) continue;
    const m = Math.abs(u - spot(charts, c, 0, x, y, z)) + Math.abs(v - spot(charts, c, 1, x, y, z));
    if (m < miss) {
      miss = m;
      best = c;
    }
  }
  if (best < 0) throw new Error(`어느 조각에도 들지 않는 꼭짓점: 층 ${layer} (${a.toFixed(1)}, ${b.toFixed(1)})`);
  return best;
}

export interface PackedMesh extends Placement {
  vertexCount: number;
  indexCount: number;
  /** 산·절벽: 파일 맨 앞에 둔 조각 수(없으면 땅). */
  charts?: number;
  /** 꼭짓점의 마지막 바이트에 하늘이 보이는 정도가 있다. */
  sky?: boolean;
}

/** 풀린 파일(조각 표 → 꼭짓점 세로줄 → meshopt 색인) → 꼭짓점과 색인. */
export function unpackMesh(raw: Uint8Array, m: PackedMesh, side: number, decodeIndex: (target: Uint8Array, count: number, size: number, source: Uint8Array) => void): { bytes: Uint8Array; index: Uint32Array } {
  const head = (m.charts ?? 0) * CHART_FLOATS * 4;
  const planes = raw.subarray(head, head + planesOf(m.vertexCount, m.charts !== undefined, m.sky));
  const table = m.charts === undefined ? undefined : { table: new Float32Array(Uint8Array.from(raw.subarray(0, head)).buffer), side };
  const index = new Uint32Array(m.indexCount);
  decodeIndex(new Uint8Array(index.buffer), m.indexCount, 4, raw.subarray(head + planes.length));
  return { bytes: unpackVertices(planes, m.vertexCount, m, table, m.sky), index };
}
