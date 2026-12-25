import { MeshoptSimplifier } from 'meshoptimizer';
import type { Shell } from './isosurface.ts';

/** 겉면 한 조각: 꼭짓점마다 바깥 방향과, 코스에서 볼 때 화면 한 픽셀의 크기(m, 안 보이면 무한대). */
export interface Skin extends Shell {
  normal: Float32Array;
  need: Float32Array;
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
  const index = new Uint32Array(parts.reduce((a, p) => a + p.index.length, 0));
  let at = 0;
  for (const p of parts) {
    const map = new Uint32Array(p.position.length / 3);
    for (let v = 0; v < map.length; v++) {
      const [x, y, z] = [p.position[v * 3]!, p.position[v * 3 + 1]!, p.position[v * 3 + 2]!];
      const key = `${x},${y},${z}`;
      let id = ids.get(key);
      if (id === undefined) {
        id = need.length;
        ids.set(key, id);
        position.push(x, y, z);
        normal.push(0, 0, 0);
        need.push(Infinity);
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
  return { position: Float32Array.from(position), normal: Float32Array.from(normal), need: Float32Array.from(need), index };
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
  return { position: take(m.position, 3), normal: take(m.normal, 3), need: take(m.need, 1), index: out };
}

/** 어긋남 error(m) 안에서 줄인다. 열린 테두리는 그대로 둔다(이웃 조각과 맞물리게). MeshoptSimplifier.ready를 먼저 기다린다. */
export function shrink(m: Skin, error: number): Skin {
  if (m.index.length === 0) return m;
  // 방향이 크게 틀어지는 줄이기는 어긋난 거리로 쳐서 막는다: 무딘 능선과 뭉개진 턱이 남지 않게.
  const weight = error * 0.45;
  const [index] = MeshoptSimplifier.simplifyWithAttributes(m.index, m.position, 3, m.normal, 3, [weight, weight, weight], null, 0, error, ['LockBorder', 'ErrorAbsolute']);
  return pick(m, index);
}

/** 삼각형을 무게중심이 든 네모 칸(한 변 size, offset만큼 비킨)마다 나눈다. */
export function group(m: Skin, size: number, offset: number): Skin[] {
  const bins = new Map<string, number[]>();
  const { position: p, index } = m;
  for (let t = 0; t < index.length; t += 3) {
    let x = 0;
    let z = 0;
    for (let e = 0; e < 3; e++) {
      x += p[index[t + e]! * 3]! / 3;
      z += p[index[t + e]! * 3 + 2]! / 3;
    }
    const key = `${Math.floor((x + offset) / size)}_${Math.floor((z + offset) / size)}`;
    const b = bins.get(key) ?? [];
    b.push(index[t]!, index[t + 1]!, index[t + 2]!);
    bins.set(key, b);
  }
  return [...bins.keys()].sort().map((k) => pick(m, bins.get(k)!));
}
