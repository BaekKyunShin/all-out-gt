import { MeshoptSimplifier } from 'meshoptimizer';
import type { Shell } from './isosurface.ts';

/** 겉면 한 조각: 꼭짓점마다 바깥 방향과, 코스에서 볼 때 화면 한 픽셀의 크기(m, 안 보이면 무한대). */
export interface Skin extends Shell {
  normal: Float32Array;
  need: Float32Array;
  /** 이웃 조각과 맞닿아 자리를 지켜야 하는 꼭짓점(1). 없으면 열린 변을 모두 지킨다. */
  lock?: Uint8Array;
  /** 그림 조각의 번호(땅 −1). 있으면 같은 자리라도 조각마다 다른 꼭짓점이다(shell.ts). */
  patch?: Int32Array;
  /** 하늘이 보이는 몫 0~1. */
  sky?: Float32Array;
}

/** 꼭짓점의 바깥 방향(닿은 삼각형의 넓이로 가중한 평균). */
export function normalsOf({ position: p, index }: Shell): Float32Array {
  const n = new Float32Array(p.length);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t]! * 3;
    const b = index[t + 1]! * 3;
    const c = index[t + 2]! * 3;
    const [ux, uy, uz] = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!];
    const [vx, vy, vz] = [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) {
      n[v]! += nx;
      n[v + 1]! += ny;
      n[v + 2]! += nz;
    }
  }
  for (let v = 0; v < n.length; v += 3) {
    const l = Math.hypot(n[v]!, n[v + 1]!, n[v + 2]!) || 1;
    n[v]! /= l;
    n[v + 1]! /= l;
    n[v + 2]! /= l;
  }
  return n;
}

/** 조각들을 하나로: 자리가 비트까지 같은 꼭짓점은 합친다(방향은 평균, need는 가장 촘촘한 값). */
export function join(parts: readonly Skin[]): Skin {
  const ids = new Map<string, number>();
  const position: number[] = [];
  const normal: number[] = [];
  const need: number[] = [];
  const patch: number[] = [];
  const sky: number[] = [];
  const index = new Uint32Array(parts.reduce((a, p) => a + p.index.length, 0));
  let at = 0;
  for (const p of parts) {
    const map = new Uint32Array(p.position.length / 3);
    for (let v = 0; v < map.length; v++) {
      const [x, y, z] = [p.position[v * 3]!, p.position[v * 3 + 1]!, p.position[v * 3 + 2]!];
      const key = p.patch ? `${x},${y},${z},${p.patch[v]!}` : `${x},${y},${z}`;
      let id = ids.get(key);
      if (id === undefined) {
        id = need.length;
        ids.set(key, id);
        position.push(x, y, z);
        normal.push(0, 0, 0);
        need.push(Infinity);
        if (p.patch) patch.push(p.patch[v]!);
        if (p.sky) sky.push(p.sky[v]!);
      }
      map[v] = id;
      for (let c = 0; c < 3; c++) normal[id * 3 + c]! += p.normal[v * 3 + c]!;
      need[id] = Math.min(need[id]!, p.need[v]!);
    }
    for (const v of p.index) index[at++] = map[v]!;
  }
  for (let v = 0; v < need.length; v++) {
    const l = Math.hypot(normal[v * 3]!, normal[v * 3 + 1]!, normal[v * 3 + 2]!) || 1;
    for (let c = 0; c < 3; c++) normal[v * 3 + c]! /= l;
  }
  const out: Skin = { position: Float32Array.from(position), normal: Float32Array.from(normal), need: Float32Array.from(need), index };
  if (patch.length > 0) out.patch = Int32Array.from(patch);
  if (sky.length > 0) out.sky = Float32Array.from(sky);
  return out;
}

/** 열린 변(한 삼각형만 쓰는 변)의 꼭짓점. */
export function rim({ position, index }: Shell): Uint8Array {
  const out = new Uint8Array(position.length / 3);
  const once = new Map<number, number>();
  const size = out.length;
  for (let t = 0; t < index.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = index[t + e]!;
    const b = index[t + ((e + 1) % 3)]!;
    const k = a < b ? a * size + b : b * size + a;
    once.set(k, (once.get(k) ?? 0) + 1);
  }
  for (const [k, n] of once) if (n === 1) out[Math.floor(k / size)] = out[k % size] = 1;
  return out;
}

