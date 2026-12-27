import type { Raster } from '../../land/bake/raster.ts';
import type { Eye } from '../../land/bake/viewshed.ts';

type V3 = readonly [number, number, number];

/** 성긴 칸(m): 시선이 이 칸의 가장 높은 땅보다 위로 지나면 한 번에 건너뛴다. */
const LEAP = 8;
/** 땅을 이만큼(m) 낮춰 견준다: 제 벽의 거친 면이 스스로를 가리지 않게. */
const SLACK = 0.7;

/**
 * 면이 코스에서 보이는지, 보인다면 화면 한 픽셀이 몇 m인지. 높이 격자 위에서 시선을 하나씩 훑는다.
 * 격자의 viewshed(알프스)는 칸마다 값 하나라 높은 벽의 위와 아래를 가르지 못한다 → 벽은 점마다 본다.
 */
export class Sight {
  private readonly h: Raster;
  private readonly eyes: readonly Eye[];
  private readonly pixel: number;
  private readonly top: Float32Array;
  private readonly tw: number;
  private readonly th: number;

  constructor(h: Raster, eyes: readonly Eye[], pixel: number) {
    this.h = h;
    this.eyes = eyes;
    this.pixel = pixel;
    const cells = LEAP / h.step;
    this.tw = Math.ceil(h.w / cells);
    this.th = Math.ceil(h.h / cells);
    this.top = new Float32Array(this.tw * this.th).fill(-Infinity);
    for (let j = 0; j < h.h; j++) for (let i = 0; i < h.w; i++) {
      const k = Math.floor(j / cells) * this.tw + Math.floor(i / cells);
      if (h.data[j * h.w + i]! > this.top[k]!) this.top[k] = h.data[j * h.w + i]!;
    }
  }

  /** p에서 가까운 차례로 놓은 눈 번호(가까운 것이 보이면 먼 것은 볼 필요가 없다). 한 덩어리의 점들이 같이 쓴다. */
  order(p: V3): number[] {
    return this.eyes.map((e, k) => [k, (e.x - p[0]) ** 2 + (e.y - p[1]) ** 2 + (e.z - p[2]) ** 2] as const).sort((a, b) => a[1] - b[1]).map(([k]) => k);
  }

  /** 화면 한 픽셀이 덮는 길이(m, 어느 눈에서도 안 보이면 무한대). */
  need(p: V3, n: V3, order: readonly number[] = this.order(p)): number {
    let best = Infinity;
    for (const k of order) {
      const e = this.eyes[k]!;
      const dx = e.x - p[0];
      const dy = e.y - p[1];
      const dz = e.z - p[2];
      const d = Math.hypot(dx, dy, dz);
      if (d >= best) continue;
      // 살짝 등진 면까지는 센다(꼭짓점 하나의 방향이 삼각형을 다 말해 주지 않는다).
      if (dx * n[0] + dy * n[1] + dz * n[2] < -0.15 * d) continue;
      if (this.clear(p, dx / d, dy / d, dz / d, d)) best = d;
    }
    return best * this.pixel;
  }

  private clear(p: V3, ux: number, uy: number, uz: number, d: number): boolean {
    const { data, w, h, step, x0, z0 } = this.h;
    const flat = Math.hypot(ux, uz);
    if (flat < 1e-4) return true;
    const near = 0.9 * step;
    const cells = LEAP / step;
    for (let t = 1.2 / Math.max(flat, 0.3); t < d - 0.5; ) {
      const u = (p[0] + ux * t - x0) / step;
      const v = (p[2] + uz * t - z0) / step;
      const i = Math.round(u);
      const j = Math.round(v);
      if (i < 0 || j < 0 || i >= w || j >= h) {
        t += LEAP;
        continue;
      }
      const y = p[1] + uy * t;
      const a = Math.floor(i / cells);
      const b = Math.floor(j / cells);
      if (this.top[b * this.tw + a]! < y - Math.max(0, -uy) * LEAP * 1.5) {
        // 이 성긴 칸을 벗어날 때까지.
        const ex = ux > 0 ? ((a + 1) * cells - 0.5 - u) / ux : ux < 0 ? (a * cells - 0.5 - u) / ux : Infinity;
        const ez = uz > 0 ? ((b + 1) * cells - 0.5 - v) / uz : uz < 0 ? (b * cells - 0.5 - v) / uz : Infinity;
        t += Math.max(near / flat, Math.min(ex, ez) * step + 0.01);
        continue;
      }
      if (data[j * w + i]! - SLACK > y) return false;
      t += near / flat;
    }
    return true;
  }
}
