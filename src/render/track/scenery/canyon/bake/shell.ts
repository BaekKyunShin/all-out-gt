import type { Placement } from '../../land/meshCodec.ts';
import { patchUv, type Patch } from './patches.ts';
import { group, join, shrink, type Skin } from './reduce.ts';
import { stampOf } from '../stamp.ts';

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

/** 여러 단계가 같이 쓰는 자리 눈금(u16). */
export function placementOf(list: readonly Skin[]): Placement {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const { position: p } of list) for (let k = 0; k < p.length; k++) {
    const c = k % 3;
    if (p[k]! < lo[c]!) lo[c] = p[k]!;
    if (p[k]! > hi[c]!) hi[c] = p[k]!;
  }
  return { origin: lo, scale: lo.map((v, c) => (hi[c]! - v) / 65535) };
}

export interface Encoded {
  /** 16바이트: 절벽 = u16 x·y·z·층(stamp.ts), u16 그림 자리 둘, i8 면 방향 셋, u8 하늘. 땅 = u16 x·y·z·빈칸, i16 면 방향 셋, 빈칸, u8 하늘. 하늘 = 몫(7비트) × 2 + 표시. */
  vertices: Uint8Array;
  index: Uint32Array;
  groups: { start: number; count: number }[];
}

/** 압축기의 조각 표에 넣을 조각들(층 칸이 꼭짓점과 같은 꼴). */
export const stamped = (patches: readonly Patch[]): Patch[] => patches.map((p) => ({ ...p, layer: stampOf(p.layer, p.texel) }));

/** 절벽과 땅으로 갈라 담는다. 그리기 묶음은 한 변 cell(m)인 네모마다 하나(화면 밖을 거른다). mark = 가까운 결을 고르는 표시(절벽: 얇은 층, 땅: 돌밭). */
export function encodeShell(m: Wedges, patches: readonly Patch[], side: number, place: Placement, cell: number, mark: (x: number, y: number, z: number, wall: boolean) => boolean = () => false): { wall: Encoded; ground: Encoded } {
  const lists = new Map<string, number[]>();
  for (let t = 0; t < m.index.length; t += 3) {
    let x = 0;
    let z = 0;
    for (let e = 0; e < 3; e++) {
      x += m.position[m.index[t + e]! * 3]! / 3;
      z += m.position[m.index[t + e]! * 3 + 2]! / 3;
    }
    const key = `${m.patch[m.index[t]!]! < 0 ? 'g' : 'w'}${Math.floor(x / cell)}_${Math.floor(z / cell)}`;
    const l = lists.get(key);
    if (l) l.push(t);
    else lists.set(key, [t]);
  }
  const make = (kind: 'w' | 'g'): Encoded => {
    const map = new Int32Array(m.need.length).fill(-1);
    const from: number[] = [];
    const index: number[] = [];
    const groups: Encoded['groups'] = [];
    for (const key of [...lists.keys()].filter((k) => k[0] === kind).sort()) {
      const start = index.length;
      for (const t of lists.get(key)!) for (let e = 0; e < 3; e++) {
        const v = m.index[t + e]!;
        if (map[v]! < 0) {
          map[v] = from.length;
          from.push(v);
        }
        index.push(map[v]!);
      }
      groups.push({ start, count: index.length - start });
    }
    const vertices = new Uint8Array(from.length * 16);
    const u16 = new Uint16Array(vertices.buffer);
    const i16 = new Int16Array(vertices.buffer);
    const i8 = new Int8Array(vertices.buffer);
    from.forEach((v, k) => {
      const at = [0, 0, 0] as [number, number, number];
      for (let c = 0; c < 3; c++) {
        const q = Math.min(65535, Math.max(0, Math.round((m.position[v * 3 + c]! - place.origin[c]!) / place.scale[c]!)));
        u16[k * 8 + c] = q;
        at[c] = place.origin[c]! + q * place.scale[c]!;
      }
      const l = Math.hypot(m.normal[v * 3]!, m.normal[v * 3 + 1]!, m.normal[v * 3 + 2]!) || 1;
      if (kind === 'w') {
        const p = patches[m.patch[v]!]!;
        const [a, b] = patchUv(p, at);
        u16[k * 8 + 3] = stampOf(p.layer, p.texel);
        u16[k * 8 + 4] = Math.round(((p.px + Math.min(p.w, Math.max(0, a))) / side) * 65535);
        u16[k * 8 + 5] = Math.round(((p.py + Math.min(p.h, Math.max(0, b))) / side) * 65535);
        for (let c = 0; c < 3; c++) i8[k * 16 + 12 + c] = Math.round((m.normal[v * 3 + c]! / l) * 127);
      } else for (let c = 0; c < 3; c++) i16[k * 8 + 4 + c] = Math.round((m.normal[v * 3 + c]! / l) * 511) * 64;
      vertices[k * 16 + 15] = Math.round(Math.min(1, Math.max(0, m.sky[v]!)) * 127) * 2 + (mark(m.position[v * 3]!, m.position[v * 3 + 1]!, m.position[v * 3 + 2]!, kind === 'w') ? 1 : 0);
    });
    return { vertices, index: Uint32Array.from(index), groups };
  };
  return { wall: make('w'), ground: make('g') };
}
