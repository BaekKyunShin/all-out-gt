import meta from './carOutlineMeta.json';

/**
 * 차마다 위에서 본 차체 윤곽의 왼쪽 반(앞 가운데 → 뒤 가운데, 차 중심에서 [앞으로, 왼쪽으로] m): 차끼리는 이 모양으로 부딪힌다.
 * 화면의 모델에서 잰 값이다 — 다시 재기: `node scripts/assets/car-outlines.mjs`.
 */
export const CAR_OUTLINES: Readonly<Record<string, readonly (readonly number[])[]>> = meta;
