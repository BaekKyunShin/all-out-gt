import { cacheOrder } from '../land/cacheOrder.ts';
import { codeInt, IntModel, RangeReader, RangeWriter, type Coder } from '../land/rangeCoder.ts';
import { decodeSurface, encodeSurface, type Surface } from '../land/surfaceCodec.ts';
import { frameOf, type V3 } from './frame.ts';
import { texelOf } from './stamp.ts';

/**
 * 협곡의 겉면 파일: 절벽과 땅이 한 겉면으로 이어진 것(land/surfaceCodec.ts) + 절벽 그림의 조각 표. 겉면의 조각 번호는 0이 땅, k + 1이 pieces[k]다.
 * 절벽의 그림 자리는 담지 않는다 — 꼭짓점의 자리를 제 조각에 비추면 나온다.
 */
export interface Piece {
  /** 마주 보는 방향(가장 긴 성분이 127인 정수). */
  axis: V3;
  /** 한 칸의 크기(stamp.ts의 눈금). */
  stamp: number;
  /** 놓인 층과 그 안의 자리(8칸 단위). */
  layer: number;
  px: number;
  py: number;
  /** 첫 칸의 자리(칸). */
  u0: number;
  v0: number;
}

/** 눈금 자리 → 세계(m). */
export interface LandPlace {
  origin: readonly number[];
  scale: readonly number[];
}

/** 조각을 채워 넣는 눈금(칸): 압축 블록 둘. */
export const PIECE_CELL = 8;

const spotOf = (s: Surface, v: number, { origin, scale }: LandPlace): V3 => [origin[0]! + s.position[v * 3]! * scale[0]!, origin[1]! + s.position[v * 3 + 1]! * scale[1]!, origin[2]! + s.position[v * 3 + 2]! * scale[2]!];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 조각 표. 첫 칸의 자리는 그 조각을 처음 쓰는 꼭짓점에서 어긋난 만큼만 적는다. src가 있으면 적고 없으면 읽는다. */
function pieceTable(io: Coder, s: Surface, count: number, place: LandPlace, src?: readonly Piece[]): Piece[] {
  const first = new Int32Array(count).fill(-1);
  s.patch?.forEach((p, t) => {
    if (p > 0 && first[p - 1]! < 0) first[p - 1] = s.index[t * 3]!;
  });
  const m = new IntModel(8);
  const out: Piece[] = [];
  let was: Piece = { axis: [0, 0, 0], stamp: 0, layer: 0, px: 0, py: 0, u0: 0, v0: 0 };
  for (let k = 0; k < count; k++) {
    const q = src?.[k];
    const put = (ctx: number, want: number | undefined, guess: number): number => guess + codeInt(io, m, ctx, want === undefined ? 0 : want - guess);
    const axis: V3 = [put(0, q?.axis[0], was.axis[0]), put(1, q?.axis[1], was.axis[1]), put(2, q?.axis[2], was.axis[2])];
    const stamp = put(3, q?.stamp, was.stamp);
    const layer = put(4, q?.layer, was.layer);
    const px = io.raw(8, q?.px ?? 0);
    const py = io.raw(8, q?.py ?? 0);
    let [a, b] = [0, 0];
    if (first[k]! >= 0) {
      const f = frameOf(axis[0], axis[1], axis[2]);
      const at = spotOf(s, first[k]!, place);
      a = Math.floor(dot(f.u, at) / texelOf(stamp));
      b = Math.floor(dot(f.v, at) / texelOf(stamp));
    }
    was = { axis, stamp, layer, px, py, u0: put(5, q?.u0, a), v0: put(6, q?.v0, b) };
    out.push(was);
  }
  return out;
}

export function packLand(s: Surface, pieces: readonly Piece[], place: LandPlace): Uint8Array {
  const surface = encodeSurface(s);
  const io = new RangeWriter();
  // 풀면 꼭짓점과 삼각형의 차례가 바뀐다 → 푼 뒤의 차례로 「처음 쓰는 꼭짓점」을 고른다.
  pieceTable(io, decodeSurface(surface), pieces.length, place, pieces);
  const table = io.finish();
  const out = new Uint8Array(8 + surface.length + table.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, surface.length, true);
  view.setUint32(4, pieces.length, true);
  out.set(surface, 8);
  out.set(table, 8 + surface.length);
  return out;
}

/** 화면 밖을 거르는 묶음 하나: 색인의 범위와, 덮는 공(세계 좌표). */
export interface LandTile {
  start: number;
  count: number;
  center: [number, number, number];
  radius: number;
}

interface Part {
  /** x·y·z(눈금)·빈칸. */
  position: Uint16Array;
  /** 하늘이 보이는 몫 · 그림 한 칸의 크기(눈금) · 표시(절벽: 얇은 층, 땅: 돌밭) · 빈칸. */
  sky: Uint8Array;
  index: Uint32Array;
  tiles: LandTile[];
}

export interface LandParts {
  /** tile = 그림 자리, face = 면 방향과 그림의 층. */
  wall: Part & { tile: Uint16Array; face: Int8Array };
  soil: Part & { normal: Int16Array };
}

