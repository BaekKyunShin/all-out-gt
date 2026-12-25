import { sample, type Raster } from '../../land/bake/raster.ts';
import { ORIGIN, toWorld } from './origin.ts';

/** swissBUILDINGS3D 2.0의 건물 하나(LV95 동·북, 해발 m). 면은 꼭짓점 번호(0부터). */
export interface Building {
  layer: string;
  verts: [e: number, n: number, y: number][];
  faces: number[][];
}

/** 실제 집: 벽의 네모(처마 빼고). yaw = 용마루 방향(+z에서 +x로 도는 각), length = 용마루를 따라, 높이는 해발 − 1240m. */
export interface RealHouse {
  x: number;
  z: number;
  yaw: number;
  length: number;
  width: number;
  base: number;
  ridge: number;
}

/** 모델 셋: 옛 농가(흰 아래층 + 짙은 나무), 요즘 샬레(발코니), 통나무 헛간. */
export const HOUSE_KINDS = ['farm', 'chalet', 'barn'] as const;
export type HouseKind = (typeof HOUSE_KINDS)[number];

/** 세울 집: y = 바닥(가장 낮은 모서리의 땅), height = 바닥에서 용마루까지, yaw = 앞(박공)이 보는 쪽. */
export interface PlacedHouse {
  x: number;
  y: number;
  z: number;
  yaw: number;
  length: number;
  width: number;
  height: number;
  kind: HouseKind;
  /** 벽까지 거리(가장 가까운 모서리, m). */
  away: number;
  /** 시간대마다 해가 닿는 정도(산 그림자, 낮·노을·밤). */
  lit: readonly number[];
}

/** DXF의 POLYLINE(다면체 메시)마다 건물 하나. */
export function parseBuildings(dxf: string): Building[] {
  const out: Building[] = [];
  const lines = dxf.split(/\r?\n/);
  let k = 0;
  while (k < lines.length && lines[k]!.trim() !== 'ENTITIES') k++;
  let type = '';
  let field = new Map<string, string>();
  const close = (): void => {
    if (type === 'POLYLINE') out.push({ layer: field.get('8') ?? '', verts: [], faces: [] });
    const b = out.at(-1);
    if (type !== 'VERTEX' || !b) return;
    const flags = Number(field.get('70'));
    if (flags & 64) b.verts.push([Number(field.get('10')), Number(field.get('20')), Number(field.get('30'))]);
    else if (flags & 128) b.faces.push(['71', '72', '73', '74'].flatMap((c) => (Number(field.get(c) ?? 0) === 0 ? [] : [Math.abs(Number(field.get(c))) - 1])));
  };
  for (k++; k + 1 < lines.length; k += 2) {
    const code = lines[k]!.trim();
    const value = lines[k + 1]!.trim();
    if (code !== '0') {
      if (!field.has(code)) field.set(code, value);
      continue;
    }
    close();
    if (value === 'ENDSEC') break;
    type = value;
    field = new Map();
  }
  return out;
}

export interface Rect {
  cx: number;
  cz: number;
  /** a 변의 방향(단위). b 변은 (−uz, ux). */
  ux: number;
  uz: number;
  a: number;
  b: number;
}

function hull(points: readonly [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: [number, number], a: [number, number], b: [number, number]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]): [number, number][] => {
    const h: [number, number][] = [];
    for (const q of list) {
      while (h.length > 1 && turn(h.at(-2)!, h.at(-1)!, q) <= 1e-9) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...half(p), ...half(p.reverse())];
}

