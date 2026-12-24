import { createRng, type Rng } from '../../../core/rng';
import { citySceneryOf, type Overpass, type TrackDef } from '../../../data/tracks/types';
import type { Track } from '../../../sim/track/track';
import { promenadeY, seasideProfile, type SeasideProfile } from '../seaside';
import { Footprints, TrackField, nearestSampleGrid, type NearestGrid } from './placement';

export type { Overpass } from '../../../data/tracks/types';

/** 건물 양식: 0 유리 타워, 1 사무동, 2 주거동, 3 창고, 4 피트 건물. */
export const BUILDING_STYLE = { glass: 0, office: 1, residential: 2, warehouse: 3, pit: 4 } as const;

export interface BuildingSpot {
  x: number;
  z: number;
  /** 바닥 높이. */
  y: number;
  yaw: number;
  /** 좌우 폭·앞뒤 깊이·높이(m). */
  w: number;
  d: number;
  h: number;
  style: number;
  seed: number;
  tint: [number, number, number];
  floorH: number;
}

export interface LampSpot {
  index: number;
  side: 1 | -1;
  x: number;
  z: number;
  y: number;
  headX: number;
  headZ: number;
  headY: number;
  /** 기둥에서 머리 쪽(도로 쪽)을 보는 방향. */
  yaw: number;
}

export interface TreeSpot {
  x: number;
  z: number;
  y: number;
  scale: number;
}

export interface PierSpot {
  x: number;
  z: number;
  y: number;
  h: number;
  yaw: number;
}

export interface StandSpot {
  index0: number;
  index1: number;
  side: 1 | -1;
}

export interface CityPlan {
  buildings: BuildingSpot[];
  skyline: BuildingSpot[];
  lamps: LampSpot[];
  trees: TreeSpot[];
  piers: PierSpot[];
  grandstands: StandSpot[];
  /** 피트 건물(메인 직선 왼쪽). 건물 인스턴싱이 아니라 전용 모형(venue.ts)으로 그린다. */
  pit?: BuildingSpot;
  lampSpacing: number;
  lampOffset: number;
  isSea(x: number, z: number): boolean;
  /** x 열의 해안선 z(이보다 남쪽, 작은 z가 바다). */
  seaLimit(x: number): number;
  /** 바다 쪽 낮은 방호벽 구간(트랙 샘플마다 쪽별 0~1, def.scenery.seaside이 없으면 모두 0). */
  seaside: SeasideProfile;
  groundAt(x: number, z: number): number;
  seaEdge: [number, number][];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  near: NearestGrid;
}

const TINTS: Record<number, [number, number, number][]> = {
  0: [
    [0.16, 0.24, 0.3],
    [0.12, 0.2, 0.22],
    [0.22, 0.25, 0.3],
    [0.1, 0.16, 0.24],
    [0.26, 0.28, 0.3],
  ],
  1: [
    [0.62, 0.6, 0.55],
    [0.5, 0.5, 0.5],
    [0.7, 0.68, 0.62],
    [0.45, 0.43, 0.4],
    [0.58, 0.52, 0.45],
  ],
  2: [
    [0.66, 0.52, 0.42],
    [0.72, 0.66, 0.56],
    [0.55, 0.42, 0.36],
    [0.62, 0.6, 0.58],
  ],
  3: [
    [0.3, 0.38, 0.46],
    [0.5, 0.18, 0.15],
    [0.45, 0.46, 0.46],
    [0.62, 0.55, 0.38],
  ],
  4: [[0.82, 0.83, 0.85]],
};

/** (x, z)가 고가 상판 아래인가: 길이 방향 −endPad..길이+endPad, 가로 폭/2 + sidePad 안. */
export function underDeck(o: Overpass, x: number, z: number, endPad: number, sidePad: number): boolean {
  const odx = o.x1 - o.x0;
  const odz = o.z1 - o.z0;
  const len = Math.hypot(odx, odz);
  const along = ((x - o.x0) * odx + (z - o.z0) * odz) / len;
  const across = Math.abs((x - o.x0) * odz - (z - o.z0) * odx) / len;
  return along > -endPad && along < len + endPad && across < o.width / 2 + sidePad;
}

