import { inflateSync } from 'node:zlib';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { describe, expect, it } from 'vitest';
import { unpackMesh } from '../meshCodec';
import { courseMark, meshFile, orderMesh } from './pack';

/** 16바이트 꼭짓점 여덟 개, 삼각형 두 묶음. */
const vertices = new Uint8Array(8 * 16);
const u16 = new Uint16Array(vertices.buffer);
for (let k = 0; k < 8; k++) u16.set([k * 90, k * 977, 700 - k * 31, 0, ((k * 20) & 0x1ff) << 6, 400 << 6, ((k * 9) & 0x1ff) << 6, 0], k * 8);
const index = new Uint32Array([0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7, 3, 4, 0]);
const mesh = { vertices, index, groups: [{ start: 0, count: 6 }, { start: 6, count: 9 }] };

const corner = (v: Uint8Array, k: number): string => [...v.subarray(k * 16, k * 16 + 16)].join();
/** 삼각형을 첫 꼭짓점과 상관없이 견준다(도는 방향은 지킨다). */
const triangles = (v: Uint8Array, ix: ArrayLike<number>, g: { start: number; count: number }): string[] => {
  const out: string[] = [];
  for (let t = g.start; t < g.start + g.count; t += 3) {
    const c = [0, 1, 2].map((q) => corner(v, ix[t + q]!));
    const first = c.indexOf([...c].sort()[0]!);
    out.push([c[first], c[(first + 1) % 3], c[(first + 2) % 3]].join('|'));
  }
  return out.sort();
};

describe('orderMesh · meshFile(메시 압축)', () => {
  it('게임의 풀기로 풀면 묶음마다 같은 삼각형이 나온다', async () => {
    const p = await orderMesh(mesh);
    await MeshoptDecoder.ready;
    const at = { origin: [0, 0, 0], scale: [1, 1, 1] };
    const file = inflateSync(meshFile(p, at));
    const { bytes: v, index: ix } = unpackMesh(file, { ...at, vertexCount: p.vertexCount, indexCount: p.indexCount }, 1, MeshoptDecoder.decodeIndexBuffer);
    mesh.groups.forEach((g) => expect(triangles(v, ix, g)).toEqual(triangles(vertices, index, g)));
  });
});

describe('courseMark(구운 땅이 지금 코스와 맞는지)', () => {
  const course = { points: [[0, 0, 0], [10, 0, 5]] };
  it('제어점이나 해 방위가 바뀌면 달라지고, 같으면 같다', () => {
    const a = courseMark(course, { sunAzimuthDeg: { day: 238 } });
    expect(courseMark({ points: [[0, 0, 0], [10, 0, 5]] }, { sunAzimuthDeg: { day: 238 } })).toBe(a);
    expect(courseMark({ points: [[0, 0, 0], [10, 0, 5.1]] }, { sunAzimuthDeg: { day: 238 } })).not.toBe(a);
    expect(courseMark(course, { sunAzimuthDeg: { day: 239 } })).not.toBe(a);
  });
});
