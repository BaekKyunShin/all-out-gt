import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute } from 'three';
import type { CornerSigns } from '../../../../data/tracks/types';
import type { RibbonPoint, SignSpot } from './plan';

/**
 * 표지판의 생김새.
 * - swiss: 스위스의 곡선 화살표(검정 바탕에 흰 화살촉, 세로로 긴 5:7) — 기둥 둘.
 * - us: 미국의 갈매기표(W1-8, 노란 형광 반사지에 검정, 3:4) — 사각 기둥 둘.
 * - panel: 방호벽 위에 하나씩 떨어져 선 빨강 · 흰색 철판. 이어 붙이면 멀리서 줄무늬로 보이고 바다를 가린다.
 * - led: 방호벽 위의 전광판 띠. 화살표가 코너 쪽으로 흐른다.
 * 크기는 실제 규격의 비율을 지키되, 시속 200km에서 읽히게 두세 배로 키웠다.
 */
export type SignKind = CornerSigns;

export interface SignStyle {
  /** 판 하나(띠는 한 칸)의 폭과 높이(m). */
  size: readonly [number, number];
  /** 옆 노면에서 판 아래 끝까지(m). */
  bottom: number;
  /** 모서리 둥글기(m). */
  corner: number;
  /** 기둥 자리(판 가운데에서, m)와 굵기. */
  posts: readonly number[];
  post: 'pipe' | 'square';
  /** 띠의 칸 사이(m). 0이면 한 줄로 잇는다. */
  gap: number;
}

export const STYLES = {
  swiss: { size: [2, 2.8], bottom: 0.9, corner: 0.08, posts: [-0.55, 0.55], post: 'pipe', gap: 0 },
  us: { size: [1.95, 2.6], bottom: 1, corner: 0.13, posts: [-0.5, 0.5], post: 'square', gap: 0 },
  panel: { size: [3.4, 2.1], bottom: 1.01, corner: 0, posts: [], post: 'pipe', gap: 3.6 },
  led: { size: [0.96, 1.92], bottom: 1.03, corner: 0, posts: [], post: 'pipe', gap: 0 },
} as const satisfies Record<SignKind, SignStyle>;

/** 판 두께(m). */
const THICK = 0.035;
/** 전광판 · 철판 띠의 두께(m). 방호벽 윗면(0.35m) 안에 든다. 상자의 앞면은 글자면에서 띄운다: 붙이면 먼 직선 끝에서 둘이 번갈아 비친다. */
const DEPTH = 0.12;
const FACE_GAP = 0.05;

export interface SignGeometry {
  /** 글자면. aSign = 판 안의 자리 x · y(m, 가운데 0. 띠는 x가 진행거리) · 화살표 쪽(앞에서 볼 때 오른쪽 +1) · 판마다 다른 수(0~1). */
  face: BufferGeometry;
  /** 테 · 뒷면 · 기둥. */
  metal: BufferGeometry;
}

class Parts {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly sign: number[] = [];
  readonly index: number[] = [];

  get count(): number {
    return this.pos.length / 3;
  }

  /** g를 y축 둘레로 yaw 돌려 (x, y, z)에 놓는다. */
  place(g: BufferGeometry, x: number, y: number, z: number, yaw: number): void {
    const base = this.count;
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    for (let i = 0; i < p.count; i++) {
      this.pos.push(x + p.getX(i) * c + p.getZ(i) * s, y + p.getY(i), z - p.getX(i) * s + p.getZ(i) * c);
      this.nor.push(n.getX(i) * c + n.getZ(i) * s, n.getY(i), n.getZ(i) * c - n.getX(i) * s);
    }
    for (const i of g.index!.array) this.index.push(base + i);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    if (this.sign.length) g.setAttribute('aSign', new Float32BufferAttribute(this.sign, 4));
    g.setIndex(this.index);
    g.computeBoundingSphere();
    return g;
  }
}

