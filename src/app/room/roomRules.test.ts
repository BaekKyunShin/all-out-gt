import { expect, it } from 'vitest';
import { ROOM_RULES } from '../../online/room/version';
import { roomGrid } from '../../sim/race/roomGrid';

// 자리가 바뀐 게임과 옛 게임이 한 방에서 달리면 출발부터 어긋난다 → 버전이 섞이면 출발을 막는 ROOM_RULES가 같이 올라가야 한다.
// src/sim은 src/online을 가져오지 않아 자리의 시험(src/sim/race/roomGrid.test.ts)과 따로 둔다.
it('출발 자리가 바뀌면 ROOM_RULES를 올리고 이 값을 고친다', () => {
  expect({ rules: ROOM_RULES, grid: roomGrid(5, 3, 100, 1000) }, '출발 자리가 바뀌었다 — src/online/room/version.ts의 ROOM_RULES를 올린다').toEqual({
    rules: 2,
    grid: {
      humans: [{ s: 74, lateral: -1.6 }, { s: 74, lateral: 1.6 }, { s: 74, lateral: -4.8 }, { s: 74, lateral: 4.8 }, { s: 66, lateral: -1.6 }],
      ai: [{ s: 58, lateral: -3 }, { s: 50, lateral: 3 }, { s: 42, lateral: -3 }],
    },
  });
});
