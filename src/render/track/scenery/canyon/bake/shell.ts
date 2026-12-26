import type { Surface } from '../../land/surfaceCodec.ts';
import { PIECE_CELL, type LandPlace, type Piece } from '../landFile.ts';
import { stampOf } from '../stamp.ts';
import type { Patch } from './patches.ts';
import { group, join, shrink, type Skin } from './reduce.ts';

/** 게임이 그리는 겉면: 절벽의 꼭짓점은 그림 조각마다 따로 있다(조각의 경계에서 그림 자리가 갈린다). 땅은 patch = −1. */
export interface Wedges extends Skin {
  patch: Int32Array;
  sky: Float32Array;
}

export function wedges(m: Skin, sky: Float32Array, owner: Int32Array): Wedges {
  const ids = new Map<number, number>();
  const from: number[] = [];
  const patch: number[] = [];
  const index = new Uint32Array(m.index.length);
  const size = m.need.length;
  m.index.forEach((v, k) => {
    const p = owner[Math.floor(k / 3)]!;
    const key = (p + 1) * size + v;
    let id = ids.get(key);
    if (id === undefined) {
      id = from.length;
      ids.set(key, id);
      from.push(v);
      patch.push(p);
    }
    index[k] = id;
  });
  const take = (src: Float32Array, n: number): Float32Array => Float32Array.from({ length: from.length * n }, (_, k) => src[from[Math.floor(k / n)]! * n + (k % n)]!);
  return { position: take(m.position, 3), normal: take(m.normal, 3), need: take(m.need, 1), sky: take(sky, 1), patch: Int32Array.from(patch), index };
}

/** 성긴 메시: 네모 칸(size, 비켜 가며 세 번)마다 허용하는 어긋남(m) 안에서 줄인다. 조각의 경계는 두 조각이 함께 줄어든다. */
export function thin(m: Wedges, size: number, error: (part: Skin) => number): Wedges {
  let out: Skin = m;
  for (const offset of [0, size / 2, size / 4]) out = join(group(out, size, offset).map((p) => shrink(p, error(p))));
  return out as Wedges;
}

/** 면 방향을 담는 눈금(1 = 255, 0.2°). */
const ONE = 255;

/** 자리를 눈금에 맞춘다: 그림을 굽는 쪽과 게임이 같은 자리를 보게 메시를 다 줄인 뒤에 한 번 한다. */
export function snap(position: Float32Array, { origin, scale }: LandPlace): Float32Array {
  return position.map((v, k) => origin[k % 3]! + grid(v, k % 3, origin, scale) * scale[k % 3]!);
}

function grid(v: number, c: number, origin: readonly number[], scale: readonly number[]): number {
  const q = Math.round((v - origin[c]!) / scale[c]!);
  if (q < 0 || q > 65535) throw new Error(`눈금 밖의 자리: ${v}`);
  return q;
}

/** 담을 겉면으로: 같은 자리의 꼭짓점은 조각이 달라도 하나로 묶고, 조각은 삼각형에 적는다(0 = 땅). mark = 가까운 결을 고르는 표시(절벽: 얇은 층, 땅: 돌밭). */
export function surfaceOf(m: Wedges, { origin, scale }: LandPlace, mark: (x: number, y: number, z: number, wall: boolean) => boolean = () => false): Surface {
  const n = m.need.length;
  const wall = new Uint8Array(n);
  m.index.forEach((v) => (wall[v] = m.patch[v]! >= 0 ? 1 : 0));
  const ids = new Map<string, number>();
  const position: number[] = [];
  const normal: number[] = [];
  const sky: number[] = [];
  const cliff: number[] = [];
  const at = Uint32Array.from({ length: n }, (_, v) => {
    const q = [0, 1, 2].map((c) => grid(m.position[v * 3 + c]!, c, origin, scale));
    const key = q.join();
    let id = ids.get(key);
    if (id === undefined) {
      id = sky.length;
      ids.set(key, id);
      position.push(...q);
      const l = Math.hypot(m.normal[v * 3]!, m.normal[v * 3 + 1]!, m.normal[v * 3 + 2]!) || 1;
      for (let c = 0; c < 3; c++) normal.push(Math.round((m.normal[v * 3 + c]! / l) * ONE));
      sky.push(Math.round(Math.min(1, Math.max(0, m.sky[v]!)) * 127));
      cliff.push(0);
    }
    // 절벽과 땅이 만나는 자리의 표시는 절벽의 것이다.
    cliff[id]! |= wall[v]!;
    return id;
  });
  const index: number[] = [];
  const patch: number[] = [];
  for (let t = 0; t < m.index.length; t += 3) {
    const [a, b, c] = [at[m.index[t]!]!, at[m.index[t + 1]!]!, at[m.index[t + 2]!]!];
    // 눈금에 맞추다 한 줄로 눌린 삼각형은 뺀다.
    if (a === b || b === c || c === a) continue;
    index.push(a, b, c);
    patch.push(m.patch[m.index[t]!]! + 1);
  }
  // 삼각형이 없는 꼭짓점은 담지 않는다.
  const map = new Int32Array(sky.length).fill(-1);
  const kept: number[] = [];
  for (const v of index) if (map[v]! < 0) {
    map[v] = kept.length;
    kept.push(v);
  }
  const spot = (v: number, c: number): number => origin[c]! + position[v * 3 + c]! * scale[c]!;
  return {
    position: Uint16Array.from(kept.flatMap((v) => position.slice(v * 3, v * 3 + 3))),
    normal: Int16Array.from(kept.flatMap((v) => normal.slice(v * 3, v * 3 + 3))),
    one: ONE,
    sky: Uint8Array.from(kept, (v) => sky[v]! * 2 + (mark(spot(v, 0), spot(v, 1), spot(v, 2), cliff[v] === 1) ? 1 : 0)),
    index: Uint32Array.from(index, (v) => map[v]!),
    ...(patch.some((p) => p > 0) && { patch: Uint16Array.from(patch) }),
  };
}

/** 겉면이 쓰는 조각만 남긴 표와, 그 번호로 바꾼 겉면. */
export function piecesOf(s: Surface, patches: readonly Patch[]): { surface: Surface; pieces: Piece[] } {
  if (!s.patch) return { surface: s, pieces: [] };
  const map = new Map<number, number>([[0, 0]]);
  const pieces: Piece[] = [];
  const patch = s.patch.map((p) => {
    let id = map.get(p);
    if (id === undefined) {
      const q = patches[p - 1]!;
      pieces.push({ axis: q.whole, stamp: stampOf(q.texel), layer: q.layer, px: q.px / PIECE_CELL, py: q.py / PIECE_CELL, u0: Math.round(q.u0 / q.texel), v0: Math.round(q.v0 / q.texel) });
      id = pieces.length;
      map.set(p, id);
    }
    return id;
  });
  return { surface: { ...s, patch }, pieces };
}
