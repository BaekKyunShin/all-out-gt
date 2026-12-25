/** 꼭짓점의 층 칸(u16)에 그림의 층과 그 조각의 한 칸 크기를 함께 담는다: 가까운 결을 실제 크기로 깔 때 쓴다. 굽는 쪽과 게임이 같이 쓴다. */
const BASE = 0.05;
const STEPS = 24;

/** texel(m) → 층 + 256 × 눈금(2.9%씩). */
export const stampOf = (layer: number, texel: number): number => layer + 256 * Math.min(255, Math.max(0, Math.round(STEPS * Math.log2(texel / BASE))));

/** 눈금을 0~1로 읽은 값 → 한 칸의 크기(m, GLSL 식). */
export const texelGlsl = (code: string): string => `(${BASE.toFixed(3)} * exp2(${code} * ${(255 / STEPS).toFixed(5)}))`;
