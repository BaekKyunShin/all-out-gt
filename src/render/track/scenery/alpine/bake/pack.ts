import { deflateSync } from 'node:zlib';
import { MeshoptEncoder } from 'meshoptimizer';
import { packVertices, type ChartTable, type Placement } from '../meshCodec.ts';

const STRIDE = 16;

export interface OrderedMesh {
  vertexCount: number;
  indexCount: number;
  vertices: Uint8Array;
  /** meshopt로 압축한 색인. */
  indexBytes: Uint8Array;
}

/** 묶음(그리기 단위)마다 삼각형 차례를 다듬어 색인을 meshopt로 압축하고 꼭짓점을 쓰는 차례로 옮긴다. 묶음의 시작·개수는 그대로다. */
export async function orderMesh(m: { vertices: Uint8Array; index: Uint32Array; groups: readonly { start: number; count: number }[] }): Promise<OrderedMesh> {
  await MeshoptEncoder.ready;
  const total = m.vertices.length / STRIDE;
  const place = new Int32Array(total).fill(-1);
  const order: number[] = [];
  const index = new Uint32Array(m.index.length);
  for (const g of m.groups) {
    if (g.count === 0) continue;
    const local = new Map<number, number>();
    const part = new Uint32Array(g.count);
    const back: number[] = [];
    for (let k = 0; k < g.count; k++) {
      const v = m.index[g.start + k]!;
      let id = local.get(v);
      if (id === undefined) {
        id = back.length;
        local.set(v, id);
        back.push(v);
      }
      part[k] = id;
    }
    const [remap] = MeshoptEncoder.reorderMesh(part, true, true);
    const old = new Uint32Array(back.length);
    remap.forEach((to, from) => {
      if (to !== 0xffffffff) old[to] = back[from]!;
    });
    for (let k = 0; k < g.count; k++) {
      const v = old[part[k]!]!;
      if (place[v]! < 0) {
        place[v] = order.length;
        order.push(v);
      }
      index[g.start + k] = place[v]!;
    }
  }
  const vertices = new Uint8Array(order.length * STRIDE);
  order.forEach((v, k) => vertices.set(m.vertices.subarray(v * STRIDE, (v + 1) * STRIDE), k * STRIDE));
  return {
    vertexCount: order.length,
    indexCount: index.length,
    vertices,
    indexBytes: MeshoptEncoder.encodeIndexBuffer(new Uint8Array(index.buffer), index.length, 4),
  };
}

/** 게임이 받는 파일 한 장: 조각 표(산만) → 꼭짓점 세로줄 → 색인을 이어 deflate로 줄인다. 푸는 쪽은 meshCodec의 unpackMesh. */
export function meshFile(m: OrderedMesh, at: Placement, charts?: ChartTable): Uint8Array {
  const parts = [charts ? new Uint8Array(charts.table.buffer, charts.table.byteOffset, charts.table.byteLength) : new Uint8Array(0), packVertices(m.vertices, at, charts), m.indexBytes];
  return deflateSync(Buffer.concat(parts), { level: 9 });
}

/** 굽는 데 쓴 코스 모양과 해 자리의 지문(FNV-1a 두 벌). 코스를 고치고 다시 굽지 않으면 시험이 알려 준다. */
export function courseMark(layout: unknown, look: { sunAzimuthDeg?: unknown; sunElevationDeg?: unknown } | undefined, site?: unknown): string {
  const text = JSON.stringify([layout, look?.sunAzimuthDeg, look?.sunElevationDeg, site]);
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let k = 0; k < text.length; k++) {
    a = Math.imul(a ^ text.charCodeAt(k), 0x01000193) >>> 0;
    b = Math.imul(b ^ text.charCodeAt(text.length - 1 - k), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}