/** 파일 → 게임이 GPU에 올릴 꼴. cell = 묶음 한 변(m), side = 그림 한 층의 한 변(칸). */
export function landParts(file: Uint8Array, place: LandPlace, cell: number, side: number): LandParts {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const size = view.getUint32(0, true);
  const s = decodeSurface(file.subarray(8, 8 + size));
  const pieces = pieceTable(new RangeReader(file.subarray(8 + size)), s, s.patch ? view.getUint32(4, true) : 0, place);
  const wall = gather(s, place, cell, true);
  const soil = gather(s, place, cell, false);
  const [n, one] = [s.normal, s.one];

  const tile = new Uint16Array(wall.from.length * 2);
  const face = new Int8Array(wall.from.length * 4);
  const frames = pieces.map((p) => ({ ...frameOf(p.axis[0], p.axis[1], p.axis[2]), texel: texelOf(p.stamp) }));
  wall.from.forEach((v, k) => {
    const id = wall.piece[k]! - 1;
    const [p, f] = [pieces[id]!, frames[id]!];
    const at = spotOf(s, v, place);
    const on = (o: number, d: V3, start: number): number => Math.round((Math.min(side, Math.max(0, o * PIECE_CELL + dot(d, at) / f.texel - start)) / side) * 65535);
    tile[k * 2] = on(p.px, f.u, p.u0);
    tile[k * 2 + 1] = on(p.py, f.v, p.v0);
    for (let c = 0; c < 3; c++) face[k * 4 + c] = Math.round((n[v * 3 + c]! / one) * 127);
    face[k * 4 + 3] = p.layer;
    wall.sky[k * 4 + 1] = p.stamp;
  });
  const normal = new Int16Array(soil.from.length * 4);
  soil.from.forEach((v, k) => {
    for (let c = 0; c < 3; c++) normal[k * 4 + c] = Math.round((n[v * 3 + c]! / one) * 32704);
  });
  const plain = ({ position, sky, index, tiles }: Part): Part => ({ position, sky, index, tiles });
  return { wall: { ...plain(wall), tile, face }, soil: { ...plain(soil), normal } };
}

/** 절벽(또는 땅)의 삼각형을 네모 칸마다 모아 차례를 다듬고, 쓰는 꼭짓점만 쓰는 차례로 옮긴다. 절벽의 꼭짓점은 그림 조각마다 따로 있다. */
function gather(s: Surface, place: LandPlace, cell: number, wall: boolean): Part & { from: number[]; piece: number[] } {
  const { index, patch, position: P } = s;
  const { origin, scale } = place;
  const bins = new Map<number, number[]>();
  for (let t = 0; t < index.length / 3; t++) {
    if ((patch ? patch[t]! > 0 : false) !== wall) continue;
    const mid = (c: number): number => origin[c]! + ((P[index[t * 3]! * 3 + c]! + P[index[t * 3 + 1]! * 3 + c]! + P[index[t * 3 + 2]! * 3 + c]!) / 3) * scale[c]!;
    const key = (Math.floor(mid(0) / cell) + 512) * 1024 + Math.floor(mid(2) / cell) + 512;
    const bin = bins.get(key);
    if (bin) bin.push(t);
    else bins.set(key, [t]);
  }
  /** 꼭짓점마다 이미 만든 짝들: 조각이 다르면 따로다. */
  const first = new Int32Array(s.sky.length).fill(-1);
  const next: number[] = [];
  const from: number[] = [];
  const piece: number[] = [];
  const corner = (v: number, p: number): number => {
    for (let k = first[v]!; k >= 0; k = next[k]!) if (piece[k] === p) return k;
    next.push(first[v]!);
    from.push(v);
    piece.push(p);
    return (first[v] = from.length - 1);
  };
  const all = new Uint32Array([...bins.values()].reduce((a, b) => a + b.length * 3, 0));
  const tiles: LandTile[] = [];
  let at = 0;
  for (const key of [...bins.keys()].sort((a, b) => a - b)) {
    const list = bins.get(key)!;
    // 묶음 안에서만 쓰는 번호로 바꿔 차례를 다듬는다.
    const local = new Map<number, number>();
    const back: number[] = [];
    const part = new Uint32Array(list.length * 3);
    list.forEach((t, k) => {
      const p = wall ? patch![t]! : 0;
      for (let e = 0; e < 3; e++) {
        const v = index[t * 3 + e]!;
        const id = v * 65536 + p;
        let q = local.get(id);
        if (q === undefined) {
          q = back.length;
          local.set(id, q);
          back.push(id);
        }
        part[k * 3 + e] = q;
      }
    });
    const start = at;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const q of cacheOrder(part, back.length)) {
      const id = back[q]!;
      const v = Math.floor(id / 65536);
      all[at++] = corner(v, id % 65536);
      for (let c = 0; c < 3; c++) {
        const x = P[v * 3 + c]!;
        if (x < lo[c]!) lo[c] = x;
        if (x > hi[c]!) hi[c] = x;
      }
    }
    const span = (c: number): number => (hi[c]! - lo[c]!) * scale[c]!;
    const middle = (c: number): number => origin[c]! + ((lo[c]! + hi[c]!) / 2) * scale[c]!;
    tiles.push({ start, count: at - start, center: [middle(0), middle(1), middle(2)], radius: Math.hypot(span(0), span(1), span(2)) / 2 });
  }
  const position = new Uint16Array(from.length * 4);
  const sky = new Uint8Array(from.length * 4);
  from.forEach((v, k) => {
    for (let c = 0; c < 3; c++) position[k * 4 + c] = P[v * 3 + c]!;
    sky[k * 4] = (s.sky[v]! >> 1) * 2;
    sky[k * 4 + 2] = s.sky[v]! & 1 ? 255 : 0;
  });
  return { position, sky, index: all, tiles, from, piece };
}