/** 점들을 두르는 가장 작은 네모(볼록 껍질의 변마다 맞춰 본다). */
export function minRect(points: readonly [number, number][]): Rect {
  const h = hull(points);
  let best: Rect | undefined;
  for (let k = 0; k < h.length; k++) {
    const p = h[k]!;
    const q = h[(k + 1) % h.length]!;
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 1e-6) continue;
    const ux = (q[0] - p[0]) / l;
    const uz = (q[1] - p[1]) / l;
    let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, z] of h) {
      const a = x * ux + z * uz;
      const b = -x * uz + z * ux;
      a0 = Math.min(a0, a);
      a1 = Math.max(a1, a);
      b0 = Math.min(b0, b);
      b1 = Math.max(b1, b);
    }
    if (best && (a1 - a0) * (b1 - b0) >= best.a * best.b) continue;
    const a = (a0 + a1) / 2;
    const b = (b0 + b1) / 2;
    best = { cx: a * ux - b * uz, cz: a * uz + b * ux, ux, uz, a: a1 - a0, b: b1 - b0 };
  }
  if (!best) throw new Error('minRect: 점이 모자란다');
  return best;
}

const HOUSE_LAYERS = new Set(['Gebaeude Einzelhaus', 'Offenes Gebaeude']);
/** 이보다 좁은 바닥(m²)이나 낮은 것(m)은 집이 아니다(창고 상자·차양). */
const MIN_AREA = 16;
const MIN_HEIGHT = 2.6;

/** 건물 하나 → 벽의 네모와 용마루. 집이 아니면 없음. */
export function houseOf(b: Building): RealHouse | undefined {
  if (!HOUSE_LAYERS.has(b.layer) || b.faces.length === 0) return undefined;
  const p = b.verts.map(([e, n, y]) => {
    const [x, z] = toWorld(e, n);
    return [x, y - ORIGIN.y, z] as const;
  });
  let base = Infinity;
  let ridge = -Infinity;
  for (const v of p) {
    base = Math.min(base, v[1]);
    ridge = Math.max(ridge, v[1]);
  }
  if (ridge - base < MIN_HEIGHT) return undefined;
  const walls: [number, number][] = [];
  // 지붕 면들이 기운 방향(넓이로 가중한 수평 노멀의 산포): 가장 많이 기운 쪽이 용마루에 직각이다.
  let xx = 0;
  let xz = 0;
  let zz = 0;
  for (const f of b.faces) {
    const [i, j, k] = f;
    const o = p[i!]!;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let low = Infinity;
    let high = -Infinity;
    for (let q = 1; q + 1 < f.length; q++) {
      const s = p[f[q]!]!;
      const t = p[f[q + 1]!]!;
      const [ax, ay, az] = [s[0] - o[0], s[1] - o[1], s[2] - o[2]];
      const [bx, by, bz] = [t[0] - o[0], t[1] - o[1], t[2] - o[2]];
      nx += ay * bz - az * by;
      ny += az * bx - ax * bz;
      nz += ax * by - ay * bx;
    }
    for (const q of f) {
      low = Math.min(low, p[q]![1]);
      high = Math.max(high, p[q]![1]);
    }
    const area = Math.hypot(nx, ny, nz) / 2;
    if (area < 1e-6 || j === undefined || k === undefined) continue;
    const up = Math.abs(ny) / (2 * area);
    if (up < 0.1) {
      if (high - low > 1) for (const q of f) walls.push([p[q]![0], p[q]![2]]);
    } else if (up < 0.995) {
      xx += (nx * nx) / area;
      xz += (nx * nz) / area;
      zz += (nz * nz) / area;
    }
  }
  if (walls.length < 3) return undefined;
  const r = minRect(walls);
  if (r.a * r.b < MIN_AREA) return undefined;
  const tilt = 0.5 * Math.atan2(2 * xz, xx - zz);
  const flat = xx + zz < 1e-3;
  // 용마루 = 기운 방향에 직각. 네모의 두 변 가운데 가까운 쪽으로 맞춘다. 평지붕은 긴 변.
  const along = flat ? (r.a >= r.b ? 1 : 0) : Math.abs(-Math.sin(tilt) * r.ux + Math.cos(tilt) * r.uz);
  const byA = along > Math.SQRT1_2;
  const [dx, dz] = byA ? [r.ux, r.uz] : [-r.uz, r.ux];
  return { x: r.cx, z: r.cz, yaw: Math.atan2(dx, dz), length: byA ? r.a : r.b, width: byA ? r.b : r.a, base, ridge };
}

