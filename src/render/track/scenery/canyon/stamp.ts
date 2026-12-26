/** 그림 한 칸의 크기를 나타내는 눈금(3%씩). 조각의 칸 크기는 언제나 이 눈금 위에 있다 — 굽는 쪽과 게임이 같이 쓴다. */
const BASE = 0.05;
const STEPS = 24;
export const STAMPS = 256;

/** 눈금마다 한 칸의 크기(m). 곱하기만으로 셈한다(지수 함수는 엔진마다 끝자리가 다르다). */
const SIZES = (() => {
  const out = new Float64Array(STAMPS);
  let v = BASE;
  for (let k = 0; k < STAMPS; k++, v *= 1.029302236643492) out[k] = v;
  return out;
})();

/** 눈금 → 한 칸의 크기(m). */
export const texelOf = (stamp: number): number => SIZES[stamp]!;

/** 이 크기(m)보다 성기지 않은 가장 큰 눈금. */
export function stampOf(texel: number): number {
  let k = 0;
  while (k + 1 < STAMPS && SIZES[k + 1]! <= texel * (1 + 1e-9)) k++;
  return k;
}

/** 눈금을 0~1로 읽은 값 → 한 칸의 크기(m, GLSL 식). */
export const texelGlsl = (code: string): string => `(${BASE.toFixed(3)} * exp2(${code} * ${(255 / STEPS).toFixed(5)}))`;
