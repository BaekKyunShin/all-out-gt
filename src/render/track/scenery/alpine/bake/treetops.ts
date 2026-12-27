import type { Raster } from '../../land/bake/raster.ts';

/** 표면 높이에서 찾은 꼭대기: 자리(m)와 키(m). */
export interface Treetop {
  x: number;
  z: number;
  h: number;
}

/** 세울 나무: 밑동 높이 y, 넓은 잎인지, 벽까지 거리 away(m), 시간대마다 해가 닿는 정도(산 그림자, 낮·노을·밤). */
export interface AlpsTree extends Treetop {
  y: number;
  leaf: boolean;
  away: number;
  lit: readonly number[];
}

/** 나무 높이 자료의 한 눈금(m): 값 = 높이 × 4. */
const UNIT = 0.25;
const MIN_HEIGHT = 3.5;
/** 표면의 거칠기(둘레 칸마다 이웃 평균과의 어긋남, 그 가운데 값, m): 지붕은 처마만 거칠고 나무는 온통 거칠다. */
const ROUGH = 0.6;

/** 5칸 둘레에서 가장 높고 표면이 거친 칸 = 나무 꼭대기. 잔가지 하나마다 꼭대기가 생기지 않게 살짝 흐린 높이로 견준다. */
export function findTreetops(c: Raster): Treetop[] {
  const { w, h } = c;
  const src = c.data;
  const soft = new Float32Array(w * h);
  const tmp = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 1; i < w - 1; i++) tmp[j * w + i] = src[j * w + i - 1]! * 0.25 + src[j * w + i]! * 0.5 + src[j * w + i + 1]! * 0.25;
  for (let j = 1; j < h - 1; j++) for (let i = 0; i < w; i++) soft[j * w + i] = tmp[(j - 1) * w + i]! * 0.25 + tmp[j * w + i]! * 0.5 + tmp[(j + 1) * w + i]! * 0.25;
  const out: Treetop[] = [];
  const R = 2;
  const around = new Float32Array(49);
  for (let j = 4; j < h - 4; j++) {
    for (let i = 4; i < w - 4; i++) {
      const k = j * w + i;
      const v = soft[k]!;
      if (v * UNIT < MIN_HEIGHT * 0.7) continue;
      let top = src[k]!;
      let peak = true;
      for (let b = -R; b <= R && peak; b++) {
        for (let a = -R; a <= R; a++) {
          if (a === 0 && b === 0) continue;
          const q = soft[k + b * w + a]!;
          // 같은 높이면 앞 칸 하나만 꼭대기로 친다.
          if (q > v || (q === v && b * w + a < 0)) {
            peak = false;
            break;
          }
          if (Math.abs(a) < 2 && Math.abs(b) < 2) top = Math.max(top, src[k + b * w + a]!);
        }
      }
      if (!peak || top * UNIT < MIN_HEIGHT) continue;
      let n = 0;
      for (let b = -3; b <= 3; b++) {
        for (let a = -3; a <= 3; a++) {
          const q = k + b * w + a;
          around[n++] = Math.abs(src[q - 1]! + src[q + 1]! + src[q - w]! + src[q + w]! - 4 * src[q]!);
        }
      }
      if (around.sort()[24]! * UNIT < ROUGH) continue;
      out.push({ x: c.x0 + i * c.step, z: c.z0 + j * c.step, h: top * UNIT });
    }
  }
  return out;
}

export interface Site {
  /** 땅 높이(m). */
  ground(x: number, z: number): number;
  /** 땅의 기울기(높이 ÷ 거리, 1 = 45°). */
  steep(x: number, z: number): number;
  /** 길 벽까지 거리(m, 벽 안이면 0 이하). */
  away(x: number, z: number): number;
  /** 가장 가까운 집 벽까지 거리(m, 집 안이면 0). */
  room(x: number, z: number): number;
  /** 코스에서 이 나무가 보이는가. */
  seen(x: number, z: number): boolean;
  /** 넓은 잎인 정도(0 침엽 ~ 1 활엽). */
  leaf(x: number, z: number): number;
  /** 시간대마다 해가 닿는 정도(0~1). */
  lit: readonly ((x: number, z: number) => number)[];
}

/** 추적 카메라가 벽을 넘지 않지만, 벽 바로 뒤 나무는 화면을 덮는다. */
export const CLEAR = 3;

/** 수관 반지름 ÷ 키(넓은 잎, 침엽): 이 안에 집 벽이 있으면 잎이 벽을 뚫는다. */
const CROWN = [0.28, 0.14] as const;

export function placeTrees(tops: readonly Treetop[], s: Site): AlpsTree[] {
  const out: AlpsTree[] = [];
  for (const { x, z, h } of tops) {
    const away = s.away(x, z);
    if (away < CLEAR || s.steep(x, z) > 1 || !s.seen(x, z)) continue;
    const leaf = s.leaf(x, z) > 0.5;
    if (s.room(x, z) < h * CROWN[leaf ? 0 : 1]) continue;
    out.push({ x, z, h, y: s.ground(x, z), leaf, away, lit: s.lit.map((f) => f(x, z)) });
  }
  return out.sort((a, b) => a.away - b.away);
}

/** 나무 하나: x·z·y(u16 × 3), 키(u8, 0.25m), 넓은 잎 1비트 + 시간대마다 해 2비트(u8). */
export const TREE_BYTES = 8;

export interface TreeBox {
  x0: number;
  z0: number;
  w: number;
  h: number;
  y0: number;
  dy: number;
}

export function packTrees(trees: readonly AlpsTree[], b: TreeBox): Uint8Array {
  const out = new Uint8Array(trees.length * TREE_BYTES);
  const view = new DataView(out.buffer);
  trees.forEach((t, k) => {
    const o = k * TREE_BYTES;
    view.setUint16(o, Math.round(((t.x - b.x0) / b.w) * 65535), true);
    view.setUint16(o + 2, Math.round(((t.z - b.z0) / b.h) * 65535), true);
    view.setUint16(o + 4, Math.round(((t.y - b.y0) / b.dy) * 65535), true);
    out[o + 6] = Math.min(255, Math.round(t.h * 4));
    out[o + 7] = (t.leaf ? 1 : 0) | t.lit.reduce((a, v, q) => a | (Math.round(v * 3) << (1 + q * 2)), 0);
  });
  return out;
}

export function unpackTrees(bytes: Uint8Array, b: TreeBox): Omit<AlpsTree, 'away'>[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: bytes.length / TREE_BYTES }, (_, k) => {
    const o = k * TREE_BYTES;
    return {
      x: b.x0 + (view.getUint16(o, true) / 65535) * b.w,
      z: b.z0 + (view.getUint16(o + 2, true) / 65535) * b.h,
      y: b.y0 + (view.getUint16(o + 4, true) / 65535) * b.dy,
      h: bytes[o + 6]! / 4,
      leaf: (bytes[o + 7]! & 1) === 1,
      lit: [1, 3, 5].map((q) => ((bytes[o + 7]! >> q) & 3) / 3),
    };
  });
}
