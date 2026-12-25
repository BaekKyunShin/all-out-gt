/** 심는 것(차례 = canyonBrush.json의 종). */
export const PLANTS = ['juniper', 'pinyon', 'sage', 'bursage', 'creosote', 'rice', 'galleta'] as const;
const KIND = Object.fromEntries(PLANTS.map((k, i) => [k, i])) as Record<(typeof PLANTS)[number], number>;

/** 항공사진에서 찾은 덤불: 어두운 얼룩의 가운데 · 반지름(m, 그림자까지) · 푸른 정도(0~1). */
export interface Blob {
  x: number;
  z: number;
  r: number;
  green: number;
}

export interface Plant {
  x: number;
  z: number;
  /** 키(m). */
  h: number;
  kind: number;
}

export interface PlantSite {
  /** 길 벽 바깥면까지의 거리(m, 벽 안은 0). */
  away(x: number, z: number): number;
  /** 땅의 기울기(1 = 45°). */
  slope(x: number, z: number): number;
  /** 뿌리내릴 흙이 없는 바위(절벽과 턱). */
  rock(x: number, z: number): boolean;
  /** 식생이 덮은 정도(0 맨흙 ~ 1 무성). */
  cover(x: number, z: number): number;
}

/** 벽 바깥면에서 비워 두는 폭(m): 벽 바로 뒤의 덤불은 화면을 덮는다. */
export const PLANT_CLEAR = 3;
/** 사진에는 작아서 안 찍히는 덤불과 풀을 채우는 칸(m)과, 길에서 멀어지며 그만두는 거리(m). 멀리서는 땅 그림의 점이 대신한다. */
const FILL = { cell: 2.1, from: 70, to: 150 };

function hash(i: number, j: number, salt: number): number {
  let h = Math.imul(i ^ 0x5bd1e995, 0x27d4eb2d) ^ Math.imul(j + 7919, 0x165667b1) ^ Math.imul(salt + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
const clamp = (v: number): number => Math.min(1, Math.max(0, v));

/** 얼룩 하나 → 식물 하나. 얼룩에는 그림자가 붙어 있어 수관은 그보다 작다. */
function grown(b: Blob, k: number): Plant {
  const r = (salt: number): number => hash(k, 77, salt);
  const at = { x: b.x, z: b.z };
  if (b.r > 2.1 && b.green > 0.6) return { ...at, kind: r(0) < 0.72 ? KIND.juniper : KIND.pinyon, h: Math.min(5.2, b.r * (1 + 0.3 * r(1))) };
  if (b.r > 1.25) {
    // 푸르면 키 큰 초록 덤불, 아니면 산쑥.
    if (b.green > 0.66 && r(0) < 0.55) return { ...at, kind: KIND.creosote, h: Math.min(2, b.r * (0.75 + 0.3 * r(1))) };
    return { ...at, kind: KIND.sage, h: Math.min(1.5, b.r * (0.58 + 0.2 * r(1))) };
  }
  return { ...at, kind: r(0) < 0.5 ? KIND.sage : KIND.bursage, h: Math.min(1, b.r * (0.72 + 0.3 * r(1))) };
}

/** 사진에서 찾은 것을 제자리에 심고, 그 사이를 식생이 덮은 만큼 작은 덤불과 마른 풀로 채운다. */
export function plantBrush(blobs: readonly Blob[], site: PlantSite, box: { x0: number; z0: number; x1: number; z1: number }): Plant[] {
  const out: Plant[] = [];
  /** 칸마다 이미 선 것(가까운 것끼리 겹치지 않게 본다). */
  const taken = new Map<number, { x: number; z: number; r: number }[]>();
  const GRID = 4;
  const key = (i: number, j: number): number => (i + 4096) * 8192 + j + 4096;
  const mark = (x: number, z: number, r: number): void => {
    const k = key(Math.floor(x / GRID), Math.floor(z / GRID));
    const list = taken.get(k);
    if (list) list.push({ x, z, r });
    else taken.set(k, [{ x, z, r }]);
  };
  const free = (x: number, z: number, r: number): boolean => {
    const [i, j] = [Math.floor(x / GRID), Math.floor(z / GRID)];
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) for (const t of taken.get(key(i + a, j + b)) ?? []) if (Math.hypot(t.x - x, t.z - z) < t.r + r) return false;
    return true;
  };

  blobs.forEach((b, k) => {
    if (site.away(b.x, b.z) < PLANT_CLEAR || site.rock(b.x, b.z)) return;
    const p = grown(b, k);
    // 키 큰 나무는 벽에서 더 물러난 것만: 수관이 길 위로 넘어오지 않게.
    if (p.h > 2 && site.away(b.x, b.z) < PLANT_CLEAR + p.h * 0.6) return;
    out.push(p);
    mark(p.x, p.z, p.kind <= KIND.pinyon ? p.h * 0.45 : p.h * 0.6);
  });

  const n = Math.floor((box.x1 - box.x0) / FILL.cell);
  const m = Math.floor((box.z1 - box.z0) / FILL.cell);
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const x = box.x0 + (i + 0.08 + 0.84 * hash(i, j, 0)) * FILL.cell;
    const z = box.z0 + (j + 0.08 + 0.84 * hash(i, j, 1)) * FILL.cell;
    const d = site.away(x, z);
    if (d < PLANT_CLEAR || d >= FILL.to) continue;
    const fade = clamp((FILL.to - d) / (FILL.to - FILL.from));
    const cover = clamp(site.cover(x, z));
    const chance = (0.2 + 0.62 * cover) * fade * (1 - 0.8 * clamp((site.slope(x, z) - 0.55) / 0.4));
    if (hash(i, j, 2) >= chance || site.rock(x, z)) continue;
    const pick = hash(i, j, 3);
    const s = hash(i, j, 4);
    // 풀은 작아서 길에서 멀면 보이지 않는다.
    const grass = clamp((75 - d) / 30) * 0.42;
    const p: Plant = pick < grass ? (pick < grass * 0.55 ? { x, z, kind: KIND.rice, h: 0.32 + 0.26 * s } : { x, z, kind: KIND.galleta, h: 0.24 + 0.2 * s }) : hash(i, j, 5) < 0.62 ? { x, z, kind: KIND.bursage, h: 0.3 + 0.3 * s * s + 0.12 * cover } : { x, z, kind: KIND.sage, h: 0.36 + 0.42 * s * s + 0.12 * cover };
    if (!free(x, z, 0.35)) continue;
    out.push(p);
    mark(x, z, 0.25);
  }
  return out;
}
