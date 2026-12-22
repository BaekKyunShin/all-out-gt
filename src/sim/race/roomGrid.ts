import { gridSlots } from './session';

/** 차 한 대가 설 자리(`Vehicle.placeAt`에 그대로 넣는다): 진행거리 s · 도로 가운데에서의 거리(왼쪽 +). */
export type GridSlot = ReturnType<typeof gridSlots>[number];

/** 방의 출발 자리. humans는 방이 준 차례(`RoomView.grid` · `RaceView.runners`), ai는 AI 목록의 차례다. */
export interface RoomGrid {
  humans: GridSlot[];
  ai: GridSlot[];
}

/**
 * 한 줄의 자리(m, 왼쪽 +)를 채우는 차례. 대기실이 곧 이 자리라 둘이면 도로 가운데에 나란히 보이게 가운데부터 채우고,
 * 사람 수에 맞춰 다시 모으지 않는다 — 뒤에 한 명이 더 와도 서 있던 차가 옆으로 밀리지 않는다.
 */
const LANES = [-1.6, 1.6, -4.8, 4.8];
/** 줄 사이(m). 레이스 그리드의 한 칸과 같다. */
const ROW_GAP = 8;
/**
 * 레이스 그리드(맨 앞이 출발선 6m 뒤)보다 이만큼 더 뒤에 선다(m) — 앞줄이 26m 뒤.
 * 6m면 출발 갠트리가 대기실 화면 위를 가로지르고, 추적 카메라에서는 신호등이 화면 위로 벗어난다.
 */
const SET_BACK = 20;

/**
 * 친구 방의 출발 자리(설계 3-3): 사람은 네 명씩 나란히, AI는 마지막 사람 줄 뒤에 레이스의 엇갈린 줄로.
 * startS · length = 트랙의 출발선 진행거리와 길이. 방의 봇(server/roomBots.ts)도 이 자리를 쓴다.
 */
export function roomGrid(humans: number, ai: number, startS: number, length: number): RoomGrid {
  /** row번째 줄부터 레이스의 엇갈린 줄로 세운 count대의 자리. */
  const from = (row: number, count: number): GridSlot[] => gridSlots(count, startS - SET_BACK - row * ROW_GAP, length);
  return {
    humans: Array.from({ length: humans }, (_, i) => ({
      s: from(Math.floor(i / LANES.length), 1)[0]!.s,
      lateral: LANES[i % LANES.length]!,
    })),
    ai: from(Math.ceil(humans / LANES.length), ai),
  };
}
