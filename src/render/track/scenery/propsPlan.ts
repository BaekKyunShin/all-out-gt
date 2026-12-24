import { createRng } from '../../../core/rng';
import { citySceneryOf, type TrackDef } from '../../../data/tracks/types';
import type { Track } from '../../../sim/track/track';
import { BUILDING_STYLE, underDeck, type CityPlan } from './cityPlan';
import { Footprints, TrackField } from './placement';

/** 보도 소품 종류. */
export const PROP_KINDS = ['trafficLight', 'lamp', 'bench', 'planter', 'hydrant', 'bollard', 'bin', 'sign'] as const;
export type PropKind = (typeof PROP_KINDS)[number];

/**
 * 소품 하나. 모델 기준: 원점 = 바닥 중심, +Y 위, +Z 앞(도로 쪽).
 * 신호등만 +Z가 렌즈(다가오는 차 쪽)이고, 팔은 변형 0이면 +X, 1이면 −X로 뻗는다.
 */
export interface PropSpot {
  kind: PropKind;
  /** 같은 종류 안의 모양 변형(소화전 새것·낡은 것, 화분 1~3, 신호등 팔 방향). */
  variant: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 놓을 때 기준으로 삼은 트랙 샘플과 방향(왼쪽 +1, 오른쪽 −1). */
  index: number;
  side: 1 | -1;
}

/** 바닥 부지(로컬 x 폭 w, 로컬 z 깊이 d, m). 변형마다 다르면 여러 개. */
const FOOTPRINTS: Record<PropKind, readonly { w: number; d: number }[]> = {
  trafficLight: [{ w: 0.6, d: 0.6 }],
  lamp: [{ w: 0.45, d: 0.45 }],
  bench: [{ w: 2.5, d: 0.75 }],
  planter: [
    { w: 0.92, d: 0.42 },
    { w: 1.26, d: 0.47 },
    { w: 0.92, d: 0.66 },
  ],
  hydrant: [{ w: 0.4, d: 0.4 }],
  bollard: [{ w: 0.26, d: 0.26 }],
  bin: [{ w: 0.6, d: 0.6 }],
  sign: [{ w: 0.3, d: 0.3 }],
};

export function footprintOf(kind: PropKind, variant: number): { w: number; d: number } {
  const list = FOOTPRINTS[kind];
  return list[Math.min(variant, list.length - 1)]!;
}

/** 머리가 1층 차양(외벽에서 1.7m, 높이 2.4~3.6m)에 닿을 수 있는 키 큰 소품. */
const TALL: ReadonlySet<PropKind> = new Set<PropKind>(['trafficLight', 'lamp', 'sign']);

/** 방호벽 두께(m). 소품의 "벽 뒤 거리"는 벽 바깥면에서 잰다. */
const WALL_T = 0.35;
/** 도로·런오프·벽 안쪽 면에서 부지까지 최소 여유. */
const CLEAR = 0.8;
/** 가로등·신호등·소화전이 서는 연석 쪽 줄(벽 바깥면에서). */
const CURB = 1.2;
/** 벤치·화분·휴지통이 서는 줄. */
const FURNITURE = 3.4;

/**
 * 도심 서킷 보도 소품 배치(순수 데이터, 시드가 같으면 결과도 같다).
 * 규칙: 도로·런오프·벽 + 여유, 바다, 건물(키 큰 소품은 차양 밖), 트랙 가로등·나무·교각, 관중석·출발 게이트를 피하고
 * 서로 겹치지 않는다. 신호등은 큰 코너 바깥과 긴 직선의 교차로 자리에, 나머지는 보도 띠를 따라 줄지어 놓는다.
 */
