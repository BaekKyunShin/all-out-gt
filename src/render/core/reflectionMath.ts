import { clamp, lerp, smoothstep } from '../../core/math';

/**
 * 젖은 노면 화면 공간 반사(SSR)의 수식. 셰이더(REFLECTION_MATH_GLSL)와 같은 식을 TS로도 두어 시험한다.
 * 상수를 바꾸면 GLSL에도 그대로 들어간다.
 */

/** 광선 한 줄의 선형 탐색 표본 수(그 뒤 이분 탐색으로 다듬는다). */
export const REFLECT_STEPS = 28;
/** 이분 탐색 횟수. */
export const REFINE_STEPS = 5;
/** 표본 간격 곡선 지수: 1보다 크면 가까운 곳(접촉 반사)을 촘촘히 본다. */
export const MARCH_POWER = 1.6;
/** 물이 고인 곳(덮임 1)·축축한 노면(덮임 낮음)의 반사 거칠기. */
export const ROUGH_POOL = 0.04;
export const ROUGH_DAMP = 0.32;
/** 반사 번짐 길이 배수(GGX 꼬리까지 포함한 눈에 띄는 길이 / α). */
export const STREAK_LEN = 2.0;
/** 번짐 최대 길이(화면 높이 비율)·최대 폭(화면 폭 비율). */
export const STREAK_MAX = 0.3;
export const STREAK_SIDE_MAX = 0.05;
/** 반사된 밝은 광원(장면 값 1~6 이상)을 얼마나 더 살릴지(장면 발광값이 실제보다 좁은 범위라서). */
export const HIGHLIGHT_BOOST = 1.5;

/** 화면 가장자리 페이드(uv 0~1): 가운데 1, 테두리 0. 화면 밖 정보가 없는 곳은 환경맵으로 넘긴다. */
export function edgeFade(u: number, v: number, margin: number): number {
  const d = Math.min(u, 1 - u, v, 1 - v);
  return smoothstep(0, margin, d);
}

/** i번째(0..n−1) 표본이 광선(화면 구간)의 어디쯤인지(0~1). jitter(0~1)는 칸 안에서만 민다. */
export function marchT(i: number, n: number, jitter: number): number {
  return Math.pow((i + jitter) / n, MARCH_POWER);
}

/** 광선이 표면을 지나쳤다고 볼 두께(m): 먼 곳은 깊이 정밀도·걸음이 커서 넉넉히. */
export function hitThickness(sceneDist: number, stepDelta: number): number {
  return Math.max(0.3, sceneDist * 0.035) + Math.abs(stepDelta);
}

/** 광선 깊이가 장면 표면 바로 뒤(두께 안)면 맞음. 훨씬 뒤면 물체 뒤로 지나간 것. */
export function acceptHit(rayDist: number, sceneDist: number, stepDelta: number): boolean {
  const behind = rayDist - sceneDist;
  return behind > 0 && behind < hitThickness(sceneDist, stepDelta);
}

/** 반사 세기(물 덮임 0~1) → 반사 흐림 거칠기. 고인 물은 거울, 축축한 노면은 넓게 번진다. */
export function coverageRoughness(weight: number): number {
  return lerp(ROUGH_DAMP, ROUGH_POOL, smoothstep(0.78, 0.98, weight));
}

export interface StreakKernel {
  /** 받는 픽셀 위쪽으로 모을 길이(화면 uv): 원천에서 아래(카메라 쪽)로 번지는 길이. */
  above: number;
  /** 아래쪽으로 모을 길이. */
  below: number;
  /** 좌우 반폭(화면 uv). */
  side: number;
}

/**
 * 젖은 노면 반사 번짐 크기. 스치는 각에서 미세면 기울기 α는 세로로는 거의 그대로(≈α 라디안),
 * 가로로는 2α·sinθ만큼만 퍼져(θ = 노면과 시선 사이 각) 세로로 긴 줄기가 된다. 카메라 쪽으로 조금 더 길다.
 * contact(0~1): 반사된 물체가 노면에 가까울수록 작다(접촉 반사는 또렷).
 */
export function streakKernel(roughness: number, nDotV: number, contact: number, tanHalfFov: number, aspect: number): StreakKernel {
  const a = roughness * roughness;
  const len = STREAK_LEN * a * contact;
  const perRadY = 0.5 / tanHalfFov;
  const perRadX = perRadY / aspect;
  return {
    above: Math.min(len * perRadY * 1.3, STREAK_MAX),
    below: Math.min(len * perRadY * 0.7, STREAK_MAX),
    side: Math.min(len * 2 * Math.max(nDotV, 0.04) * perRadX, STREAK_SIDE_MAX),
  };
}

/** 접촉 반사 선명도: 반사된 물체까지 거리 / (그 거리 + 카메라에서 노면까지 거리). */
export function contactFactor(hitDist: number, viewDist: number): number {
  return clamp(hitDist / Math.max(hitDist + viewDist, 1e-6), 0.12, 1);
}

