import type { Heights } from '../land/heightCodec';
import { WorkPool } from '../land/workPool';
import { shadeOf } from './shade';

export interface Ground {
  near: Heights;
  far: Heights;
}

/** 한 해의 자리의 그늘 높이(이 높이 아래는 그늘). */
export interface Shades {
  /** 가까운 땅(m): 그 자리에 해가 닿는지 묻는 데 쓴다. */
  line: Float32Array;
  /** 그림에 올릴 반정밀도 값: 가까운 땅과 먼 땅. */
  near: Uint16Array;
  far: Uint16Array;
}

/** 코스 둘레 밖에서 온 그늘을 더한다(높은 쪽): 해가 낮으면 1km 밖의 절벽도 길에 그늘을 드리운다. 가장자리 가까이는 제 격자가 못 본 것이다. */
function under(near: Heights, line: Float32Array, far: Heights, shade: Float32Array): void {
  for (let j = 0; j < near.h; j++) {
    const v = (near.z0 + j * near.step - far.z0) / far.step;
    const b = Math.floor(v);
    const g = v - b;
    for (let i = 0; i < near.w; i++) {
      const u = (near.x0 + i * near.step - far.x0) / far.step;
      const a = Math.floor(u);
      const f = u - a;
      const k = b * far.w + a;
      const s = (shade[k]! * (1 - f) + shade[k + 1]! * f) * (1 - g) + (shade[k + far.w]! * (1 - f) + shade[k + far.w + 1]! * f) * g;
      const o = j * near.w + i;
      // 성긴 격자는 가까운 벽을 두껍게 본다 → 이 자리의 땅보다 낮으면(볕이면) 건드리지 않고, 넉넉히 낮춰 더한다.
      if (s - 3 > line[o]!) line[o] = s - 3;
    }
  }
}

const [BASE, SHIFT] = [new Uint16Array(512), new Uint8Array(512)];
for (let i = 0; i < 256; i++) {
  const e = i - 127;
  const [base, shift] = e < -27 ? [0, 24] : e < -14 ? [0x0400 >> (-e - 14), -e - 1] : e <= 15 ? [(e + 15) << 10, 13] : e < 128 ? [0x7c00, 24] : [0x7c00, 13];
  BASE[i] = base;
  BASE[i | 0x100] = base | 0x8000;
  SHIFT[i] = SHIFT[i | 0x100] = shift;
}

/** 반정밀도(16비트)로. three의 DataUtils와 같은 셈 — 워커에 three를 싣지 않으려고 따로 둔다. */
export function toHalf(values: Float32Array): Uint16Array {
  const bits = new Uint32Array(values.buffer, values.byteOffset, values.length);
  const out = new Uint16Array(values.length);
  for (let k = 0; k < bits.length; k++) {
    const e = bits[k]! >>> 23;
    out[k] = BASE[e]! + ((bits[k]! & 0x7fffff) >> SHIFT[e]!);
  }
  return out;
}

export function shadesOf({ near, far }: Ground, azimuth: number, elevation: number): Shades {
  const distant = shadeOf(far, azimuth, elevation);
  const line = shadeOf(near, azimuth, elevation);
  under(near, line, far, distant);
  return { line, near: toHalf(line), far: toHalf(distant) };
}

/** ground는 처음 한 번만 보낸다(약 20MB). */
export interface ShadeJob {
  ground?: Ground;
  azimuth: number;
  elevation: number;
}

/** 땅을 기억해 두고 해의 자리마다 셈한다. */
export function shadeDesk(): (job: ShadeJob) => Promise<Shades> {
  let kept: Ground | undefined;
  return async ({ ground, azimuth, elevation }) => {
    kept = ground ?? kept;
    if (!kept) throw new Error('땅을 받지 못했다');
    return shadesOf(kept, azimuth, elevation);
  };
}

/** 그늘 셈을 맡는 워커 하나(화면을 그리는 스레드에서 하면 시간대를 바꿀 때마다 0.07초 멈춘다). */
export class ShadePool extends WorkPool<ShadeJob, Shades> {
  constructor() {
    super({ size: 1, run: shadeDesk(), make: () => new Worker(new URL('./shades.worker.ts', import.meta.url), { type: 'module' }) });
  }
}
