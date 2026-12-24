/**
 * 차 밑 접지 그늘의 모양. 해가 없는 밤·흐린 날·그늘에서는 이것만이 차를 바닥에 붙인다.
 * 가운데만 짙으면 바퀴와 뒤 범퍼 밑이 밝아 차가 떠 보인다 → 바퀴 밑까지 고르게 짙고 판의 끝에서 빠르게 사라진다.
 */

/** 가장 짙은 곳에서 가리는 노면 빛의 몫. */
export const CONTACT_SHADE = 0.9;

/** 그늘 판이 차보다 넓고 긴 만큼(m). */
export const SHADE_MARGIN = { width: 0.45, length: 0.5 } as const;

/** 그늘 판 위 자리(가운데 0, 가장자리 ±1)의 짙기 0~1. */
export function contactShade(u: number, v: number): number {
  const d = Math.pow(Math.pow(u, 4) + Math.pow(v, 4), 0.25);
  return Math.max(0, 1 - Math.pow(d, 5)) ** 1.3;
}
