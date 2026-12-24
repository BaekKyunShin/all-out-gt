/**
 * 집 모델 짓기(굽기 전용): 실제 집 스캔을 면마다 정면에서 찍은 사진(그림 칸)과, 그 사진을 입힐 단순한 집(벽·지붕·난간).
 * 좌표는 스캔을 바로 세운 자리 그대로다: +z 앞 박공 · 용마루는 z축 · 단위 m.
 */
export type Vec3 = [number, number, number];
export type Rect = { x: number; y: number; w: number; h: number };

/** 면 하나(볼록 다각형, 바깥에서 보아 반시계). 그림은 자기 이름의 칸, like가 있으면 그 칸을 같이 쓴다. */
export type Face = {
  name: string;
  pts: Vec3[];
  like?: string;
  /** 그림 좌우 뒤집기. */
  flip?: boolean;
  /** 그림의 맨 아랫줄만 읽는다(땅속으로 이어지는 벽). */
  hem?: boolean;
  /** 지붕 끝 판: 눈이 오면 위쪽 절반이 눈 두께로 하얘진다. */
  edge?: boolean;
  /** 밝기(처마 밑처럼 늘 그늘인 면). */
  shade?: number;
};

export type Frame = { n: Vec3; u: Vec3; v: Vec3; /** [u0, u1, v0, v1] */ rect: [number, number, number, number]; depth: number };

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a);
  return [a[0] / l + 0, a[1] / l + 0, a[2] / l + 0]; // + 0: 음의 0을 없앤다.
};

/** 면을 정면으로 보는 틀: u 오른쪽, v 위(지붕은 용마루 쪽), n 바깥. */
export function frameOf(face: Pick<Face, 'pts'>): Frame {
  const { pts } = face;
  const sum: Vec3 = [0, 0, 0];
  for (let k = 0; k < pts.length; k++) {
    const c = cross(pts[k]!, pts[(k + 1) % pts.length]!);
    for (const q of [0, 1, 2] as const) sum[q] += c[q];
  }
  const n = unit(sum);
  const u = Math.abs(n[1]) > 0.999 ? ([1, 0, 0] as Vec3) : unit(cross([0, 1, 0], n));
  const v = unit(cross(n, u));
  const us = pts.map((p) => dot(p, u));
  const vs = pts.map((p) => dot(p, v));
  return { n, u, v, rect: [Math.min(...us) + 0, Math.max(...us) + 0, Math.min(...vs) + 0, Math.max(...vs) + 0], depth: dot(pts[0]!, n) };
}

const facing = (face: Face, out: Vec3): Face => (dot(frameOf(face).n, out) < 0 ? { ...face, pts: [...face.pts].reverse() } : face);

const SIDES = { front: [0, 0, 1], back: [0, 0, -1], right: [1, 0, 0], left: [-1, 0, 0] } satisfies Record<string, Vec3>;

/** 곧은 벽. pts는 앞뒤 벽이면 [x, y], 옆벽이면 [z, y]. */
export function wall(name: string, side: keyof typeof SIDES, at: number, pts: [number, number][]): Face {
  const across = side === 'front' || side === 'back';
  return facing({ name, pts: pts.map(([a, y]) => (across ? [a, y, at] : [at, y, a])) }, SIDES[side]);
}

/** 지붕 한쪽 비탈: 윗면(첫째)·밑면·처마 끝·앞뒤 박공 끝. 용마루·처마는 윗면의 [x, y]. */
export function roof(name: string, o: { ridge: [number, number]; eave: [number, number]; z: [number, number]; thick: number; trim?: string }): Face[] {
  const { ridge: [rx, ry], eave: [ex, ey], z: [z0, z1], thick: t } = o;
  const out: Vec3 = [Math.sign(ex - rx), 0, 0];
  const trim = o.trim ? { like: o.trim } : {};
  const quad = (part: string, n: Vec3, pts: Vec3[], shade = 1): Face => facing({ name: `${name}${part}`, pts, ...(part ? { ...trim, shade } : {}), ...(part && part !== '-under' ? { edge: true } : {}) }, n);
  return [
    quad('', [0, 1, 0], [[rx, ry, z1], [ex, ey, z1], [ex, ey, z0], [rx, ry, z0]]),
    quad('-under', [0, -1, 0], [[rx, ry - t, z1], [ex, ey - t, z1], [ex, ey - t, z0], [rx, ry - t, z0]], 0.42),
    quad('-eave', out, [[ex, ey, z1], [ex, ey - t, z1], [ex, ey - t, z0], [ex, ey, z0]], 0.9),
    quad('-front', [0, 0, 1], [[rx, ry, z1], [ex, ey, z1], [ex, ey - t, z1], [rx, ry - t, z1]], 0.9),
    quad('-back', [0, 0, -1], [[rx, ry, z0], [ex, ey, z0], [ex, ey - t, z0], [rx, ry - t, z0]], 0.9),
  ];
}

type Side6 = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

