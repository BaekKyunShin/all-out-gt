import { makeRaster, type Raster } from '../../land/bake/raster.ts';

/**
 * 작은 바위 혹이 선 칸(1). 이만큼 작은 혹은 꼭대기까지 맨 바위다 — 둘레를 고른 면 방향(patches.ts CALM)만 보면 꼭대기를 흙으로 쳐서
 * 톱니 모양 경계가 생기고, 흙색이 벽을 따라 번져 녹은 밀랍처럼 보인다.
 */
const REACH = 9;
/** 어느 쪽으로든 REACH(m) 안에서 이만큼(m) 떨어지고, 그 거리의 가운데 값이 STEEP(m)보다 가까운 꼭대기만. 흙비탈의 원뿔 언덕은 이보다 완만하다. */
const TALL = 2.5;
const STEEP = 4;
/** 꼭대기 둘레 이만큼(m)에서 가장 높은 칸만 본다. */
const PEAK = 2.5;
/** 떨어진 자리보다 이만큼(m) 더 넓게. */
const MARGIN = 0.75;
const RAYS = 16;

export function knobs(h: Raster): Raster {
  const { w, h: rows, step, data } = h;
  const out = makeRaster(w, rows, step, h.x0, h.z0, 1, new Uint8Array(w * rows));
  const at = (i: number, j: number): number => data[Math.min(rows - 1, Math.max(0, Math.round(j))) * w + Math.min(w - 1, Math.max(0, Math.round(i)))]!;
  const rays = Array.from({ length: RAYS }, (_, k) => [Math.cos((k * 2 * Math.PI) / RAYS), Math.sin((k * 2 * Math.PI) / RAYS)] as const);
  const peak = Math.round(PEAK / step);
  const far = Math.round(REACH / step);
  const isPeak = (i: number, j: number, v: number): boolean => {
    for (let b = -peak; b <= peak; b++) for (let a = -peak; a <= peak; a++) {
      const o = at(i + a, j + b);
      // 높이가 같은 칸이 여럿이면 처음 것 하나만.
      if (o > v || (o === v && (b < 0 || (b === 0 && a < 0)))) return false;
    }
    return true;
  };
  for (let j = 0; j < rows; j++) for (let i = 0; i < w; i++) {
    const v = data[j * w + i]!;
    // 이웃보다 낮은 칸(거의 모두)을 먼저 거른다.
    if (v < at(i + 1, j) || v < at(i - 1, j) || v < at(i, j + 1) || v < at(i, j - 1) || !isPeak(i, j, v)) continue;
    const reach = rays.map(([x, z]) => {
      let q = 1;
      while (q <= far && v - at(i + x * q, j + z * q) < TALL) q++;
      return q * step;
    });
    if (Math.max(...reach) > REACH || [...reach].sort((a, b) => a - b)[RAYS / 2]! > STEEP) continue;
    for (let b = -far; b <= far; b++) for (let a = -far; a <= far; a++) {
      const turn = ((Math.atan2(b, a) / (2 * Math.PI) + 1) % 1) * RAYS;
      const k = Math.floor(turn);
      const edge = reach[k % RAYS]! + (reach[(k + 1) % RAYS]! - reach[k % RAYS]!) * (turn - k);
      if (Math.hypot(a, b) * step <= edge + MARGIN && i + a >= 0 && i + a < w && j + b >= 0 && j + b < rows) out.data[(j + b) * w + i + a] = 1;
    }
  }
  return out;
}

/** 혹의 바위가 얇은 층인 몫 0~1. rel = 층의 경계에서 잰 높이(m): 경계 가까이의 혹은 그 아래 턱과 같은 바위다(큰 절벽의 무늬는 사진 한 장이 30~90m라 작은 혹에 입히면 구겨진 천처럼 보인다). */
export const lowKnob = (rel: number): number => 1 - Math.min(1, Math.max(0, (rel - 8) / 3));
