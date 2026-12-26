import brushJson from '../../../../data/canyonBrush.json';
import type { Footing } from './foothold';
import type { Spot } from './spotFile';

/** 구운 식물 한 종(scripts/assets/canyon/brush.mjs). 길이는 원본 모델 기준(m). */
export interface BrushKind {
  key: string;
  /** 바위: 흔들리지도 비치지도 않는다. */
  rock?: boolean;
  /** 둘레 시점 수와, 한 줄에 놓인 칸 수. */
  views: number;
  cols: number;
  /** 첫 칸의 위 끝과 칸의 크기(화소). */
  y: number;
  w: number;
  h: number;
  /** 칸이 덮는 가로·세로(m)와 아래 끝의 높이(밑동 = 0). */
  wide: number;
  tall: number;
  bottom: number;
  height: number;
  radius: number;
}

export const BRUSH_KINDS: readonly BrushKind[] = brushJson.kinds;
export const BRUSH_SHEET = { width: brushJson.width, height: brushJson.height };

export interface BrushTile {
  /** 길 가까이: 그림자를 드리우고 전조등을 받는다. */
  near: boolean;
  count: number;
  /** 식물마다 x · y(판 아래 끝) · z · 판 세로(m). */
  spot: Float32Array;
  /** 돌린 각(0~255 = 한 바퀴) · 종 번호 · 가로 배율(128 = 1배) · 무작위. */
  plant: Uint8Array;
  /** 하늘이 보이는 몫 · 무작위 둘 · 빈칸. */
  light: Uint8Array;
  /** 모두를 덮는 공: 가운데 x·y·z, 반지름. */
  sphere: [number, number, number, number];
}

/** 이보다 길에서 가까우면(m) 가까운 묶음이다: 차를 따라다니는 그림자 네모(±85m)가 닿는 곳. */
const NEAR = 105;
/** 촘촘함이 이보다 낮은 품질(낮음)에서는 가까운 묶음과 메시로 세우는 바위의 거리도 줄인다. */
export const LEAN = 0.6;
const NEAR_LEAN = 60;
/** 묶음 한 변(m). */
const CELL = { near: 256, far: 512 };
/** 코스 둘레 밖의 나무(성기게 흩어져 있다). */
export const WIDE_CELL = { near: 256, far: 2080 };
/** 밑동을 묻는 깊이 ÷ 키. */
const SINK = 0.04;
/** 종마다 가로를 좁히는 몫: 원본은 납작하게 퍼진 모양이라, 바람에 다듬어진 이곳의 둥근 덤불에 맞춘다. */
const SLIM: Record<string, number> = { bursage: 0.72, sage: 0.88 };
/** 바위 모양(bake/rocks.ts의 ROCKS)마다 쓸 그림. 둥근 바위는 작으면 네모난 덩이와 구별되지 않는다. */
const ROCK_KIND = (['rubble', 'block', 'block', 'slab'] as const).map((k) => brushJson.kinds.findIndex((b) => b.key === k));

/** 그림판으로 세울 바위: 크기(가장 긴 변)를 그림의 키로 바꾼다. */
export function pebble(r: Spot): Spot {
  const kind = ROCK_KIND[r.kind]!;
  const m = BRUSH_KINDS[kind]!;
  return { x: r.x, z: r.z, kind, h: (r.h * m.height) / (2 * m.radius) };
}

/** 이보다 큰 것(m)은 낮은 품질에서도 솎지 않는다. */
const KEEP = 1.4;

function hash(k: number, salt: number): number {
  let h = Math.imul(k ^ 0x5bd1e995, 0x27d4eb2d) ^ Math.imul(salt + 1, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** 길 가운데에서 reach(m) 안인가(16m 칸으로 어림한다). road = 길 가운데 점들(x·z를 번갈아, 8m쯤마다). */
export function roadside(road: Float32Array, reach: number): (x: number, z: number) => boolean {
  const G = 16;
  const r = Math.ceil(reach / G);
  const cell = (i: number, j: number): number => (i + 2048) * 4096 + j + 2048;
  const cells = new Set<number>();
  for (let k = 0; k < road.length; k += 2) {
    const [i, j] = [Math.floor(road[k]! / G), Math.floor(road[k + 1]! / G)];
    for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if ((a * a + b * b) * G * G <= reach * reach) cells.add(cell(i + a, j + b));
  }
  return (x, z) => cells.has(cell(Math.floor(x / G), Math.floor(z / G)));
}

/** density < 1이면 작은 것을 고르게 솎는다. cells = 묶음 한 변(m). */
export function brushTiles(spots: readonly Spot[], ground: (x: number, z: number) => Footing | undefined, road: Float32Array, density: number, cells: { near: number; far: number } = CELL): BrushTile[] {
  const beside = roadside(road, density < LEAN ? NEAR_LEAN : NEAR);
  const bins = new Map<string, { near: boolean; list: { p: Spot; at: Footing; k: number }[] }>();
  spots.forEach((p, k) => {
    if (p.h < KEEP && hash(k, 9) >= density) return;
    const at = ground(p.x, p.z);
    if (!at) return;
    const near = beside(p.x, p.z);
    const size = near ? cells.near : cells.far;
    const key = `${near ? 'n' : 'f'}${Math.floor(p.x / size)}_${Math.floor(p.z / size)}`;
    const bin = bins.get(key);
    if (bin) bin.list.push({ p, at, k });
    else bins.set(key, { near, list: [{ p, at, k }] });
  });
  return [...bins.values()].map(({ near, list }) => {
    const n = list.length;
    const t: BrushTile = { near, count: n, spot: new Float32Array(n * 4), plant: new Uint8Array(n * 4), light: new Uint8Array(n * 4), sphere: [0, 0, 0, 0] };
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    list.forEach(({ p, at, k }, o) => {
      const m = BRUSH_KINDS[p.kind]!;
      const scale = p.h / m.height;
      // 바위는 덤불보다 깊이 박혀 있다.
      const y = at.y + (m.bottom - (m.rock ? 0.16 : SINK) * m.height) * scale;
      const slim = (SLIM[m.key] ?? 1) * (0.88 + 0.3 * hash(k, 1));
      t.spot.set([p.x, y, p.z, m.tall * scale], o * 4);
      t.plant.set([hash(k, 2) * 256, p.kind, Math.round(slim * 128), hash(k, 3) * 256], o * 4);
      t.light.set([Math.round(at.open * 255), hash(k, 4) * 256, hash(k, 5) * 256], o * 4);
      const half = (m.wide * scale * slim) / 2;
      for (const [c, a, b] of [[0, p.x - half, p.x + half], [1, y, y + m.tall * scale], [2, p.z - half, p.z + half]] as const) {
        lo[c] = Math.min(lo[c]!, a);
        hi[c] = Math.max(hi[c]!, b);
      }
    });
    t.sphere = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2, Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2];
    return t;
  });
}
