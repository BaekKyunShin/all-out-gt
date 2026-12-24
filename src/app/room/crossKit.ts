import type { RoomWorld } from '../../sim/room/roomWorld';
import type { RoomSession } from './roomSession';

/** 내 차가 지금 결승선을 지난다(끝까지 달리지 않고). 되감아도 지난 것이게 스냅숏까지 고친다. 시험 파일만 가져다 쓴다. */
export function cross(room: RoomSession): void {
  const inside = room as unknown as { lapTick: number; rewind: { world: RoomWorld; saves: RoomWorld[] } }, { world, saves } = inside.rewind;
  const { me, nowMs, finishM } = room;
  inside.lapTick = world.tick;
  for (const w of new Set([world, ...saves])) {
    w.ms[me] = nowMs;
    Object.assign(w.progress[me]!, { lapsDone: w.rules.laps, lastLapMs: nowMs, bestLapMs: nowMs, distance: finishM });
  }
}
