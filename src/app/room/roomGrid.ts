import { gridSlots } from '../../sim/race/session';

/** 차 한 대가 설 자리(`Vehicle.placeAt`에 그대로 넣는다): 진행거리 s · 도로 가운데에서의 거리(왼쪽 +). */
export type GridSlot = ReturnType<typeof gridSlots>[number];

/** 방의 출발 자리. humans는 방이 준 차례(`RoomView.grid` · `RaceView.runners`), ai는 AI 목록의 차례다. */
export interface RoomGrid {
  humans: GridSlot[];
  ai: GridSlot[];
}

/**
 * 한 줄의 자리(m, 왼쪽 +). 사람 수에 맞춰 가운데로 모으지 않고 오른쪽부터 채운다:
 * - 대기실이 곧 이 자리라, 모으면 친구가 올 때마다 서 있던 차가 모두 옆으로 1.6m씩 밀린다.
 * - 두 트랙 모두 출발 직선의 레이싱 라인이 오른쪽이라(첫 굽이가 왼쪽) 오른쪽일수록 조금 빠르다. 차례가 지난 판의 역순이라 1등이 줄의 먼 끝에 선다.
 */
const LANES = [-4.8, -1.6, 1.6, 4.8];
/** 줄 사이(m). 레이스 그리드의 한 칸과 같다. */
const ROW_GAP = 8;

/**
 * 친구 방의 출발 자리(설계 3-3): 사람은 네 명씩 나란히, AI는 마지막 사람 줄 뒤에 레이스의 엇갈린 줄로.
 * startS · length = 트랙의 출발선 진행거리와 길이.
 */
export function roomGrid(humans: number, ai: number, startS: number, length: number): RoomGrid {
  const rows = Math.ceil(humans / LANES.length);
  return {
    humans: Array.from({ length: humans }, (_, i) => ({
      s: gridSlots(1, startS - Math.floor(i / LANES.length) * ROW_GAP, length)[0]!.s,
      lateral: LANES[i % LANES.length]!,
    })),
    ai: gridSlots(ai, startS - rows * ROW_GAP, length),
  };
}