/**
 * 필요한 촘촘함(need)을 고른다: 안 보이는 꼭짓점은 가장 가까운 보이는 값을 이어받고, 작은 값은 둘레로 번진다(reach m마다 e배까지만 성겨진다).
 * 덩어리마다 따로 잰 값이 들쭉날쭉해 그림 조각이 잘게 쪼개지는 것을 막는다.
 */
export function settle({ position: p, index, need }: Skin, reach: number): Float32Array {
  const n = need.length;
  const start = new Uint32Array(n + 1);
  for (const v of index) start[v + 1]! += 2;
  for (let v = 0; v < n; v++) start[v + 1]! += start[v]!;
  const at = start.slice(0, n);
  const near = new Uint32Array(index.length * 2);
  for (let t = 0; t < index.length; t += 3) for (let e = 0; e < 3; e++) {
    const v = index[t + e]!;
    near[at[v]!++] = index[t + ((e + 1) % 3)]!;
    near[at[v]!++] = index[t + ((e + 2) % 3)]!;
  }
  const far = (a: number, b: number): number => Math.hypot(p[a * 3]! - p[b * 3]!, p[a * 3 + 1]! - p[b * 3 + 1]!, p[a * 3 + 2]! - p[b * 3 + 2]!);
  /** 작은 값부터 이웃으로 번진다. */
  const flow = (cost: Float64Array, step: (d: number) => number, take: (from: number, to: number) => void): void => {
    const heap = new Heap(cost);
    for (let v = 0; v < n; v++) if (cost[v]! < Infinity) heap.push(v);
    for (let v = heap.pop(); v >= 0; v = heap.pop()) for (let k = start[v]!; k < start[v + 1]!; k++) {
      const q = near[k]!;
      const c = cost[v]! + step(far(v, q));
      if (c >= cost[q]! - 1e-9) continue;
      cost[q] = c;
      take(v, q);
      heap.push(q);
    }
  };
  const out = Float64Array.from(need);
  const most = need.reduce((a, v) => (v < Infinity && v > a ? v : a), 0);
  flow(Float64Array.from(need, (v) => (v < Infinity ? 0 : Infinity)), (d) => d, (a, b) => (out[b] = out[a]!));
  const log = Float64Array.from(out, (v) => Math.log(v < Infinity ? v : most));
  flow(log, (d) => d / reach, () => undefined);
  return Float32Array.from(log, Math.exp);
}

/** 값이 작은 번호부터 꺼내는 더미(값이 줄면 다시 넣는다 — 낡은 것은 꺼낼 때 버린다). */
class Heap {
  private readonly cost: Float64Array;
  private readonly ids: number[] = [];
  private readonly keys: number[] = [];

  constructor(cost: Float64Array) {
    this.cost = cost;
  }

  push(v: number): void {
    const { ids, keys } = this;
    const key = this.cost[v]!;
    let k = ids.length;
    while (k > 0) {
      const up = (k - 1) >> 1;
      if (keys[up]! <= key) break;
      ids[k] = ids[up]!;
      keys[k] = keys[up]!;
      k = up;
    }
    ids[k] = v;
    keys[k] = key;
  }

  pop(): number {
    const { ids, keys } = this;
    while (ids.length > 0) {
      const v = ids[0]!;
      const key = keys[0]!;
      const last = ids.pop()!;
      const lastKey = keys.pop()!;
      const n = ids.length;
      if (n > 0) {
        let k = 0;
        for (;;) {
          let c = k * 2 + 1;
          if (c >= n) break;
          if (c + 1 < n && keys[c + 1]! < keys[c]!) c++;
          if (keys[c]! >= lastKey) break;
          ids[k] = ids[c]!;
          keys[k] = keys[c]!;
          k = c;
        }
        ids[k] = last;
        keys[k] = lastKey;
      }
      if (key === this.cost[v]!) return v;
    }
    return -1;
  }
}