/** 차 밑바닥과 차체 아래쪽으로 치는 높이(m)와 네모에서 둥글게 깎는 모서리(m), 차 크기보다 안으로 들이는 폭(m). */
export const CAR_LOW = 0.12;
export const CAR_HIGH = 0.5;
export const CAR_ROUND = 0.5;
export const CAR_INSET = 0.08;
/** 차에 든 광선이 화면에서 맞은 면이 이보다 멀면(m) 차 너머의 것이다. */
export const CAR_REACH = 5;
/** 반사 패스가 한 번에 보는 차 수(내 차와 가까운 차). */
export const MAX_REFLECTED_CARS = 8;

/**
 * 반사 광선이 차 밑바닥이나 차체 아래쪽에 드는 거리(m). 안 들면 −1. 자리와 방향은 차 기준(x 옆 · y 위 · z 앞, 바닥 한가운데가 원점).
 * 높이 오른 광선은 보이는 차체에 맞으므로(화면에서 찾는다) 여기서는 치지 않는다.
 */
export function carEntry(origin: readonly [number, number, number], dir: readonly [number, number, number], halfWidth: number, halfLength: number): number {
  const h = [halfWidth - CAR_INSET, 0, halfLength - CAR_INSET] as const;
  let near = 0;
  let far = Infinity;
  for (let i = 0; i < 3; i++) {
    const d = Math.abs(dir[i]!) < 1e-6 ? 1e-6 : dir[i]!;
    const a = ((i === 1 ? CAR_LOW : -h[i]!) - origin[i]!) / d;
    const b = ((i === 1 ? CAR_HIGH : h[i]!) - origin[i]!) / d;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  if (near > far) return -1;
  const corner = (i: 0 | 2): number => Math.max(Math.abs(origin[i] + dir[i] * near) - h[i] + CAR_ROUND, 0);
  return Math.hypot(corner(0), corner(2)) > CAR_ROUND ? -1 : near;
}

/** 위 식들의 GLSL 판(같은 상수). */
export const REFLECTION_MATH_GLSL = /* glsl */ `
#define REFLECT_STEPS ${REFLECT_STEPS}
#define REFINE_STEPS ${REFINE_STEPS}
const float MARCH_POWER = ${MARCH_POWER.toFixed(4)};
const float ROUGH_POOL = ${ROUGH_POOL.toFixed(4)};
const float ROUGH_DAMP = ${ROUGH_DAMP.toFixed(4)};
const float STREAK_LEN = ${STREAK_LEN.toFixed(4)};
const float STREAK_MAX = ${STREAK_MAX.toFixed(4)};
const float STREAK_SIDE_MAX = ${STREAK_SIDE_MAX.toFixed(4)};
const float HIGHLIGHT_BOOST = ${HIGHLIGHT_BOOST.toFixed(4)};
const float CAR_LOW = ${CAR_LOW.toFixed(4)};
const float CAR_HIGH = ${CAR_HIGH.toFixed(4)};
const float CAR_ROUND = ${CAR_ROUND.toFixed(4)};
const float CAR_INSET = ${CAR_INSET.toFixed(4)};
const float CAR_REACH = ${CAR_REACH.toFixed(4)};

float edgeFade(vec2 uv, float margin) {
  float d = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  return smoothstep(0.0, margin, d);
}
float marchT(float i, float n, float jitter) {
  return pow((i + jitter) / n, MARCH_POWER);
}
float hitThickness(float sceneDist, float stepDelta) {
  return max(0.3, sceneDist * 0.035) + abs(stepDelta);
}
float coverageRoughness(float weight) {
  return mix(ROUGH_DAMP, ROUGH_POOL, smoothstep(0.78, 0.98, weight));
}
/** x = 위쪽으로 모을 길이, y = 아래쪽, z = 좌우 반폭(화면 uv). */
vec3 streakKernel(float roughness, float nDotV, float contact, float tanHalfFov, float aspect) {
  float a = roughness * roughness;
  float len = STREAK_LEN * a * contact;
  float perRadY = 0.5 / tanHalfFov;
  float perRadX = perRadY / aspect;
  return vec3(min(len * perRadY * 1.3, STREAK_MAX), min(len * perRadY * 0.7, STREAK_MAX), min(len * 2.0 * max(nDotV, 0.04) * perRadX, STREAK_SIDE_MAX));
}
float contactFactor(float hitDist, float viewDist) {
  return clamp(hitDist / max(hitDist + viewDist, 1e-6), 0.12, 1.0);
}
/** size = (반폭, 반길이). */
float carEntry(vec3 o, vec3 d, vec2 size) {
  vec2 h = size - CAR_INSET;
  vec3 inv = 1.0 / mix(d, vec3(1e-6), lessThan(abs(d), vec3(1e-6)));
  vec3 a = (vec3(-h.x, CAR_LOW, -h.y) - o) * inv;
  vec3 b = (vec3(h.x, CAR_HIGH, h.y) - o) * inv;
  vec3 lo = min(a, b);
  vec3 hi = max(a, b);
  float t = max(max(lo.x, lo.y), max(lo.z, 0.0));
  if (t > min(hi.x, min(hi.y, hi.z))) return -1.0;
  vec2 c = max(abs((o + d * t).xz) - h + CAR_ROUND, 0.0);
  return dot(c, c) > CAR_ROUND * CAR_ROUND ? -1.0 : t;
}
`;
