import type { LandParts, LandPlace } from './landFile.ts';

/** 땅 위의 한 자리: 높이 · 면 방향 · 하늘이 보이는 몫(0~1). */
export interface Footing {
  y: number;
  nx: number;
  ny: number;
  nz: number;
  open: number;
}

/** 삼각형을 찾는 네모 칸(m). */
const CELL = 8;

/**
 * 게임이 그리는 땅 메시에서 자리마다의 높이를 읽는다. 구운 높이 격자는 줄이기 전의 땅이라 메시와 수십 cm 어긋난다
 * → 덤불이 뜨거나 묻히지 않게, 품질마다 다른 제 메시에서 찾는다.
 */
export class Foothold {
  private readonly soil: LandParts['soil'];
  private readonly place: LandPlace;
  private readonly x0: number;
  private readonly z0: number;
  private readonly w: number;
  private readonly h: number;
  /** 칸마다 닿는 삼각형: start[c]부터 start[c + 1]까지의 list. */
  private readonly start: Uint32Array;
  private readonly list: Uint32Array;

  constructor(soil: LandParts['soil'], place: LandPlace) {
    this.soil = soil;
    this.place = place;
    const { position: p, index } = soil;
    const [ox, , oz] = place.origin;
    const [sx, , sz] = place.scale;
    let [ax, az, bx, bz] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const v of index) {
      ax = Math.min(ax, p[v * 4]!);
      bx = Math.max(bx, p[v * 4]!);
      az = Math.min(az, p[v * 4 + 2]!);
      bz = Math.max(bz, p[v * 4 + 2]!);
    }
    this.x0 = ox! + ax * sx!;
    this.z0 = oz! + az * sz!;
    this.w = index.length ? Math.floor(((bx - ax) * sx!) / CELL) + 1 : 0;
    this.h = index.length ? Math.floor(((bz - az) * sz!) / CELL) + 1 : 0;
    const each = (t: number, use: (cell: number) => void): void => {
      const [a, b, c] = [index[t]! * 4, index[t + 1]! * 4, index[t + 2]! * 4];
      const i = (v: number): number => Math.floor((ox! + v * sx! - this.x0) / CELL);
      const j = (v: number): number => Math.floor((oz! + v * sz! - this.z0) / CELL);
      const [i0, i1] = [i(Math.min(p[a]!, p[b]!, p[c]!)), i(Math.max(p[a]!, p[b]!, p[c]!))];
      const [j0, j1] = [j(Math.min(p[a + 2]!, p[b + 2]!, p[c + 2]!)), j(Math.max(p[a + 2]!, p[b + 2]!, p[c + 2]!))];
      for (let y = j0; y <= j1; y++) for (let x = i0; x <= i1; x++) use(y * this.w + x);
    };
    this.start = new Uint32Array(this.w * this.h + 1);
    for (let t = 0; t < index.length; t += 3) each(t, (c) => this.start[c + 1]!++);
    for (let c = 0; c < this.w * this.h; c++) this.start[c + 1]! += this.start[c]!;
    const fill = this.start.slice(0, -1);
    this.list = new Uint32Array(this.start[this.w * this.h] ?? 0);
    for (let t = 0; t < index.length; t += 3) each(t, (c) => (this.list[fill[c]!++] = t));
  }

  /** 이 자리에 땅이 없으면 undefined. 여러 겹이면 맨 위. */
  at(x: number, z: number): Footing | undefined {
    const i = Math.floor((x - this.x0) / CELL);
    const j = Math.floor((z - this.z0) / CELL);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return undefined;
    const { position: p, normal: n, sky, index } = this.soil;
    const [ox, oy, oz] = this.place.origin;
    const [sx, sy, sz] = this.place.scale;
    // 눈금 좌표에서 찾는다.
    const u = (x - ox!) / sx!;
    const v = (z - oz!) / sz!;
    let best: Footing | undefined;
    const cell = j * this.w + i;
    for (let k = this.start[cell]!; k < this.start[cell + 1]!; k++) {
      const t = this.list[k]!;
      const [a, b, c] = [index[t]! * 4, index[t + 1]! * 4, index[t + 2]! * 4];
      const [ax, az] = [p[a]!, p[a + 2]!];
      const [ex, ez, fx, fz] = [p[b]! - ax, p[b + 2]! - az, p[c]! - ax, p[c + 2]! - az];
      const area = ex * fz - fx * ez;
      if (area === 0) continue;
      const r = ((u - ax) * fz - fx * (v - az)) / area;
      const s = (ex * (v - az) - (u - ax) * ez) / area;
      if (r < -1e-6 || s < -1e-6 || r + s > 1 + 1e-6) continue;
      const mix = (q: ArrayLike<number>, o: number): number => q[a + o]! * (1 - r - s) + q[b + o]! * r + q[c + o]! * s;
      const y = oy! + mix(p, 1) * sy!;
      if (best && best.y >= y) continue;
      const [nx, ny, nz] = [mix(n, 0), mix(n, 1), mix(n, 2)];
      const l = Math.hypot(nx, ny, nz) || 1;
      best = { y, nx: nx / l, ny: ny / l, nz: nz / l, open: mix(sky, 0) / 255 };
    }
    return best;
  }
}
