import { deflateSync } from 'node:zlib';
import type { OrderedMesh } from './pack.ts';
import { packVertices, type ChartTable, type Placement } from '../meshCodec.ts';

/** 게임이 받는 파일 한 장: 조각 표(산·절벽만) → 꼭짓점 세로줄 → 색인을 이어 deflate로 줄인다. 푸는 쪽은 meshCodec의 unpackMesh. */
export function meshFile(m: OrderedMesh, at: Placement, charts?: ChartTable, sky = false): Uint8Array {
  const parts = [charts ? new Uint8Array(charts.table.buffer, charts.table.byteOffset, charts.table.byteLength) : new Uint8Array(0), packVertices(m.vertices, at, charts, sky), m.indexBytes];
  return deflateSync(Buffer.concat(parts), { level: 9 });
}