/** 상자(굴뚝·난간). lo~hi, skip은 만들지 않을 면. */
export function box3(name: string, lo: Vec3, hi: Vec3, o: { like: string; skip?: Side6[]; shade?: Partial<Record<Side6, number>>; as?: Partial<Record<Side6, string>> }): Face[] {
  const [a, b, c] = lo;
  const [d, e, f] = hi;
  const all: [Side6, Vec3, Vec3[]][] = [
    ['front', [0, 0, 1], [[a, b, f], [d, b, f], [d, e, f], [a, e, f]]],
    ['back', [0, 0, -1], [[a, b, c], [d, b, c], [d, e, c], [a, e, c]]],
    ['right', [1, 0, 0], [[d, b, c], [d, b, f], [d, e, f], [d, e, c]]],
    ['left', [-1, 0, 0], [[a, b, c], [a, b, f], [a, e, f], [a, e, c]]],
    ['top', [0, 1, 0], [[a, e, c], [d, e, c], [d, e, f], [a, e, f]]],
    ['bottom', [0, -1, 0], [[a, b, c], [d, b, c], [d, b, f], [a, b, f]]],
  ];
  return all.filter(([side]) => !o.skip?.includes(side)).map(([side, n, pts]) => facing({ name: `${name}-${side}`, pts, like: o.as?.[side] ?? o.like, shade: o.shade?.[side] ?? 1 }, n));
}

/** 벽 아래로 땅속까지 이어지는 치마. 비탈에 서도 밑이 뜨지 않는다. */
export function skirt(face: Face, down: number): Face {
  const y = Math.min(...face.pts.map((p) => p[1]));
  const low = face.pts.filter((p) => p[1] < y + 1e-6);
  const [a, b] = [low[0]!, low[low.length - 1]!];
  const { n } = frameOf(face);
  return facing({ name: `${face.name}-skirt`, pts: [a, b, [b[0], y - down, b[2]], [a[0], y - down, a[2]]], like: face.like ?? face.name, hem: true, ...(face.flip ? { flip: true } : {}) }, n);
}

/** 크기 목록을 너비 안에 선반처럼 채운다(키 큰 것부터). 사이는 gap만큼 띄운다. */
export function packRects(sizes: readonly [number, number][], width: number, gap: number): { at: [number, number][]; height: number } {
  const at: [number, number][] = sizes.map(() => [0, 0]);
  const order = sizes.map((_, k) => k).sort((a, b) => sizes[b]![1] - sizes[a]![1]);
  const shelves: { y: number; h: number; x: number }[] = [];
  let height = 0;
  for (const k of order) {
    const [w, h] = sizes[k]!;
    let s = shelves.find((q) => q.x + w <= width && h <= q.h);
    if (!s) {
      s = { y: shelves.length ? height + gap : 0, h, x: 0 };
      shelves.push(s);
      height = s.y + h;
    }
    at[k] = [s.x, s.y];
    s.x += w + gap;
  }
  return { at, height };
}

export type HouseGeometry = { position: number[]; normal: number[]; uv: number[]; shade: number[]; /** 눈 덮개(지붕 끝 판의 위 1, 아래 0). */ cap: number[]; index: number[] };

/** 면들을 삼각형으로. place는 그림 칸(픽셀, 왼쪽 위 기준), size는 그림 크기, origin은 새 원점. */
export function build(faces: readonly Face[], place: ReadonlyMap<string, Rect>, size: number, origin: { x: number; y: number; z: number }): HouseGeometry {
  const g: HouseGeometry = { position: [], normal: [], uv: [], shade: [], cap: [], index: [] };
  for (const face of faces) {
    const slot = place.get(face.like ?? face.name);
    if (!slot) throw new Error(`그림 칸 없음: ${face.like ?? face.name}`);
    const { n, u, v, rect: [u0, u1, v0, v1] } = frameOf(face);
    const first = g.position.length / 3;
    for (const p of face.pts) {
      const s = (dot(p, u) - u0) / (u1 - u0);
      const t = (v1 - dot(p, v)) / (v1 - v0);
      g.position.push(p[0] - origin.x, p[1] - origin.y, p[2] - origin.z);
      g.normal.push(...n);
      g.uv.push((slot.x + (face.flip ? 1 - s : s) * slot.w) / size, (slot.y + (face.hem ? slot.h - 1 : t * slot.h)) / size);
      g.shade.push(face.shade ?? 1);
      g.cap.push(face.edge && face.pts.some((q) => q[0] === p[0] && q[2] === p[2] && q[1] < p[1]) ? 1 : 0);
    }
    for (let k = 2; k < face.pts.length; k++) g.index.push(first, first + k - 1, first + k);
  }
  return g;
}

/** 새 나무의 주황빛을 햇볕에 검어진 갈색으로(sRGB 0~255). 회벽·유리·회색 지붕은 그대로다. */
export function gradeTimber([r, g, b]: Vec3, amount: number): Vec3 {
  const t = Math.min(1, Math.max(0, ((r - b) / Math.max(r, 1) - 0.12) / 0.28));
  const k = t * t * (3 - 2 * t) * amount;
  if (k === 0) return [r, g, b];
  const grey = 0.21 * r + 0.72 * g + 0.07 * b;
  const dark = (c: number): number => c + ((grey + (c - grey) * 0.7) * 0.62 - c) * k;
  return [dark(r), dark(g), dark(b)];
}