/** 고른 삼각형만 남기고 쓰지 않는 꼭짓점을 뺀다. */
export function pick(m: Skin, index: ArrayLike<number>): Skin {
  const map = new Int32Array(m.need.length).fill(-1);
  const from: number[] = [];
  const out = new Uint32Array(index.length);
  for (let k = 0; k < index.length; k++) {
    const v = index[k]!;
    if (map[v]! < 0) {
      map[v] = from.length;
      from.push(v);
    }
    out[k] = map[v]!;
  }
  const take = (src: Float32Array, size: number): Float32Array => {
    const d = new Float32Array(from.length * size);
    from.forEach((v, k) => {
      for (let c = 0; c < size; c++) d[k * size + c] = src[v * size + c]!;
    });
    return d;
  };
  const kept: Skin = { position: take(m.position, 3), normal: take(m.normal, 3), need: take(m.need, 1), index: out };
  if (m.lock) kept.lock = Uint8Array.from(from, (v) => m.lock![v]!);
  if (m.patch) kept.patch = Int32Array.from(from, (v) => m.patch![v]!);
  if (m.sky) kept.sky = Float32Array.from(from, (v) => m.sky![v]!);
  return kept;
}

/** 넓이가 없는 삼각형(줄이다 한 줄로 눌린 것)을 뺀다: 방향이 없어 그림 조각을 정할 수 없다. */
export function solid(m: Skin): Skin {
  const { position: p, index } = m;
  const keep: number[] = [];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3];
    const [ux, uy, uz] = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!];
    const [vx, vy, vz] = [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-4) keep.push(index[t]!, index[t + 1]!, index[t + 2]!);
  }
  return pick(m, keep);
}

/** 어긋남 error(m) 안에서 줄인다. 이웃 조각과 맞닿은 꼭짓점(lock, 없으면 열린 변 모두)은 그대로 둔다. MeshoptSimplifier.ready를 먼저 기다린다. */
export function shrink(m: Skin, error: number, bend = 0.45): Skin {
  if (m.index.length === 0) return m;
  // 방향이 크게 틀어지는 줄이기는 어긋난 거리로 쳐서 막는다: 무딘 능선과 뭉개진 턱이 남지 않게. 완만한 땅은 bend를 낮춰 더 줄인다.
  const weight = error * bend;
  const [index] = MeshoptSimplifier.simplifyWithAttributes(m.index, m.position, 3, m.normal, 3, [weight, weight, weight], m.lock ?? null, 0, error, m.lock ? ['ErrorAbsolute'] : ['LockBorder', 'ErrorAbsolute']);
  const { lock, ...rest } = pick(m, index);
  void lock;
  return rest;
}

/** 삼각형을 무게중심이 든 네모 칸(한 변 size, offset만큼 비킨)마다 나눈다. kind를 주면 종류끼리도 가른다. 두 묶음이 같이 쓰는 꼭짓점은 lock으로 표시한다. */
export function group(m: Skin, size: number, offset: number, kind: (t: number) => number = () => 0): Skin[] {
  const bins = new Map<string, number[]>();
  const { position: p, index } = m;
  for (let t = 0; t < index.length; t += 3) {
    let x = 0;
    let z = 0;
    for (let e = 0; e < 3; e++) {
      x += p[index[t + e]! * 3]! / 3;
      z += p[index[t + e]! * 3 + 2]! / 3;
    }
    const key = `${Math.floor((x + offset) / size)}_${Math.floor((z + offset) / size)}_${kind(t / 3)}`;
    const b = bins.get(key) ?? [];
    b.push(index[t]!, index[t + 1]!, index[t + 2]!);
    bins.set(key, b);
  }
  const keys = [...bins.keys()].sort();
  // 같은 자리의 꼭짓점(조각마다 하나씩)은 한 점으로 보고 지킨다.
  const spot = places(m);
  const owner = new Int32Array(m.need.length).fill(-1);
  const shared = new Uint8Array(m.need.length);
  keys.forEach((k, id) => {
    for (const v of bins.get(k)!) {
      const s = spot[v]!;
      if (owner[s] === -1) owner[s] = id;
      else if (owner[s] !== id) shared[s] = 1;
    }
  });
  const lock = Uint8Array.from(spot, (s) => shared[s]!);
  return keys.map((k) => pick({ ...m, lock }, bins.get(k)!));
}

/** 꼭짓점마다, 같은 자리에 있는 첫 꼭짓점의 번호. */
function places({ position: p, patch }: Skin): Uint32Array {
  const out = Uint32Array.from({ length: p.length / 3 }, (_, v) => v);
  if (!patch) return out;
  const first = new Map<string, number>();
  for (let v = 0; v < out.length; v++) {
    const key = `${p[v * 3]},${p[v * 3 + 1]},${p[v * 3 + 2]}`;
    const f = first.get(key);
    if (f === undefined) first.set(key, v);
    else out[v] = f;
  }
  return out;
}
