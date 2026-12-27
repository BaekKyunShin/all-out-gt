import type { Raster } from '../../land/bake/raster.ts';
import type { Skin } from './reduce.ts';
import type { Box } from './isosurface.ts';

/**
 * 먼 땅 메시는 코스에서 보이는 면만 남긴 것이라, 뜻밖의 자리에서 보면 빠진 면으로 하늘이 비친다 → 그 밑에 성긴 땅을 한 겹 받친다.
 * f칸마다 둘레까지 가장 낮은 높이를 고르고 drop(m)만큼 더 내린다: 진짜 땅 위로는 어디서도 올라오지 않는다. skip 안은 비운다.
 */
export function floorSkin(h: Raster, f: number, drop: number, skip: Box): Skin {
  const w = Math.floor(h.w / f);
  const n = Math.floor(h.h / f);
  const low = new Float32Array(w * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) {
    let v = Infinity;
    // 칸 하나 바깥까지 본다: 꼭짓점 사이를 이은 면이 그 사이의 골짜기보다 높지 않게.
    for (let b = Math.max(0, j * f - f); b < Math.min(h.h, (j + 2) * f); b++) for (let a = Math.max(0, i * f - f); a < Math.min(h.w, (i + 2) * f); a++) v = Math.min(v, h.data[b * h.w + a]!);
    low[j * w + i] = v - drop;
  }
  const step = f * h.step;
  const at = (i: number, j: number): [number, number, number] => [h.x0 + (i * f + (f - 1) / 2) * h.step, low[j * w + i]!, h.z0 + (j * f + (f - 1) / 2) * h.step];
  const position = new Float32Array(w * n * 3);
  const normal = new Float32Array(w * n * 3);
  for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) {
    const k = (j * w + i) * 3;
    position.set(at(i, j), k);
    const gx = (low[j * w + Math.min(w - 1, i + 1)]! - low[j * w + Math.max(0, i - 1)]!) / (2 * step);
    const gz = (low[Math.min(n - 1, j + 1) * w + i]! - low[Math.max(0, j - 1) * w + i]!) / (2 * step);
    const l = Math.hypot(gx, 1, gz);
    normal.set([-gx / l, 1 / l, -gz / l], k);
  }
  const index: number[] = [];
  for (let j = 0; j + 1 < n; j++) for (let i = 0; i + 1 < w; i++) {
    const [x, , z] = at(i, j);
    if (x + step > skip.x0 && x < skip.x1 && z + step > skip.z0 && z < skip.z1) continue;
    const a = j * w + i;
    index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
  }
  return { position, normal, need: new Float32Array(w * n).fill(20), index: Uint32Array.from(index) };
}
