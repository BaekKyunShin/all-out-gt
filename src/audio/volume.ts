/** 설정의 소리 크기(0~1) → 맨 끝에 거는 배수. 순수 계산(Web Audio를 모른다). */

/** 저장 기본값(보통). */
export const REFERENCE_VOLUME = 0.8;

/**
 * 설정값 → 맨 끝(클리퍼 뒤)의 배수: 끔 · 작게 · 보통 · 크게.
 * 2026-12-27까지의 보통(0.2)을 100으로 놓고 30 · 90 · 140으로 사용자가 듣고 정했다.
 * 모두 1보다 한참 작아, 크게도 컴프레서를 더 밀지 않고 여기서 키운다: 섞음은 어느 단계나 같고 찢어지지 않는다.
 */
const LEVELS: readonly (readonly [volume: number, output: number])[] = [
  [0, 0],
  [0.4, 0.06],
  [REFERENCE_VOLUME, 0.18],
  [1, 0.28],
];

/** 맨 끝에 거는 배수. 단계 사이의 값(손으로 고친 저장 등)은 이웃한 두 단계를 잇는다. */
export function outputGain(volume: number): number {
  const v = Number.isNaN(volume) ? REFERENCE_VOLUME : Math.min(1, Math.max(0, volume));
  const i = Math.max(1, LEVELS.findIndex(([at]) => v <= at));
  const [from, low] = LEVELS[i - 1]!;
  const [to, high] = LEVELS[i]!;
  return low + ((high - low) * (v - from)) / (to - from);
}