/** 둥근 모서리 판의 둘레(시계 반대 방향). */
function outline(w: number, h: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  const steps = 5;
  for (const [cx, cy, a0] of [[w / 2 - r, h / 2 - r, 0], [r - w / 2, h / 2 - r, 1], [r - w / 2, r - h / 2, 2], [w / 2 - r, r - h / 2, 3]] as const) {
    for (let k = 0; k <= steps; k++) {
      const a = ((a0 + k / steps) * Math.PI) / 2;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return out;
}

/** 판의 옆 테와 뒷면(앞면이 z = 0). */
function plate(ring: readonly [number, number][]): BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const index: number[] = [];
  const n = ring.length;
  ring.forEach(([x0, y0], k) => {
    const [x1, y1] = ring[(k + 1) % n]!;
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    const [nx, ny] = [(y1 - y0) / l, (x0 - x1) / l];
    const b = pos.length / 3;
    pos.push(x0, y0, 0, x1, y1, 0, x1, y1, -THICK, x0, y0, -THICK);
    for (let i = 0; i < 4; i++) nor.push(nx, ny, 0);
    index.push(b, b + 2, b + 1, b, b + 3, b + 2);
  });
  const back = pos.length / 3;
  for (const [x, y] of ring) {
    pos.push(x, y, -THICK);
    nor.push(0, 0, -1);
  }
  for (let k = 1; k + 1 < n; k++) index.push(back, back + k + 1, back + k);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setIndex(index);
  return g;
}

/** 자리마다 다르지만 늘 같은 수(0~1). */
const seedOf = (i: number): number => (Math.imul(i + 1, 2654435761) >>> 0) / 4294967296;

export function boardGeometry(spots: readonly SignSpot[], style: SignStyle): SignGeometry {
  const [w, h] = style.size;
  const ring = outline(w, h, style.corner);
  const mid = style.bottom + h / 2;
  const back: BufferGeometry[] = [plate(ring)];
  // 뒤에서 판을 잡는 가로대 둘.
  for (const y of [-h * 0.3, h * 0.3]) back.push(new BoxGeometry(w * 0.86, 0.07, 0.03).translate(0, y, -THICK - 0.015));
  // 비탈에서도 발이 뜨지 않게 땅속까지 내린다.
  const foot = 1.6;
  const tall = foot + style.bottom + h * 0.86;
  for (const x of style.posts) {
    const g = style.post === 'pipe' ? new CylinderGeometry(0.038, 0.038, tall, 10) : new BoxGeometry(0.075, tall, 0.075);
    back.push(g.translate(x, tall / 2 - foot - mid, -THICK - 0.07));
  }
  const face = new Parts();
  const metal = new Parts();
  for (const b of spots) {
    const [c, s] = [Math.cos(b.yaw), Math.sin(b.yaw)];
    const base = face.count;
    for (const [x, y] of ring) {
      face.pos.push(b.x + x * c, b.y + mid + y, b.z - x * s);
      face.nor.push(s, 0, c);
      face.sign.push(x, y, b.arrow, seedOf(b.index));
    }
    for (let k = 1; k + 1 < ring.length; k++) face.index.push(base, base + k, base + k + 1);
    for (const g of back) metal.place(g, b.x, b.y + mid, b.z, b.yaw);
  }
  for (const g of back) g.dispose();
  return { face: face.build(), metal: metal.build() };
}

/** 띠의 진행거리 s에 있는 점. */
function along(points: readonly RibbonPoint[], s: number): { x: number; y: number; z: number } {
  let k = 0;
  while (k + 2 < points.length && points[k + 1]!.s < s) k++;
  const [a, b] = [points[k]!, points[k + 1]!];
  const t = (s - a.s) / (b.s - a.s);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

/** turn: 코너가 도는 쪽(왼쪽 +1). 바깥쪽 벽은 그 반대에 있다. */
export function ribbonGeometry(ribbons: readonly { points: readonly RibbonPoint[]; turn: 1 | -1 }[], style: SignStyle): SignGeometry {
  const [w, h] = style.size;
  const face = new Parts();
  const metal = new Parts();
  const pitch = w + style.gap;
  for (const { points, turn } of ribbons) {
    const total = points[points.length - 1]!.s;
    const cells = Math.floor((total + style.gap) / pitch + 1e-6);
    // 떨어져 서는 칸은 구간의 가운데에 맞춘다.
    const start = style.gap > 0 ? (total + style.gap - cells * pitch) / 2 : 0;
    for (let k = 0; k < cells; k++) {
      const a = along(points, start + k * pitch);
      const b = along(points, start + k * pitch + w);
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      // 진행 방향의 왼쪽 = (dz, −dx). 왼쪽 코너의 바깥 벽은 오른쪽에 있으니 앞면이 왼쪽을 본다.
      const [nx, nz] = [(turn * (b.z - a.z)) / len, (-turn * (b.x - a.x)) / len];
      const base = face.count;
      for (const [p, u] of [[a, k * w], [b, (k + 1) * w]] as const) {
        for (const v of [0, h]) {
          face.pos.push(p.x, p.y + style.bottom + v, p.z);
          face.nor.push(nx, 0, nz);
          face.sign.push(u, v - h / 2, 1, seedOf(points[0]!.index + k));
        }
      }
      // 앞에서 보면 왼쪽 코너의 벽은 진행 방향이 왼쪽이다.
      if (turn > 0) face.index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      else face.index.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      const yaw = Math.atan2(nx, nz);
      const [cx, cy, cz] = [(a.x + b.x) / 2, (a.y + b.y) / 2 + style.bottom + h / 2, (a.z + b.z) / 2];
      const box = (bw: number, bh: number, bd: number, x: number, y: number, z: number): void => {
        const g = new BoxGeometry(bw, bh, bd).translate(x, y, z);
        metal.place(g, cx, cy, cz, yaw);
        g.dispose();
      };
      box(len, h, DEPTH - FACE_GAP, 0, 0, -(DEPTH + FACE_GAP) / 2);
      // 위아래 테: 앞으로 조금 나온 알루미늄 틀.
      box(len, 0.05, DEPTH + 0.02, 0, h / 2 + 0.02, -DEPTH / 2 + 0.01);
      box(len, 0.05, DEPTH + 0.02, 0, -h / 2 - 0.02, -DEPTH / 2 + 0.01);
      const alone = style.gap > 0;
      if (alone || k === 0) box(0.05, h + 0.09, DEPTH + 0.02, turn * (len / 2 + 0.02), 0, -DEPTH / 2 + 0.01);
      if (alone || k === cells - 1) box(0.05, h + 0.09, DEPTH + 0.02, -turn * (len / 2 + 0.02), 0, -DEPTH / 2 + 0.01);
      // 받침: 이어진 띠는 방호벽 윗면을 딛고, 떨어진 판은 두 다리를 노면 높이까지 내린다(바다 쪽 방호벽은 0.12m로 낮다 — 높은 벽에서는 벽 속에 묻힌다).
      const leg = (x: number, down: number): void => box(0.08, h + down, 0.07, x, -down / 2, -DEPTH - 0.04);
      if (alone) for (const side of [-1, 1]) leg(side * (len / 2 - 0.45), style.bottom);
      else if (k % 2 === 0) leg(turn * (len / 2 - 0.1), 0.2);
    }
  }
  return { face: face.build(), metal: metal.build() };
}
