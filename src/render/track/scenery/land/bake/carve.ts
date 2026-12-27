import { makeRaster, type Raster } from './raster.ts';

export interface RoadPoint {
  x: number;
  /** 노면(중심선) 높이. */
  y: number;
  z: number;
  /** 왼쪽 방향(수평 단위 벡터). */
  lx: number;
  lz: number;
  /** 왼쪽으로 1m 갈 때 노면이 오르는 높이(기울인 길). 도로 폭(half) 밖은 가장자리 높이로 평평하다(roadMesh의 surfaceY와 같다). */
  slope: number;
  half: number;
  /** 중심선에서 왼쪽·오른쪽 벽까지(m). */
  left: number;
  right: number;
}

export interface Carved {
  height: Raster;
  /** 깎은 깊이(+)·돋운 높이(−)(m). */
  cut: Raster;
  /** 가장 가까운 벽 바깥면까지의 거리(m, 벽 안은 0, REACH 밖은 REACH). */
  away: Raster;
  /** 벽 안쪽으로 들어온 깊이(m, 밖은 0): 도로와 길옆 면이 덮는 땅이다. */
  under: Raster;
}

/** 노면 아래로 띄우는 틈(m) — 도로·길옆 면 위로 땅이 올라오지 않게. */
const GAP = 0.12;
/** 벽 바깥면까지의 여유(m). */
const WALL = 0.6;

export interface CarveRule {
  /** 벽에서 이보다 먼(m) 땅은 건드리지 않는다. */
  reach: number;
  /** 돋운 비탈의 기울기. */
  fill: number;
  /** 벽 바깥 d(m)에서 노면 위로 남겨 둘 수 있는 높이(x·z·노면 높이 y는 결을 넣을 때 쓴다). 무한대면 그대로 둔다. */
  cut(d: number, x: number, z: number, y: number): number;
  /** 깎인 꼭대기를 둥글리는 폭의 상한(m). */
  round: number;
}

/** 산비탈의 규칙: 길 곁은 완만한 풀 비탈, 그 위는 가파른 바위. */
const HILLSIDE: CarveRule = { reach: 60, fill: 0.6, cut: (d) => (d < 5 ? d * 0.55 : 2.75 + (d - 5) * 1.7), round: 4 };

/** 땅을 [도로 − 돋움 비탈, 도로 + 깎음 비탈] 안으로 누른다. 원본은 그대로 두고 새 격자를 만든다. */
export function carve(h: Raster, road: readonly RoadPoint[], rule: CarveRule = HILLSIDE): Carved {
  const { reach: REACH, fill: FILL } = rule;
  const n = h.w * h.h;
  const mk = (v: number): Raster => {
    const r = makeRaster(h.w, h.h, h.step, h.x0, h.z0);
    r.data.fill(v);
    return r;
  };
  const lo = new Float32Array(n).fill(-Infinity);
  const hi = new Float32Array(n).fill(Infinity);
  const loAway = new Float32Array(n);
  const hiAway = new Float32Array(n);
  const away = mk(REACH);
  const A = away.data;
  const under = mk(0);
  for (let q = 0; q < road.length; q++) {
    const p = road[q]!;
    // 달리는 방향의 오르막: 앞뒤 점에서 잰다(왼쪽이 lx·lz면 앞은 −lz·lx).
    const a = road[Math.max(0, q - 1)]!;
    const b = road[Math.min(road.length - 1, q + 1)]!;
    const run = (b.x - a.x) * -p.lz + (b.z - a.z) * p.lx;
    const grade = run !== 0 ? (b.y - a.y) / run : 0;
    const r = Math.max(p.left, p.right) + WALL + REACH;
    const i0 = Math.max(0, Math.ceil((p.x - r - h.x0) / h.step));
    const i1 = Math.min(h.w - 1, Math.floor((p.x + r - h.x0) / h.step));
    const j0 = Math.max(0, Math.ceil((p.z - r - h.z0) / h.step));
    const j1 = Math.min(h.h - 1, Math.floor((p.z + r - h.z0) / h.step));
    for (let j = j0; j <= j1; j++) {
      const dz = h.z0 + j * h.step - p.z;
      for (let i = i0; i <= i1; i++) {
        const dx = h.x0 + i * h.step - p.x;
        const lat = dx * p.lx + dz * p.lz;
        const along = dz * p.lx - dx * p.lz;
        const side = Math.abs(lat);
        // 이 점에서 직각으로 내다본 띠만 맡는다(앞뒤 점의 높이가 섞이면 오르막에서 땅이 노면을 뚫는다). 굽은 길 바깥은 띠가 벌어지므로 멀수록 넓게.
        if (Math.abs(along) > 0.6 + side * 0.06) continue;
        const d = side - (lat >= 0 ? p.left : p.right) - WALL;
        if (d > REACH) continue;
        const o = d > 0 ? d : 0;
        const k = j * h.w + i;
        const y = p.y + along * grade + Math.max(-p.half, Math.min(p.half, lat)) * p.slope - GAP;
        if (o < A[k]!) A[k] = o;
        if (-d > under.data[k]!) under.data[k] = -d;
        if (y - o * FILL > lo[k]!) {
          lo[k] = y - o * FILL;
          loAway[k] = o;
        }
        const top = y + rule.cut(o, h.x0 + i * h.step, h.z0 + j * h.step, y);
        if (top < hi[k]!) {
          hi[k] = top;
          hiAway[k] = o;
        }
      }
    }
  }
  const height = mk(0);
  const cut = mk(0);
  for (let k = 0; k < n; k++) {
    const y = h.data[k]!;
    let v = y;
    if (lo[k]! > hi[k]!) {
      // 위아래로 붙은 두 구간: 벽 밑은 지키고 사이는 거리로 잇는다.
      const a = loAway[k]!;
      const b = hiAway[k]!;
      v = a + b > 0 ? (lo[k]! * b + hi[k]! * a) / (a + b) : hi[k]!;
    } else if (y < lo[k]!) v = lo[k]!;
    else {
      // 깎인 꼭대기를 둥글게: 벽에서 멀수록 넓게 섞는다(길 위는 그대로). 칼처럼 꺾이면 빛과 눈이 삼각형마다 톱니로 갈린다.
      const round = Math.min(rule.round, hiAway[k]! * 0.5);
      const gap = Math.abs(y - hi[k]!);
      v = Math.min(y, hi[k]!);
      if (gap < round) v -= (round - gap) ** 2 / (4 * round);
    }
    height.data[k] = v;
    cut.data[k] = y - v;
  }
  return { height, cut, away, under };
}
