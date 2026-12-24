import { DMath } from '../math/detMath';

/** 위에서 본 차의 볼록한 모양(차 중심 기준). 꼭짓점은 앞 가운데에서 왼쪽으로 돈다. */
export interface Outline {
  readonly size: number;
  /** 꼭짓점(앞으로 · 왼쪽으로, m). */
  readonly ahead: Float64Array;
  readonly left: Float64Array;
  /** 변 i(꼭짓점 i → i+1)의 바깥 방향과, 중심에서 그 변까지의 거리(m). */
  readonly nAhead: Float64Array;
  readonly nLeft: Float64Array;
  readonly off: Float64Array;
  /** 중심에서 가장 먼 꼭짓점까지(m). */
  readonly reach: number;
}

/** 놓인 차 한 대(Vehicle이 그대로 맞는다). */
export interface Placed { x: number; z: number; yaw: number; params: { outline: Outline } }

/** 두 차 사이. */
export interface Gap {
  /** 틈(m, 겹쳐 있으면 0 아래). */
  gap: number;
  /** a에서 b 쪽으로 떼어 놓는 방향. */
  nx: number;
  nz: number;
  /** 가장 가까운(깊이 들어간) 꼭짓점. */
  x: number;
  z: number;
}

/** 꼭짓점 수의 위 한계(양쪽을 합쳐). */
const MOST = 64;
const SA = { sin: 0, cos: 0 }, SB = { sin: 0, cos: 0 };
const pa = new Float64Array(MOST * 2), pb = new Float64Array(MOST * 2);
const found: Gap = { gap: 0, nx: 0, nz: 0, x: 0, z: 0 };

/** 왼쪽 반(앞 가운데 → 뒤 가운데, [앞으로, 왼쪽으로])을 좌우로 펼친 모양. */
export function outlineFrom(half: readonly (readonly number[])[]): Outline {
  const right = half.filter((p) => p[1]! > 0).map((p) => [p[0]!, -p[1]!]).reverse();
  const all = [...half, ...right], size = all.length;
  if (size > MOST) throw new Error(`차 윤곽의 꼭짓점이 너무 많다: ${size}`);
  const row = (): Float64Array => new Float64Array(size);
  const o = { size, ahead: row(), left: row(), nAhead: row(), nLeft: row(), off: row(), reach: 0 };
  all.forEach(([a, l], i) => {
    const next = all[(i + 1) % size]!, da = next[0]! - a!, dl = next[1]! - l!, long = DMath.hypot2(da, dl);
    o.ahead[i] = a!;
    o.left[i] = l!;
    o.nAhead[i] = dl / long;
    o.nLeft[i] = -da / long;
    o.off[i] = (a! * dl - l! * da) / long;
    o.reach = Math.max(o.reach, DMath.hypot2(a!, l!));
  });
  return o;
}

export const boxOutline = (halfLength: number, halfWidth: number): Outline =>
  outlineFrom([[halfLength, halfWidth], [-halfLength, halfWidth]]);

function place(o: Outline, v: Placed, { sin, cos }: typeof SA, out: Float64Array): void {
  for (let i = 0; i < o.size; i++) {
    out[i * 2] = v.x + sin * o.ahead[i]! + cos * o.left[i]!;
    out[i * 2 + 1] = v.z + cos * o.ahead[i]! - sin * o.left[i]!;
  }
}

/** o의 변마다 상대 꼭짓점이 얼마나 떨어졌는지 보고, 지금까지보다 넓으면 found에 적는다. side = 1이면 o가 a. */
function widest(o: Outline, v: Placed, { sin, cos }: typeof SA, points: Float64Array, count: number, side: 1 | -1, stop: number): void {
  for (let i = 0; i < o.size; i++) {
    const nx = sin * o.nAhead[i]! + cos * o.nLeft[i]!, nz = cos * o.nAhead[i]! - sin * o.nLeft[i]!;
    const off = o.off[i]!;
    let low = Infinity, at = 0;
    // 찾은 것보다 넓을 수 없게 되면 그 변은 바로 그친다(여러 대가 뭉치면 여기가 가장 오래 돈다)
    for (let k = 0; k < count && low - off > found.gap; k++) {
      const d = (points[k * 2]! - v.x) * nx + (points[k * 2 + 1]! - v.z) * nz;
      if (d < low) {
        low = d;
        at = k;
      }
    }
    const gap = low - off;
    if (gap <= found.gap) continue;
    found.gap = gap;
    found.nx = nx * side;
    found.nz = nz * side;
    found.x = points[at * 2]!;
    found.z = points[at * 2 + 1]!;
    if (gap > stop) return;
  }
}

/**
 * 두 차 사이의 틈과 떼어 놓는 방향(볼록한 모양끼리의 분리축). 같은 객체를 고쳐 쓴다.
 * stop(m)보다 벌어진 것을 알면 거기서 그친다(부딪혔는지만 볼 때는 0).
 */
export function gapBetween(a: Placed, b: Placed, stop = Infinity): Readonly<Gap> {
  const oa = a.params.outline, ob = b.params.outline;
  DMath.sincos(a.yaw, SA);
  DMath.sincos(b.yaw, SB);
  found.gap = -Infinity;
  place(ob, b, SB, pb);
  widest(oa, a, SA, pb, ob.size, 1, stop);
  if (found.gap > stop) return found;
  place(oa, a, SA, pa);
  widest(ob, b, SB, pa, oa.size, -1, stop);
  return found;
}

/** (dx, dz) 쪽으로 차 중심에서 가장 멀리 나온 꼭짓점까지의 거리(m). tip에 그 꼭짓점의 자리를 적는다. */
export function farthest(v: Placed, dx: number, dz: number, tip?: { x: number; z: number }): number {
  const o = v.params.outline, { sin, cos } = DMath.sincos(v.yaw, SA);
  const ahead = sin * dx + cos * dz, left = cos * dx - sin * dz;
  let far = -Infinity, at = 0;
  for (let i = 0; i < o.size; i++) {
    const d = o.ahead[i]! * ahead + o.left[i]! * left;
    if (d > far) {
      far = d;
      at = i;
    }
  }
  if (tip) {
    tip.x = v.x + sin * o.ahead[at]! + cos * o.left[at]!;
    tip.z = v.z + cos * o.ahead[at]! - sin * o.left[at]!;
  }
  return far;
}