export interface Spot {
  x: number;
  y: number;
  z: number;
}

/** 눈에서 그 자리까지 땅이 가리지 않는가. */
export function sees(land: Raster, eye: Spot, to: Spot): boolean {
  const d = Math.hypot(to.x - eye.x, to.z - eye.z);
  for (let s = 8; s < d - 6; s += Math.max(land.step * 0.75, s * 0.01)) {
    const t = s / d;
    if (sample(land, eye.x + (to.x - eye.x) * t, eye.z + (to.z - eye.z) * t) > eye.y + (to.y - eye.y) * t) return false;
  }
  return true;
}

export interface HouseSite {
  /** 게임의 땅(길에 맞춰 깎은 뒤). */
  ground(x: number, z: number): number;
  /** 원래 땅. */
  land(x: number, z: number): number;
  /** 길 벽까지 거리(m, 벽 안이면 0 이하). */
  away(x: number, z: number): number;
  /** 코스에서 이 집이 보이는가. */
  seen(h: RealHouse): boolean;
  /** 시간대마다 해가 닿는 정도(0~1). */
  lit: readonly ((x: number, z: number) => number)[];
}

/** 벽에서 이 거리 안(m)에 걸치는 집은 세우지 않는다. */
const CLEAR = 12;
const REACH = 1500;
/** 그림자를 드리우는 가까운 집. */
export const NEAR_HOUSE = 120;

/** 집의 네 모서리와 변 가운데(세계 좌표). */
function rim(h: Pick<RealHouse, 'x' | 'z' | 'yaw' | 'length' | 'width'>): [number, number][] {
  const s = Math.sin(h.yaw);
  const c = Math.cos(h.yaw);
  const out: [number, number][] = [];
  for (const u of [-1, 0, 1]) for (const v of [-1, 0, 1]) {
    if (u === 0 && v === 0) continue;
    const a = (u * h.length) / 2;
    const b = (v * h.width) / 2;
    out.push([h.x + a * s + b * c, h.z + a * c - b * s]);
  }
  return out;
}

/** 집 벽에서 바깥으로 떨어진 거리(m, 집 안이면 0). */
export function roomTo(h: Pick<RealHouse, 'x' | 'z' | 'yaw' | 'length' | 'width'>, x: number, z: number): number {
  const s = Math.sin(h.yaw);
  const c = Math.cos(h.yaw);
  const [dx, dz] = [x - h.x, z - h.z];
  return Math.hypot(Math.max(0, Math.abs(dx * s + dz * c) - h.length / 2), Math.max(0, Math.abs(dx * c - dz * s) - h.width / 2));
}

/** 벽을 맞댄 집은 네모끼리 이만큼(m)까지 파고들어도 둘 다 세운다(처마를 뺀 어림이라 조금씩 겹친다). */
const JOINED = 1.5;

/** 두 네모가 겹치는가(분리 축). deep(m)까지 파고든 것은 맞닿은 것으로 친다. */
function overlap(p: RealHouse, q: RealHouse, deep: number): boolean {
  for (const yaw of [p.yaw, p.yaw + Math.PI / 2, q.yaw, q.yaw + Math.PI / 2]) {
    const x = Math.sin(yaw);
    const z = Math.cos(yaw);
    const reach = (h: RealHouse): number => (Math.abs(Math.cos(h.yaw - yaw)) * h.length + Math.abs(Math.sin(h.yaw - yaw)) * h.width) / 2;
    if (Math.abs((p.x - q.x) * x + (p.z - q.z) * z) > reach(p) + reach(q) - deep) return false;
  }
  return true;
}

function kindOf(h: RealHouse, height: number): HouseKind {
  const area = h.length * h.width;
  if (area < 75 || height < 5) return 'barn';
  // 넓고 높은 집은 요즘 샬레, 나머지는 셋 가운데 둘이 옛 농가(자리에서 정해 구울 때마다 같다).
  const pick = Math.abs(Math.round(h.x * 7) * 31 + Math.round(h.z * 7) * 17) % 3;
  if (area < 110 && pick === 0) return 'barn';
  return area > 230 || pick === 1 ? 'chalet' : 'farm';
}

