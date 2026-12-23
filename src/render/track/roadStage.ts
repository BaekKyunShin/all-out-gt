import { Vector3 } from 'three';

/**
 * 친구 방에서만 바뀌는 노면의 모습. 모든 노면 재질이 같은 유니폼을 읽어, 트랙을 바꿔 재질을 새로 지어도 남고 셰이더를 다시 짓지 않는다.
 * 바꾸는 쪽은 room/roomCars.ts 하나 — 혼자 하는 레이스 · 기록 도전 · 메뉴는 처음 값 그대로다.
 */

/** 출발 칸 하나: 앞 선이 출발선에서 뒤로 back(m), 가운데가 도로 가운데에서 왼쪽으로 lateral(m). */
export interface GridBox {
  readonly back: number;
  readonly lateral: number;
}

/** 그릴 수 있는 칸 수(셰이더의 반복 횟수). */
export const BOXES_MAX = 11;
/** 혼자 하는 레이스의 칸: 두 줄 엇갈림, 8m마다 열 개, 도로 반폭의 0.42배 자리. */
const SOLO = { count: 10, first: 9, gap: 8, share: 0.42 } as const;
/** 그리지 않는 칸은 트랙 밖에 둔다(m). */
const NOWHERE = -1e6;
/** 대기실에서 젖은 노면의 가로등 빛줄기를 줄이는 배수. 그대로면 차 옆의 빛줄기가 켜진 전조등으로 읽힌다. */
const CALM = 0.2;

export const ROAD_STAGE_UNIFORMS = {
  /** 칸마다 (뒤로 m, 왼쪽으로 m, 왼쪽으로 도로 반폭의 몇 배). */
  uGridBox: { value: Array.from({ length: BOXES_MAX }, () => new Vector3()) },
  uLampStreak: { value: 1 },
};

/** 출발 칸을 이 자리에 그린다. null = 혼자 하는 레이스의 칸. */
export function paintGridBoxes(boxes: readonly GridBox[] | null): void {
  ROAD_STAGE_UNIFORMS.uGridBox.value.forEach((v, k) => {
    const box = boxes?.[k];
    if (box) v.set(box.back, box.lateral, 0);
    else if (!boxes && k < SOLO.count) v.set(SOLO.first + k * SOLO.gap, 0, k % 2 ? -SOLO.share : SOLO.share);
    else v.set(NOWHERE, 0, 0);
  });
}
paintGridBoxes(null);

/** 젖은 노면의 가로등 빛줄기를 줄인다(대기실이 보이는 동안). share = 줄이는 정도(0 = 그대로, 1 = 다). */
export function calmLamps(on: boolean, share = 1): void {
  ROAD_STAGE_UNIFORMS.uLampStreak.value = on ? CALM + (1 - CALM) * (1 - share) : 1;
}
