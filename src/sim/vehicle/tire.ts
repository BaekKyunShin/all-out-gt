import { DMath } from '../math/detMath';

/** 간이 Pacejka(매직 포뮬러) 계수. 최대값은 1로 정규화한다. */
export interface TireShape {
  B: number;
  C: number;
  E: number;
}

/** 최대 그립 ≈ 7°, 크게 미끄러져도 약 90% 유지하는 관대한 곡선. */
export const DEFAULT_TIRE: TireShape = { B: 26, C: 1.3, E: 0.3 };

/**
 * 미끄럼각 alpha(rad)에 대한 정규화 횡력(-1~1).
 * alpha는 -atan2(횡속도, |종속도|)로 정의해 양수 미끄럼이 양수 힘을 낸다.
 */
export function lateralCurve(alpha: number, shape: TireShape): number {
  const x = shape.B * alpha;
  return DMath.sin(shape.C * DMath.atan(x - shape.E * (x - DMath.atan(x))));
}

export interface CombinedForce {
  fx: number;
  fy: number;
  /** 마찰원 사용률(0~1). 스키드·연기 세기에 쓴다. */
  usage: number;
}

/** 종력 우선 마찰원: 가속·제동에 그립을 쓰면 남은 만큼만 횡력이 가능하다. */
export function combineForces(fxDemand: number, fyRaw: number, fMax: number, out: CombinedForce): CombinedForce {
  if (fMax <= 0) {
    out.fx = 0;
    out.fy = 0;
    out.usage = 0;
    return out;
  }
  const fx = fxDemand > fMax ? fMax : fxDemand < -fMax ? -fMax : fxDemand;
  const fyMax = Math.sqrt(Math.max(0, fMax * fMax - fx * fx));
  const fy = fyRaw > fyMax ? fyMax : fyRaw < -fyMax ? -fyMax : fyRaw;
  out.fx = fx;
  out.fy = fy;
  out.usage = Math.min(1, DMath.hypot2(fx, fy) / fMax);
  return out;
}

/**
 * 마찰 타원: 종·횡 한계가 다를 때(제동 그립 ≠ 선회 그립). 종력 우선으로
 * (fx/fxMax)² + (fy/fyMax)² ≤ 1 을 만족시킨다.
 */
export function combineEllipse(fxDemand: number, fyRaw: number, fxMax: number, fyMax: number, out: CombinedForce): CombinedForce {
  if (fxMax <= 0 || fyMax <= 0) {
    out.fx = 0;
    out.fy = 0;
    out.usage = 0;
    return out;
  }
  let x = fxDemand / fxMax;
  x = x > 1 ? 1 : x < -1 ? -1 : x;
  const yLim = Math.sqrt(Math.max(0, 1 - x * x));
  let y = fyRaw / fyMax;
  y = y > yLim ? yLim : y < -yLim ? -yLim : y;
  out.fx = x * fxMax;
  out.fy = y * fyMax;
  out.usage = Math.min(1, DMath.hypot2(x, y));
  return out;
}