/** 세울 집을 고르고 땅에 앉힌다. 가까운 집이 앞에 온다. */
export function placeHouses(list: readonly RealHouse[], site: HouseSite): PlacedHouse[] {
  const kept: { h: RealHouse; placed: PlacedHouse }[] = [];
  for (const h of [...list].sort((a, b) => b.length * b.width - a.length * a.width)) {
    const edge = rim(h);
    const away = Math.min(...edge.map(([x, z]) => site.away(x, z)));
    if (away < CLEAR || away > REACH) continue;
    if (kept.some((k) => overlap(k.h, h, JOINED)) || !site.seen(h)) continue;
    const corners = edge.map(([x, z]) => site.ground(x, z));
    const y = Math.min(...corners);
    const drop = site.land(h.x, h.z) - site.ground(h.x, h.z);
    const height = h.ridge - drop - y;
    // 앞은 내리막 쪽: 아래층이 다 드러나는 박공이 골짜기를 본다.
    const s = Math.sin(h.yaw) * h.length * 0.5;
    const c = Math.cos(h.yaw) * h.length * 0.5;
    const back = site.ground(h.x + s, h.z + c) > site.ground(h.x - s, h.z - c);
    const yaw = Math.atan2(back ? -s : s, back ? -c : c);
    kept.push({ h, placed: { x: h.x, y, z: h.z, yaw, length: h.length, width: h.width, height, kind: kindOf(h, height), away, lit: site.lit.map((f) => f(h.x, h.z)) } });
  }
  return kept.map((k) => k.placed).sort((a, b) => a.away - b.away);
}

export interface HouseMeta {
  count: number;
  /** 앞쪽 몇 채가 그림자를 드리우는 가까운 집인가. */
  near: number;
  origin: [x: number, y: number, z: number];
  /** 자리 한 눈금(m). */
  step: number;
}

/**
 * 집 하나 16바이트: u16 x·y·z(눈금 step) · u16 방향(한 바퀴 65536) · u8 길이·폭·높이(0.1m, 밑값 LOW) · u8 종류 · u8 해(낮·노을·밤) · 빈칸.
 * 푸는 쪽은 alpine/houses.ts의 unpackHouses.
 */
export function packHouses(list: readonly PlacedHouse[]): { bytes: Uint8Array; meta: HouseMeta } {
  const lo = (f: 'x' | 'y' | 'z'): number => Math.floor(Math.min(...list.map((h) => h[f])));
  const origin: [number, number, number] = [lo('x'), lo('y'), lo('z')];
  const step = 0.08;
  const bytes = new Uint8Array(list.length * 16);
  const view = new DataView(bytes.buffer);
  list.forEach((h, k) => {
    const o = k * 16;
    [h.x, h.y, h.z].forEach((v, c) => {
      const q = Math.round((v - origin[c]!) / step);
      if (q > 65535) throw new Error(`packHouses: 자리가 눈금 밖 ${v}`);
      view.setUint16(o + c * 2, q, true);
    });
    view.setUint16(o + 6, Math.round(((h.yaw / (2 * Math.PI) + 1) % 1) * 65536) % 65536, true);
    [h.length, h.width, h.height].forEach((v, c) => view.setUint8(o + 8 + c, Math.min(255, Math.max(0, Math.round((v - LOW[c]!) * 10)))));
    view.setUint8(o + 11, HOUSE_KINDS.indexOf(h.kind));
    h.lit.forEach((v, c) => view.setUint8(o + 12 + c, Math.round(v * 255)));
  });
  return { bytes, meta: { count: list.length, near: list.filter((h) => h.away < NEAR_HOUSE).length, origin, step } };
}

/** 길이·폭·높이의 밑값(m). 0.1m 눈금 255칸이라 25.5m를 더한 크기까지 담는다(그보다 큰 건물은 그 크기로 자른다). */
const LOW = [2, 2, 1] as const;
