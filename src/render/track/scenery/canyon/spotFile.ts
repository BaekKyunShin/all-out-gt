import { codeInt, IntModel, probabilities, RangeReader, RangeWriter, type Coder } from '../land/rangeCoder.ts';

/** 땅에 놓는 것 하나(덤불·바위): 자리(m) · 크기(m) · 종류(0~7). 높이는 담지 않는다 — 게임이 제 땅 메시에서 읽는다. */
export interface Spot {
  x: number;
  z: number;
  h: number;
  kind: number;
}

export interface SpotBox {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** 네모 칸 한 변(m)과 그 안의 눈금 수(1/8m), 크기의 눈금(m). */
const TILE = 16;
const STEPS = 128;
const SIZE = 1 / 32;
const KINDS = 8;

/** 네모마다 개수, 그 안에서는 x 차례로 놓고 앞의 것과의 차이만 적는다. src가 있으면 적고 없으면 읽는다. */
function walk(io: Coder, { x0, z0, x1, z1 }: SpotBox, src?: readonly Spot[]): Spot[] {
  const w = Math.ceil((x1 - x0) / TILE);
  const h = Math.ceil((z1 - z0) / TILE);
  const bins = new Map<number, { a: number; b: number; s: number; kind: number }[]>();
  for (const p of src ?? []) {
    const u = Math.min(w * STEPS - 1, Math.max(0, Math.floor(((p.x - x0) / TILE) * STEPS)));
    const v = Math.min(h * STEPS - 1, Math.max(0, Math.floor(((p.z - z0) / TILE) * STEPS)));
    const t = Math.floor(v / STEPS) * w + Math.floor(u / STEPS);
    const one = { a: u % STEPS, b: v % STEPS, s: Math.round(p.h / SIZE), kind: p.kind };
    const bin = bins.get(t);
    if (bin) bin.push(one);
    else bins.set(t, [one]);
  }
  const counts = new IntModel(12);
  const gaps = new IntModel(16);
  const sizes = new IntModel(KINDS);
  const kinds = probabilities(KINDS * KINDS);
  const typical = new Int32Array(KINDS).fill(20);
  const row = new Int32Array(w);
  const out: Spot[] = [];
  let lastKind = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const list = bins.get(j * w + i)?.sort((p, q) => p.a - q.a || p.b - q.b) ?? [];
    // 개수는 왼쪽·위 네모와 비슷하다.
    const guess = ((i > 0 ? row[i - 1]! : 0) + row[i]! + 1) >> 1;
    const n = guess + codeInt(io, counts, Math.min(11, guess), list.length - guess);
    row[i] = n;
    let a = 0;
    for (let k = 0; k < n; k++) {
      const p = list[k];
      // 남은 수로 나눈 만큼 떨어져 있을 것이다.
      const gap = Math.floor((STEPS - a) / (n - k + 1));
      a += codeInt(io, gaps, Math.min(15, 32 - Math.clz32(gap)), p ? p.a - a : 0);
      const b = io.raw(7, p?.b ?? 0);
      let node = 1;
      for (let bit = 2; bit >= 0; bit--) node = node * 2 + io.bit(kinds, lastKind * KINDS + node, ((p?.kind ?? 0) >> bit) & 1);
      const kind = node - KINDS;
      lastKind = kind;
      const s = typical[kind]! + codeInt(io, sizes, kind, p ? p.s - typical[kind]! : 0);
      typical[kind] = Math.round((typical[kind]! * 15 + s) / 16);
      out.push({ x: x0 + (i + (a + 0.5) / STEPS) * TILE, z: z0 + (j + (b + 0.5) / STEPS) * TILE, h: s * SIZE, kind });
    }
  }
  return out;
}

export function packSpots(list: readonly Spot[], box: SpotBox): Uint8Array {
  const io = new RangeWriter();
  walk(io, box, list);
  return io.finish();
}

export const unpackSpots = (bytes: Uint8Array, box: SpotBox): Spot[] => walk(new RangeReader(bytes), box);
