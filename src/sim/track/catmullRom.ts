/** 호 길이 표의 기본 나눔 수(three `Curve.arcLengthDivisions` 기본값). */
const DEFAULT_DIVISIONS = 200;

/** 3차원 점(읽기·쓰기). */
export interface P3 {
  x: number;
  y: number;
  z: number;
}

const dist2 = (a: P3, b: P3): number => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
};
/** centripetal 매개 간격: |p − q|^0.5 = (d²)^0.25 = √√d²(IEEE 제곱근만 — 엔진마다 같다. three는 Math.pow(d², 0.25)). */
const quarter = (d2: number): number => Math.sqrt(Math.sqrt(d2));

/** three `CubicPoly.initNonuniformCatmullRom` + `calc`와 같은 식·같은 계산 순서. */
function cubic(x0: number, x1: number, x2: number, x3: number, dt0: number, dt1: number, dt2: number, s: number): number {
  // [t1, t2] 구간의 접선을 [0, 1] 매개로 다시 잰다
  let t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1;
  let t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2;
  t1 *= dt1;
  t2 *= dt1;
  const c2 = -3 * x1 + 3 * x2 - 2 * t1 - t2;
  const c3 = 2 * x1 - 2 * x2 + t1 + t2;
  const s2 = s * s;
  const s3 = s2 * s;
  return x1 + t1 * s + c2 * s2 + c3 * s3;
}

/**
 * 닫힌 centripetal Catmull-Rom 곡선: three r186 `CatmullRomCurve3(points, true, 'centripetal')`와 같은 식을 결정론 연산으로 옮긴 것
 * (트랙 표본이 브라우저·서버 어디서나 비트까지 같게 — 온라인 기록판 검증). 트랙 짓기(track.ts)만 쓴다.
 * 만들 때 three 기본(arcLengthDivisions = 200)으로 호 길이 표를 지어 곧바로 쓸 수 있다. 더 촘촘히 하려면 updateLengths(n).
 */
export class ClosedCentripetalCurve {
  private readonly pts: readonly P3[];
  private lengths: number[] = [];

  constructor(points: readonly P3[]) {
    if (points.length < 4) throw new Error('곡선 제어점은 4개 이상이어야 합니다');
    this.pts = points;
    this.updateLengths(DEFAULT_DIVISIONS);
  }

  /** 곡선 길이(마지막 호 길이 표 기준 — 처음엔 200칸). */
  get length(): number {
    return this.lengths[this.lengths.length - 1]!;
  }

  /** t ∈ [0, 1] → 점. three `getPoint`과 같은 식. */
  point(t: number, out: P3): P3 {
    const pts = this.pts;
    const l = pts.length;
    const p = l * t;
    let i = Math.floor(p);
    const weight = p - i;
    i += i > 0 ? 0 : (Math.floor(Math.abs(i) / l) + 1) * l;
    const p0 = pts[(i - 1) % l]!;
    const p1 = pts[i % l]!;
    const p2 = pts[(i + 1) % l]!;
    const p3 = pts[(i + 2) % l]!;
    let dt0 = quarter(dist2(p0, p1));
    let dt1 = quarter(dist2(p1, p2));
    let dt2 = quarter(dist2(p2, p3));
    // 겹친 점 보호(three와 같다)
    if (dt1 < 1e-4) dt1 = 1;
    if (dt0 < 1e-4) dt0 = dt1;
    if (dt2 < 1e-4) dt2 = dt1;
    out.x = cubic(p0.x, p1.x, p2.x, p3.x, dt0, dt1, dt2, weight);
    out.y = cubic(p0.y, p1.y, p2.y, p3.y, dt0, dt1, dt2, weight);
    out.z = cubic(p0.z, p1.z, p2.z, p3.z, dt0, dt1, dt2, weight);
    return out;
  }

  /** 호 길이 표(three `getLengths(divisions)`). */
  updateLengths(divisions: number): void {
    const cache = [0];
    let sum = 0;
    const last = this.point(0, { x: 0, y: 0, z: 0 });
    const cur = { x: 0, y: 0, z: 0 };
    for (let k = 1; k <= divisions; k++) {
      this.point(k / divisions, cur);
      sum += Math.sqrt(dist2(cur, last));
      cache.push(sum);
      last.x = cur.x;
      last.y = cur.y;
      last.z = cur.z;
    }
    this.lengths = cache;
  }

  /** 호 길이 비율 u → 매개변수 t(three `getUtoTmapping(u)`). */
  uToT(u: number): number {
    const arc = this.lengths;
    const il = arc.length;
    const target = u * arc[il - 1]!;
    // 목표보다 작은 것 중 가장 큰 칸을 이분 탐색
    let low = 0;
    let high = il - 1;
    while (low <= high) {
      const i = Math.floor(low + (high - low) / 2);
      const c = arc[i]! - target;
      if (c < 0) low = i + 1;
      else if (c > 0) high = i - 1;
      else {
        high = i;
        break;
      }
    }
    const i = high;
    if (arc[i] === target) return i / (il - 1);
    const before = arc[i]!;
    const after = arc[i + 1]!;
    return (i + (target - before) / (after - before)) / (il - 1);
  }

  /** 단위 접선(three `getTangent` — 앞뒤 0.0001 차분을 정규화). */
  tangent(t: number, out: P3): P3 {
    const a = this.point(Math.max(0, t - 0.0001), { x: 0, y: 0, z: 0 });
    const b = this.point(Math.min(1, t + 0.0001), { x: 0, y: 0, z: 0 });
    out.x = b.x - a.x;
    out.y = b.y - a.y;
    out.z = b.z - a.z;
    const inv = 1 / (Math.sqrt(out.x * out.x + out.y * out.y + out.z * out.z) || 1);
    out.x *= inv;
    out.y *= inv;
    out.z *= inv;
    return out;
  }
}