type Zone = 'downtown' | 'harbor' | 'mid' | 'seafront';
/** 해안 코스 구역 경계: 해안선에서 이 거리(m) 안은 바닷가, 그 너머는 중간, DOWNTOWN_DEPTH부터 고층 도심. */
const SEAFRONT_DEPTH = 160;
const DOWNTOWN_DEPTH = 450;

/** 방호벽 두께(m, roadMesh.buildWallGeometry와 같다): 해안 도로 바다 쪽은 이 바깥부터 낮춘 산책로. */
const SEASIDE_BARRIER_T = 0.35;

/** 해안 도로 바다 쪽 산책로 나무: 15m 칸 every개마다 하나, 방호벽에서 behind(m) 뒤(좁은 산책로 가운데쯤), 수관 반지름 crown(m)이 물 위로 나가지 않게. */
const SEA_TREE = { every: 5, behind: 5.5, crown: 2.5 } as const;

export const LAMP_SPACING = 36;
export const LAMP_OFFSET = 14;

/**
 * 도시형 서킷 장식 배치(순수 데이터). 시드가 같으면 결과도 같다. 고가도로는 `def.scenery.overpass`(없으면 생략).
 * 규칙: 건물·교각·나무는 도로·런오프·벽 + 여유 위에 놓이지 않고, 건물은 바다·고가 아래·관중석을 피한다.
 */
