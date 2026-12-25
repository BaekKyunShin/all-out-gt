import { codeInt, IntModel, RangeReader, RangeWriter, type Coder } from './rangeCoder.ts';

/** 땅의 높이 격자. */
export interface Heights {
  w: number;
  h: number;
  /** 칸 간격(m)과 첫 칸 가운데의 세계 좌표. */
  step: number;
  x0: number;
  z0: number;
  data: Float32Array;
}

export interface HeightsMeta {
  /** 담는 눈금(m). */
  unit: number;
  w: number;
  h: number;
  step: number;
  x0: number;
  z0: number;
}

/** 둘레의 거친 정도(이웃 차이의 합)를 나누는 자리: 고른 땅과 벽 가까이는 어긋남의 크기가 다르다. */
const ROUGH = [0, 1, 2, 4, 7, 11, 19, 33, 59, 109] as const;
const LEVEL = Uint8Array.from({ length: 256 }, (_, v) => {
  const k = ROUGH.findIndex((r) => v <= r);
  return k < 0 ? ROUGH.length : k;
});
const LEVELS = ROUGH.length + 1;
/** 한쪽으로 이만큼 더 거칠면 벽의 가장자리다: 벽을 따라간다. */
const WALL = 40;

const near = (a: number, b: number): number => (a > b ? a - b : b - a);

/** 칸마다 이웃에서 어림한 값과의 차이. 어림이 늘 한쪽으로 어긋나는 자리(문맥)는 그만큼 바로잡는다. want가 있으면 적고 없으면 읽는다. */
function walk(io: Coder, w: number, h: number, want?: Int32Array): Int32Array {
  const q = new Int32Array(w * h);
  const m = new IntModel(LEVELS * 3);
  /** 문맥마다 어긋남의 합(1/8 눈금)과 본 횟수. */
  const lean = new Int32Array(LEVELS * 16);
  const seen = new Int32Array(LEVELS * 16).fill(1);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const c = j * w + i;
    const west = i > 0 ? q[c - 1]! : j > 0 ? q[c - w]! : 0;
    const north = j > 0 ? q[c - w]! : west;
    const corner = i > 0 && j > 0 ? q[c - w - 1]! : north;
    const east = j > 0 && i + 1 < w ? q[c - w + 1]! : north;
    const across = near(west, i > 1 ? q[c - 2]! : west) + near(north, corner) + near(north, east);
    const down = near(west, corner) + near(north, j > 1 ? q[c - 2 * w]! : north) + near(east, j > 1 && i + 1 < w ? q[c - 2 * w + 1]! : east);
    let guess: number;
    if (down - across > WALL) guess = west;
    else if (across - down > WALL) guess = north;
    else {
      const hi = west > north ? west : north;
      const lo = west > north ? north : west;
      const plane = corner >= hi ? lo : corner <= lo ? hi : west + north - corner;
      guess = plane / 2 + (west + north) / 4 + (east - corner) / 8;
    }
    const level = LEVEL[Math.min(255, across + down)]!;
    const side = level * 16 + (north > guess ? 1 : 0) + (west > guess ? 2 : 0) + (corner > guess ? 4 : 0) + (east > guess ? 8 : 0);
    const mid = Math.round(guess + lean[side]! / seen[side]! / 8);
    const v = mid + codeInt(io, m, level * 3 + (north > mid ? 1 : north < mid ? 2 : 0), want ? want[c]! - mid : 0);
    lean[side]! += Math.round((v - guess) * 8);
    if (++seen[side]! > 255) {
      lean[side]! >>= 1;
      seen[side]! >>= 1;
    }
    q[c] = v;
  }
  return q;
}

/** 높이를 눈금(unit m)에 맞춰 담는다. 그 뒤로는 잃는 것이 없다. */
export function packHeights(m: Heights, unit: number): { bytes: Uint8Array; meta: HeightsMeta } {
  const io = new RangeWriter();
  walk(io, m.w, m.h, Int32Array.from(m.data, (v) => Math.round(v / unit)));
  return { bytes: io.finish(), meta: { unit, w: m.w, h: m.h, step: m.step, x0: m.x0, z0: m.z0 } };
}

export function unpackHeights(bytes: Uint8Array, { unit, w, h, step, x0, z0 }: HeightsMeta): Heights {
  return { w, h, step, x0, z0, data: Float32Array.from(walk(new RangeReader(bytes), w, h), (v) => v * unit) };
}