export function planStreetProps(track: Track, def: TrackDef, city: CityPlan, seed: number, density: number): PropSpot[] {
  const overpass = citySceneryOf(def)?.overpass;
  const rng = createRng((seed ^ 0x51ab1e) >>> 0);
  const field = new TrackField(track);
  const n = track.count;
  const idx = (s: number) => ((Math.round(s / track.spacing) % n) + n) % n;
  const dens = Math.max(0.2, Math.min(1, density));
  const out: PropSpot[] = [];
  const placed = new Footprints();

  const buildings = new Footprints();
  const pits = new Footprints();
  for (const b of city.buildings) {
    buildings.tryAdd(b.x, b.z, b.yaw, b.w, b.d);
    if (b.style === BUILDING_STYLE.pit) pits.tryAdd(b.x, b.z, b.yaw, b.w, b.d);
  }
  const piers = new Footprints();
  for (const p of city.piers) piers.tryAdd(p.x, p.z, p.yaw, 7, 2.6);

  const startI = idx(def.startS);
  const nearStart = (i: number) => Math.min((i - startI + n) % n, (startI - i + n) % n) * track.spacing <= 12;
  const inStand = (i: number, side: 1 | -1) =>
    city.grandstands.some((st) => st.side === side && (i - st.index0 + n) % n <= (st.index1 - st.index0 + n) % n);

  const belowDeck = (x: number, z: number) => overpass !== undefined && underDeck(overpass, x, z, 3, 3);

  const touchesSea = (x: number, z: number, yaw: number, w: number, d: number) => {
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
      if (city.isSea(x + lx * u * w + fx * v * d, z + lz * u * w + fz * v * d)) return true;
    }
    return false;
  };

  const fits = (kind: PropKind, i: number, side: 1 | -1, x: number, z: number, yaw: number, w: number, d: number): boolean => {
    if (nearStart(i) || inStand(i, side)) return false;
    const tall = TALL.has(kind);
    if (tall && belowDeck(x, z)) return false;
    // 해안 도로 바다 쪽(낮은 방호벽 구간): 키 큰 소품은 바다를 가리므로 세우지 않는다.
    if (tall && (side > 0 ? city.seaside.left : city.seaside.right)[i]! > 0) return false;
    if (placed.overlaps(x, z, yaw, w, d, 0.3)) return false;
    if (buildings.overlaps(x, z, yaw, w, d, tall ? 2.2 : 0.6)) return false;
    if (pits.overlaps(x, z, yaw, w, d, 4)) return false;
    if (piers.overlaps(x, z, yaw, w, d, 1)) return false;
    const r = Math.hypot(w, d) / 2;
    for (const l of city.lamps) if (Math.hypot(x - l.x, z - l.z) < r + (kind === 'lamp' ? 7 : 1.1)) return false;
    for (const t of city.trees) if (Math.hypot(x - t.x, z - t.z) < r + 1.4) return false;
    if (touchesSea(x, z, yaw, w + 2.4, d + 2.4)) return false;
    return field.rectClear(x, z, yaw, w, d, CLEAR);
  };

  /** 진행거리 s, 방향 side, 벽 바깥면에서 behind(m) 뒤 지점. */
  const spotAt = (s: number, side: 1 | -1, behind: number) => {
    const i = idx(s);
    const wall = side > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
    const off = side * (wall + WALL_T + behind);
    return { i, x: track.px[i]! + track.lx[i]! * off, z: track.pz[i]! + track.lz[i]! * off };
  };

  /** 진행거리 s, 방향 side, 벽 바깥면에서 behind(m) 뒤에 놓아 본다. 성공하면 놓은 소품. */
  const place = (kind: PropKind, variant: number, s: number, side: 1 | -1, behind: number): PropSpot | undefined => {
    const { i, x, z } = spotAt(s, side, behind);
    // 신호등은 렌즈가 다가오는 차를, 나머지는 앞(+Z)이 도로를 향한다.
    const yaw = kind === 'trafficLight' ? Math.atan2(-track.tx[i]!, -track.tz[i]!) : Math.atan2(-side * track.lx[i]!, -side * track.lz[i]!);
    const f = footprintOf(kind, variant);
    if (!fits(kind, i, side, x, z, yaw, f.w, f.d)) return undefined;
    placed.tryAdd(x, z, yaw, f.w, f.d);
    const spot: PropSpot = { kind, variant, x, y: city.groundAt(x, z), z, yaw, index: i, side };
    out.push(spot);
    return spot;
  };

  /** 자리가 막혀 있으면 앞뒤로 조금씩 옮겨 본다. */
  const placeNear = (kind: PropKind, variant: number, s: number, side: 1 | -1, behind: number, shifts: readonly number[]) => {
    for (const ds of shifts) {
      const p = place(kind, variant, s + ds, side, behind);
      if (p) return { spot: p, s: s + ds };
    }
    return undefined;
  };

  /** 쉼터: [화분][벤치][화분] + 휴지통, 화분 줄, 또는 벤치 둘 사이 휴지통. 벽에서 behind 뒤. */
  const seating = (s: number, side: 1 | -1, behind: number) => {
    const type = rng.next();
    if (type < 0.5) {
      if (!place('bench', 0, s, side, behind)) return;
      place('planter', rng.int(0, 1), s - 2.3, side, behind);
      place('planter', rng.int(0, 1), s + 2.3, side, behind);
      place('bin', 0, s + 3.9, side, behind);
    } else if (type < 0.78) {
      const v = rng.int(0, 2);
      for (let k = -1; k <= 1; k++) place('planter', v, s + k * 2.6, side, behind);
    } else {
      place('bench', 0, s - 1.95, side, behind);
      place('bin', 0, s, side, behind);
      place('bench', 0, s + 1.95, side, behind);
    }
  };

  // 1) 교차로 모퉁이: 신호등 + 거리 이름 표지판 + 휴지통 + 차량 진입을 막는 볼라드 줄 + 소화전 + 쉼터.
  const lights: { s: number; side: 1 | -1 }[] = [];
  const corner = (s: number, side: 1 | -1) => {
    const hit = placeNear('trafficLight', side > 0 ? 0 : 1, s, side, CURB, [0, 5, -5, 10, -10, 15]);
    if (!hit) return;
    const s0 = hit.s;
    lights.push({ s: s0, side });
    placeNear('sign', 0, s0 - 2.8, side, CURB, [0, -1.5, -3]);
    placeNear('bin', 0, s0 + 2.6, side, 2.2, [0, 1, 2]);
    const rowS = s0 + 5.5;
    for (let k = 0; k < 4; k++) place('bollard', 0, rowS, side, 3 + k * 1.7);
    if (rng.chance(0.65)) placeNear('hydrant', rng.int(0, 1), s0 - 7, side, 0.9, [0, -2, 2]);
    // 모퉁이 건너편 쉼터(코너에 다가갈 때 정면에 보인다).
    seating(s0 + 12, side, 4.2);
  };
  // 큰 코너(반경 60m 미만) 바깥, 진입 20m 앞.
  const sharp = (k: number) => Math.abs(track.curvature[k]!) > 1 / 60;
  let first = 0;
  while (first < n && sharp(first)) first++;
  for (let c = 0; c < n; c++) {
    const k0 = (first + c) % n;
    if (!sharp(k0)) continue;
    let best = k0;
    let k = k0;
    while (sharp(k) && c < n) {
      if (Math.abs(track.curvature[k]!) > Math.abs(track.curvature[best]!)) best = k;
      k = (k + 1) % n;
      c++;
    }
    corner(best * track.spacing - 20, track.curvature[best]! > 0 ? -1 : 1);
  }
  // 긴 직선: 앞뒤 90m 안에 신호등이 없으면 좌우 번갈아 교차로 자리를 만든다.
  {
    const step = 170 / (0.6 + 0.4 * dens);
    let side: 1 | -1 = rng.chance(0.5) ? 1 : -1;
    for (let s = rng.range(40, 100); s < track.length - 30; s += step * rng.range(0.85, 1.15)) {
      const gap = (a: number) => Math.min(Math.abs(a - s), track.length - Math.abs(a - s));
      if (lights.some((l) => gap(l.s) < 90)) continue;
      corner(s, side);
      side = side > 0 ? -1 : 1;
    }
  }
  const nearLight = (s: number, side: 1 | -1, within: number) =>
    lights.some((l) => l.side === side && Math.min(Math.abs(l.s - s), track.length - Math.abs(l.s - s)) < within);

  // 2) 보도 가로등(약 3.9m 주철 가로등): 연석 쪽 줄, 일정 간격. 가끔 옆에 휴지통.
  for (const side of [1, -1] as const) {
    const step = 26 / (0.75 + 0.25 * dens);
    for (let s = rng.range(0, step); s < track.length; s += step) {
      if (nearLight(s, side, 7)) continue;
      const hit = placeNear('lamp', 0, s, side, CURB, [0, 3, -3, 6, -6]);
      if (hit && rng.chance(0.22 * dens)) place('bin', 0, hit.s + 1.5, side, CURB + 0.15);
    }
  }

  // 3) 소화전: 연석 가까이 80~120m마다(모퉁이 소화전과 30m 안이면 건너뜀).
  for (const side of [1, -1] as const) {
    for (let s = rng.range(10, 60); s < track.length; s += rng.range(80, 120)) {
      if (!rng.chance(0.45 + 0.55 * dens)) continue;
      const at = spotAt(s, side, 0.9);
      if (out.some((p) => p.kind === 'hydrant' && Math.hypot(p.x - at.x, p.z - at.z) < 30)) continue;
      placeNear('hydrant', rng.int(0, 1), s, side, 0.9, [0, 2, -2, 4, -4]);
    }
  }

  // 4) 쉼터: 보도 안쪽 줄(벽 바깥 3~5m, 벽 너머로 잘 보이게)을 따라 32~50m마다.
  for (const side of [1, -1] as const) {
    for (let s = rng.range(5, 35); s < track.length; s += rng.range(32, 50)) {
      if (!rng.chance(0.35 + 0.65 * dens)) continue;
      seating(s, side, rng.range(FURNITURE - 0.4, FURNITURE + 1.6));
    }
  }

  // 5) 넓은 광장 앞: 보도와 광장을 나누는 볼라드 줄(건물이 없을 때만).
  for (const side of [1, -1] as const) {
    for (let s = rng.range(20, 80); s < track.length; s += rng.range(90, 140)) {
      if (!rng.chance(0.4 + 0.6 * dens)) continue;
      for (let k = -2; k <= 2; k++) place('bollard', 0, s + k * 1.8, side, 6.2);
    }
  }

  return out;
}