export function planCity(track: Track, def: TrackDef, seed: number, density: number): CityPlan {
  const city = citySceneryOf(def);
  const overpass = city?.overpass;
  const rng = createRng(seed);
  const field = new TrackField(track);
  const taken = new Footprints();
  const n = track.count;
  const idx = (s: number) => ((Math.round(s / track.spacing) % n) + n) % n;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, track.px[i]!);
    maxX = Math.max(maxX, track.px[i]!);
    minZ = Math.min(minZ, track.pz[i]!);
    maxZ = Math.max(maxZ, track.pz[i]!);
  }

  // 바다: 각 x 열에서 가장 남쪽 도로 가장자리보다 16m 더 남쪽부터.
  const seaStep = 5;
  const seaX0 = minX - 900;
  const seaCols = Math.ceil((maxX - minX + 1800) / seaStep) + 1;
  const seaZ = new Float64Array(seaCols).fill(Infinity);
  const shore = city?.shore;
  for (let i = 0; i < n; i++) {
    const c = Math.round((track.px[i]! - seaX0) / seaStep);
    // 해안선 규칙(트랙별): 기본은 방향과 상관없이 가장 먼 벽 + 16m, shore가 있으면 남쪽에 놓인 벽 + margin.
    const edge = shore
      ? Math.min(track.pz[i]! + track.lz[i]! * track.wallLeft[i]!, track.pz[i]! - track.lz[i]! * track.wallRight[i]!) - shore.margin
      : track.pz[i]! - Math.max(track.wallLeft[i]!, track.wallRight[i]!) - 16;
    for (let k = c - 2; k <= c + 2; k++) if (k >= 0 && k < seaCols) seaZ[k] = Math.min(seaZ[k]!, edge);
  }
  let first = -1;
  let last = -1;
  for (let k = 0; k < seaCols; k++) {
    if (Number.isFinite(seaZ[k]!)) {
      if (first < 0) first = k;
      last = k;
    }
  }
  for (let k = 0; k < seaCols; k++) {
    if (k < first) seaZ[k] = seaZ[first]!;
    if (k > last) seaZ[k] = seaZ[last]!;
  }
  const seaLimit = (x: number): number => {
    const f = (x - seaX0) / seaStep;
    const k = Math.max(0, Math.min(seaCols - 2, Math.floor(f)));
    const t = Math.max(0, Math.min(1, f - k));
    return seaZ[k]! + (seaZ[k + 1]! - seaZ[k]!) * t;
  };
  const isSea = (x: number, z: number) => z < seaLimit(x);
  const seasideOn = city?.seaside === true;
  const seaside: SeasideProfile = seasideOn ? seasideProfile(track, isSea) : { left: new Float32Array(n), right: new Float32Array(n) };
  const seaEdge: [number, number][] = [];
  // 해안선 점(수면·안벽·방파석이 따른다): 10m 간격. 해안선 규칙이 있는 트랙은 꺾이는 곳(10m 사이 가운데 열이 직선에서
  // 5cm 넘게 벗어나는 곳)에만 5m 점을 더 찍어 땅(isSea, 5m 열)과 맞춘다 — 해안 도로 바로 옆까지 당긴 해안선은 꺾이는 곳에서
  // 수면과 땅이 몇 m씩 어긋나므로. 점을 다 5m로 찍으면 안벽 삼각형이 두 배가 된다. 도심은 10m 그대로.
  const xEnd = seaX0 + (seaCols - 1) * seaStep;
  for (let x = seaX0; x <= xEnd; x += 10) {
    seaEdge.push([x, seaLimit(x)]);
    if (!shore || x + 10 > xEnd) continue;
    const mid = seaLimit(x + seaStep);
    if (Math.abs(mid - (seaLimit(x) + seaLimit(x + 10)) / 2) > 0.05) seaEdge.push([x + seaStep, mid]);
  }

  // 지형 높이: 가장 가까운 트랙 샘플 높이(격자로 미리 계산).
  const cell = 10;
  const gx0 = minX - 1100;
  const gz0 = minZ - 1100;
  const near = nearestSampleGrid(track, gx0, gz0, cell, Math.ceil((maxX - minX + 2200) / cell), Math.ceil((maxZ - minZ + 2200) / cell));
  const groundAt = (x: number, z: number): number => {
    if (isSea(x, z)) return -8;
    const cx = Math.floor((x - gx0) / cell);
    const cz = Math.floor((z - gz0) / cell);
    if (cx < 0 || cz < 0 || cx >= near.nx || cz >= near.nz) return 1;
    const i = near.index[cz * near.nx + cx]!;
    if (i < 0) return 1;
    const road = track.py[i]! - 0.06;
    if (!seasideOn) return road;
    // 해안 도로: 바다 쪽 절반(도로 밑 포함)은 낮춘 산책로 높이(seaside.promenadeY). 도로 밑까지 낮춰야 방호벽에 걸친
    // 지면 격자 칸이 노면 높이에서 산책로로 꺼지는 둔덕이 되지 않는다(도로·런오프·옹벽이 덮어 도로 밑은 보이지 않는다).
    const lat = (x - track.px[i]!) * track.lx[i]! + (z - track.pz[i]!) * track.lz[i]!;
    const blend = (lat > 0 ? seaside.left : seaside.right)[i]!;
    return blend > 0 ? promenadeY(road, blend) : road;
  };

  const rectOnLand = (x: number, z: number, yaw: number, w: number, d: number): boolean => {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const lx = Math.cos(yaw);
    const lz = -Math.sin(yaw);
    for (const [u, v] of [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
      [0, 0],
    ] as const) {
      if (isSea(x + lx * u * w + fx * v * d, z + lz * u * w + fz * v * d) ) return false;
    }
    return true;
  };

  // 고가도로 띠는 미리 차지해 둔다(교각은 따로 배치).
  if (overpass) {
    const oYaw = Math.atan2(overpass.x1 - overpass.x0, overpass.z1 - overpass.z0);
    const oLen = Math.hypot(overpass.x1 - overpass.x0, overpass.z1 - overpass.z0);
    taken.tryAdd((overpass.x0 + overpass.x1) / 2, (overpass.z0 + overpass.z1) / 2, oYaw, overpass.width + 8, oLen);
  }

  // 관중석(메인 직선 오른쪽)과 피트 건물(왼쪽).
  const grandstands: StandSpot[] = [{ index0: idx(def.startS - 150), index1: idx(def.startS + 70), side: -1 }];
  const reserveStrip = (s0: number, s1: number, side: 1 | -1, setback: number, depth: number) => {
    for (let s = s0; s < s1; s += 20) {
      const i = idx(s + 10);
      const wall = side > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
      const off = side * (wall + setback + depth / 2);
      taken.tryAdd(track.px[i]! + track.lx[i]! * off, track.pz[i]! + track.lz[i]! * off, Math.atan2(track.tx[i]!, track.tz[i]!), depth, 22);
    }
  };
  reserveStrip(def.startS - 150, def.startS + 70, -1, 0.5, 26);

  const buildings: BuildingSpot[] = [];
  // 구역: 도심 코스는 좌표로(남쪽 항구·북서 도심), 해안 코스는 해안선과의 거리로(바닷가 리조트 → 중간 → 안쪽 고층).
  const zoning = city?.zoning ?? 'city';
  const zoneOf = (x: number, z: number): Zone => {
    if (zoning === 'coast') {
      const d = z - seaLimit(x);
      return d < SEAFRONT_DEPTH ? 'seafront' : d < DOWNTOWN_DEPTH ? 'mid' : 'downtown';
    }
    return z < -150 ? 'harbor' : z > 250 && x < 650 ? 'downtown' : 'mid';
  };
  const makeBuilding = (r: Rng, x: number, z: number, yaw: number, w: number, d: number, row: number): BuildingSpot => {
    const zone = zoneOf(x, z);
    let style: number;
    let h: number;
    if (zone === 'seafront') {
      // 바닷가 리조트 호텔·콘도: 유리 0.35 / 주거 0.45 / 사무 0.2, 바다를 가리지 않게 낮게.
      const u = r.next();
      style = u < 0.35 ? BUILDING_STYLE.glass : u < 0.8 ? BUILDING_STYLE.residential : BUILDING_STYLE.office;
      h = r.range(15, 60);
    } else if (zone === 'harbor') {
      style = r.chance(0.7) ? BUILDING_STYLE.warehouse : BUILDING_STYLE.residential;
      h = style === BUILDING_STYLE.warehouse ? r.range(8, 18) : r.range(18, 42);
    } else if (zone === 'downtown') {
      style = r.chance(0.55) ? BUILDING_STYLE.glass : BUILDING_STYLE.office;
      h = r.range(28, 95) * (1 + row * 0.45) * (r.chance(0.12) ? 1.9 : 1);
    } else {
      style = r.pick([BUILDING_STYLE.office, BUILDING_STYLE.residential, BUILDING_STYLE.glass, BUILDING_STYLE.residential]);
      h = r.range(16, 55) * (1 + row * 0.3);
    }
    const tint = r.pick(TINTS[style]!);
    const floorH = style === BUILDING_STYLE.warehouse ? 6 : style === BUILDING_STYLE.residential ? 3.1 : style === BUILDING_STYLE.glass ? 3.9 : 3.6;
    return { x, z, y: groundAt(x, z) - 0.6, yaw, w, d, h: Math.round(h / floorH) * floorH + 0.6, style, seed: r.next(), tint, floorH };
  };

  // 트랙을 따라 줄지어(앞줄 → 뒷줄) 블록을 세운다.
  const rows = density >= 0.8 ? 3 : 2;
  for (const side of [1, -1] as const) {
    for (let row = 0; row < rows; row++) {
      let s = rng.range(0, 30);
      while (s < track.length) {
        // 상자 규칙(rectOnLand·Footprints와 같음): w = 도로와 직각(안쪽 깊이), d = 도로 방향(정면 폭).
        const d = rng.range(18, 44);
        const w = rng.range(16, 34);
        const gap = rng.range(3, 9) + row * 4;
        const i = idx(s + d / 2);
        const wall = side > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
        const setback = wall + rng.range(6, 10) + row * 46;
        const off = side * (setback + w / 2);
        const x = track.px[i]! + track.lx[i]! * off;
        const z = track.pz[i]! + track.lz[i]! * off;
        const yaw = Math.atan2(track.tx[i]!, track.tz[i]!);
        if (field.rectClear(x, z, yaw, w, d, 3) && rectOnLand(x, z, yaw, w, d) && !taken.overlaps(x, z, yaw, w, d, 1.5)) {
          taken.tryAdd(x, z, yaw, w, d);
          buildings.push(makeBuilding(rng, x, z, yaw, w, d, row));
        }
        s += d + gap;
      }
    }
  }
  // 빈 곳 채우기(도시 격자 방향).
  const fill = 52 / Math.sqrt(Math.max(0.3, density));
  for (let x = minX - 260; x <= maxX + 260; x += fill) {
    for (let z = minZ - 200; z <= maxZ + 260; z += fill) {
      const px = x + rng.range(-12, 12);
      const pz = z + rng.range(-12, 12);
      const w = rng.range(20, 40);
      const d = rng.range(18, 36);
      const yaw = rng.chance(0.8) ? 0 : rng.range(-0.4, 0.4);
      if (!field.rectClear(px, pz, yaw, w, d, 3) || !rectOnLand(px, pz, yaw, w, d) || taken.overlaps(px, pz, yaw, w, d, 2)) continue;
      taken.tryAdd(px, pz, yaw, w, d);
      buildings.push(makeBuilding(rng, px, pz, yaw, w, d, 1));
    }
  }
  // 피트 건물(메인 직선 왼쪽). 줄지어 세운 블록이 먼저 자리를 차지하므로 겹치는 건물은 비우고 세운다.
  // 무작위 상태를 쓰지 않아 나머지 배치(스카이라인·나무)는 그대로다.
  let pit: BuildingSpot | undefined;
  {
    const i0 = idx(def.startS - 120);
    const i1 = idx(def.startS + 60);
    const im = idx(def.startS - 30);
    const len = Math.hypot(track.px[i1]! - track.px[i0]!, track.pz[i1]! - track.pz[i0]!);
    const off = track.wallLeft[im]! + 3 + 11;
    const x = track.px[im]! + track.lx[im]! * off;
    const z = track.pz[im]! + track.lz[im]! * off;
    const yaw = Math.atan2(track.tx[im]!, track.tz[im]!);
    if (field.rectClear(x, z, yaw, 22, len, 2)) {
      const site = new Footprints();
      site.add(x, z, yaw, 22, len);
      for (let k = buildings.length - 1; k >= 0; k--) {
        const b = buildings[k]!;
        if (site.overlaps(b.x, b.z, b.yaw, b.w, b.d, 1.5)) buildings.splice(k, 1);
      }
      taken.add(x, z, yaw, 22, len);
      pit = { x, z, y: groundAt(x, z) - 0.6, yaw, w: 22, d: len, h: 10.5, style: BUILDING_STYLE.pit, seed: 0.5, tint: TINTS[4]![0]!, floorH: 4.5 };
    }
  }

  // 먼 스카이라인(바다 쪽 남쪽 먼 해안선 포함).
  const skyline: BuildingSpot[] = [];
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  for (let k = 0; k < 260 * density + 40; k++) {
    const a = rng.range(0, Math.PI * 2);
    const southward = Math.cos(a) < -0.35;
    const r = southward ? rng.range(2600, 3400) : rng.range(900, 1900);
    const x = cx + Math.sin(a) * r;
    const z = cz + Math.cos(a) * r;
    if (!southward && isSea(x, z)) continue;
    const w = rng.range(24, 60);
    const style = rng.chance(0.6) ? BUILDING_STYLE.glass : BUILDING_STYLE.office;
    skyline.push({
      x,
      z,
      y: southward ? -2 : groundAt(x, z) - 1,
      yaw: rng.range(-0.3, 0.3),
      w,
      d: w * rng.range(0.7, 1.3),
      h: rng.range(40, 230) * (southward ? 0.8 : 1),
      style,
      seed: rng.next(),
      tint: rng.pick(TINTS[style]!),
      floorH: 3.8,
    });
  }

  // 가로등: 좌우 번갈아 36m 간격. 기둥은 벽 바로 뒤, 머리는 도로 가장자리 위.
  const lamps: LampSpot[] = [];
  const startI = idx(def.startS);
  for (let k = 0; ; k++) {
    const s = LAMP_OFFSET + k * LAMP_SPACING;
    if (s > track.length - 10) break;
    const side: 1 | -1 = k % 2 === 0 ? 1 : -1;
    const i = idx(s);
    if (Math.abs(i - startI) < 10) continue;
    const wall = side > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
    const hw = track.halfWidth[i]!;
    // 해안 도로 바다 쪽: 방호벽 받침(두께 가운데) 위에 선다(그 너머는 낮춘 산책로라 노면 높이에 서면 뜬다).
    const onKerb = (side > 0 ? seaside.left : seaside.right)[i]! > 0;
    const base = side * (wall + (onKerb ? SEASIDE_BARRIER_T / 2 : 0.7));
    const head = side * Math.max(hw - 0.6, wall - 2.6);
    const x = track.px[i]! + track.lx[i]! * base;
    const z = track.pz[i]! + track.lz[i]! * base;
    // 고가 바로 아래는 건너뛴다.
    if (overpass && underDeck(overpass, x, z, 0, 3)) continue;
    const y = track.py[i]!;
    lamps.push({
      index: i,
      side,
      x,
      z,
      y,
      headX: track.px[i]! + track.lx[i]! * head,
      headZ: track.pz[i]! + track.lz[i]! * head,
      headY: y + 9,
      yaw: Math.atan2(track.lx[i]! * -side, track.lz[i]! * -side),
    });
  }

  // 나무: 해안 산책로(바다 쪽)는 15m마다 빽빽이, 시내 보도는 구획(120m)마다 가로수 줄을 심거나 비운다.
  // 가로등 기둥(5.5m)·다른 나무(8m)·건물 벽(2.5m, 수관이 벽을 뚫지 않게)을 피한다.
  const trees: TreeSpot[] = [];
  const TREE_BLOCK = 120;
  const rowBlocks = Array.from({ length: Math.ceil(track.length / TREE_BLOCK) * 2 }, () => rng.chance(0.5 * density));
  // 해안 도로(바다 쪽 낮은 방호벽 구간): 바다를 가리지 않게 SEA_TREE.every칸(75m)마다, 방호벽에서 더 물러서 드문드문.
  for (let s = 6, slot = 0; s < track.length; s += 15, slot++) {
    const i = idx(s);
    for (const side of [1, -1] as const) {
      const wall = side > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
      const seaSide = (side > 0 ? seaside.left : seaside.right)[i]! > 0;
      if (seaSide && slot % SEA_TREE.every !== 0) continue;
      const off = side * (wall + (seaSide ? SEA_TREE.behind : 4.5));
      const x = track.px[i]! + track.lx[i]! * off;
      const z = track.pz[i]! + track.lz[i]! * off;
      const promenade = isSea(track.px[i]! + track.lx[i]! * side * (wall + 24), track.pz[i]! + track.lz[i]! * side * (wall + 24));
      if (!promenade && !rowBlocks[Math.floor(s / TREE_BLOCK) * 2 + (side > 0 ? 0 : 1)]) continue;
      if (isSea(x, z) || !field.clear(x, z, 2.5) || taken.overlaps(x, z, 0, 5, 5)) continue;
      const c = SEA_TREE.crown;
      if (isSea(x + c, z) || isSea(x - c, z) || isSea(x, z + c) || isSea(x, z - c)) continue;
      if (lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 5.5) || trees.some((t) => Math.hypot(t.x - x, t.z - z) < 8)) continue;
      taken.tryAdd(x, z, 0, 2, 2);
      trees.push({ x, z, y: groundAt(x, z), scale: rng.range(0.85, 1.15) });
    }
  }

  // 고가 교각: 32m 간격, 도로·런오프에 걸리면 생략.
  const piers: PierSpot[] = [];
  if (overpass) {
    const odx = overpass.x1 - overpass.x0;
    const odz = overpass.z1 - overpass.z0;
    const oLen = Math.hypot(odx, odz);
    const oYaw = Math.atan2(odx, odz);
    for (let a = 16; a < oLen; a += 32) {
      const x = overpass.x0 + (odx * a) / oLen;
      const z = overpass.z0 + (odz * a) / oLen;
      if (!field.rectClear(x, z, oYaw, 7, 3, 2)) continue;
      const y = groundAt(x, z);
      piers.push({ x, z, y, h: overpass.deckY - 1.6 - y, yaw: oYaw });
    }
  }

  return {
    buildings,
    skyline,
    lamps,
    trees,
    piers,
    grandstands,
    pit,
    lampSpacing: LAMP_SPACING,
    lampOffset: LAMP_OFFSET,
    isSea,
    seaLimit,
    seaside,
    groundAt,
    seaEdge,
    bounds: { minX, maxX, minZ, maxZ },
    near,
  };
}
