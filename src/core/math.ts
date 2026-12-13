import { DMath } from '../sim/math/detMath';

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export const KMH = 1 / 3.6;

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function inverseLerp(a: number, b: number, x: number): number {
  return a === b ? 0 : (x - a) / (b - a);
}

export function remap(x: number, inMin: number, inMax: number, outMin: number, outMax: number, clamped = true): number {
  const t = inverseLerp(inMin, inMax, x);
  return lerp(outMin, outMax, clamped ? clamp(t, 0, 1) : t);
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp(inverseLerp(edge0, edge1, x), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 프레임 속도와 무관한 지수 감쇠 보간. lambda가 클수록 빨리 따라간다. */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return target + (current - target) * DMath.exp(-lambda * dt);
}

export function approach(current: number, target: number, maxDelta: number): number {
  const d = target - current;
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}

export function wrapAngle(a: number): number {
  let r = a % TAU;
  if (r <= -Math.PI) r += TAU;
  else if (r > Math.PI) r -= TAU;
  return r;
}

/** from에서 to로 가는 가장 짧은 부호 있는 각도 차. */
export function angleDelta(from: number, to: number): number {
  return wrapAngle(to - from);
}
