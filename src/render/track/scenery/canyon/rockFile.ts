import { decodeSurface, encodeSurface, type Surface } from '../land/surfaceCodec.ts';
import { packSpots, unpackSpots, type Spot, type SpotBox } from './spotFile.ts';

/** 바위 모양 하나: 가장 긴 변이 1이고 가운데가 원점인 성긴 겉면(자리 눈금 65000 = 1). */
export interface RockShape {
  /** 높이 ÷ 가장 긴 변. */
  tall: number;
  surface: Surface;
}

/** 자리 눈금 → 모양의 좌표(−0.5~0.5). */
export const ROCK_GRID = 65000;

/** 모양 수 · 모양마다 [바이트 수, 높이] · 모양들 · 자리. */
export function packRocks(shapes: readonly RockShape[], spots: readonly Spot[], box: SpotBox): Uint8Array {
  const bodies = shapes.map((s) => encodeSurface(s.surface));
  const tail = packSpots(spots, box);
  const head = 4 + shapes.length * 8;
  const out = new Uint8Array(head + bodies.reduce((a, b) => a + b.length, 0) + tail.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, shapes.length, true);
  let at = head;
  shapes.forEach((s, k) => {
    view.setUint32(4 + k * 8, bodies[k]!.length, true);
    view.setFloat32(8 + k * 8, s.tall, true);
    out.set(bodies[k]!, at);
    at += bodies[k]!.length;
  });
  out.set(tail, at);
  return out;
}

export function unpackRocks(bytes: Uint8Array, box: SpotBox): { shapes: RockShape[]; spots: Spot[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0, true);
  let at = 4 + count * 8;
  const shapes = Array.from({ length: count }, (_, k): RockShape => {
    const size = view.getUint32(4 + k * 8, true);
    const surface = decodeSurface(bytes.subarray(at, at + size));
    at += size;
    return { tall: view.getFloat32(8 + k * 8, true), surface };
  });
  return { shapes, spots: unpackSpots(bytes.subarray(at), box) };
}
