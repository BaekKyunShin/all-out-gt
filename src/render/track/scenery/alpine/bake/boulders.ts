import type { Carved } from '../../land/bake/carve.ts';
import { sample } from '../../land/bake/raster.ts';

export interface Boulder {
  x: number;
  /** 땅 높이. */
  y: number;
  z: number;
  /** 돌린 각(라디안). */
  yaw: number;
  /** 가장 긴 변(m). */
  size: number;
  /** 바위 모양 번호(1은 납작한 것 — 크고 완만한 곳에만, 작거나 비탈이면 밑이 들려 보인다). */
  kind: number;
  /** 앉은 땅의 노멀(x·z). */
  nx: number;
  nz: number;
}

/** 자리를 고르는 칸(m). */
const CELL = 1.6;
const REACH = 45;
/** 벽 바깥면에서 비워 둘 틈(m). */
const CLEAR = 2;

function hash(i: number, j: number, salt: number): number {
  let h = Math.imul(i ^ 0x5bd1e995, 0x27d4eb2d) ^ Math.imul(j + 7919, 0x165667b1) ^ Math.imul(salt + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** 깎은 벽 밑(굴러 떨어진 바위, 몇 군데에 몰린다)과 길가 풀밭(드문드문)의 바위 자리. 모델은 두 가지, 큰 것은 드물다. */
export function findBoulders(c: Pick<Carved, 'height' | 'cut' | 'away'>): Boulder[] {
  const { height, away } = c;
  const out: Boulder[] = [];
  const w = Math.floor((height.w - 13) / (CELL / height.step));
  const h = Math.floor((height.h - 13) / (CELL / height.step));
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = height.x0 + 6 + (i + hash(i, j, 0)) * CELL;
      const z = height.z0 + 6 + (j + hash(i, j, 1)) * CELL;
      const d = sample(away, x, z);
      if (d <= CLEAR || d >= REACH) continue;
      const y = sample(height, x, z);
      const dx = (sample(height, x + 1, z) - sample(height, x - 1, z)) / 2;
      const dz = (sample(height, x, z + 1) - sample(height, x, z - 1)) / 2;
      const run = Math.hypot(dx, dz);
      if (run > 0.85) continue;
      const up = Math.hypot(1, run);
      // 위쪽으로 6m 가면 얼마나 높은가: 벽 밑이면 크다.
      const rise = run > 0.05 ? sample(height, x + (dx / run) * 6, z + (dz / run) * 6) - y : 0;
      const foot = Math.min(1, Math.max(0, (rise - 3.6) / 2));
      // 떨어진 바위는 고르게 깔리지 않고 24m쯤마다 무더기로.
      const pile = hash(Math.floor(x / 24), Math.floor(z / 24), 2) ** 2;
      if (hash(i, j, 3) >= 0.004 + foot * 1.5 * pile) continue;
      const size = 0.4 + 2.2 * hash(i, j, 4) ** 2.6 + foot * 0.2;
      if (d - size * 0.6 <= CLEAR) continue;
      out.push({ x, y, z, yaw: hash(i, j, 5) * Math.PI * 2, size, kind: size > 1 && run < 0.5 && hash(i, j, 6) < 0.5 ? 1 : 0, nx: -dx / up, nz: -dz / up });
    }
  }
  return out;
}

const UNIT = 16;

/** 바위마다 12바이트: i16 x·y·z(1/16m) · u16 각 · u8 크기(1/64m) · u8 모양 · i8 땅 노멀 x·z. */
export function packBoulders(list: readonly Boulder[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(list.length * 12);
  const v = new DataView(bytes.buffer);
  list.forEach((b, k) => {
    const o = k * 12;
    v.setInt16(o, Math.round(b.x * UNIT), true);
    v.setInt16(o + 2, Math.round(b.y * UNIT), true);
    v.setInt16(o + 4, Math.round(b.z * UNIT), true);
    v.setUint16(o + 6, Math.min(65535, Math.round((b.yaw / (Math.PI * 2)) * 65536)), true);
    v.setUint8(o + 8, Math.min(255, Math.round(b.size * 64)));
    v.setUint8(o + 9, b.kind);
    v.setInt8(o + 10, Math.round(b.nx * 127));
    v.setInt8(o + 11, Math.round(b.nz * 127));
  });
  return bytes;
}

export function unpackBoulders(bytes: Uint8Array): Boulder[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: Math.floor(bytes.length / 12) }, (_, k) => {
    const o = k * 12;
    return {
      x: v.getInt16(o, true) / UNIT,
      y: v.getInt16(o + 2, true) / UNIT,
      z: v.getInt16(o + 4, true) / UNIT,
      yaw: (v.getUint16(o + 6, true) / 65536) * Math.PI * 2,
      size: v.getUint8(o + 8) / 64,
      kind: v.getUint8(o + 9),
      nx: v.getInt8(o + 10) / 127,
      nz: v.getInt8(o + 11) / 127,
    };
  });
}
