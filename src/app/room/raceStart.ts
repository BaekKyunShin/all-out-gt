import type { RoomSay } from '../../online/room/client';
import type { RaceView } from '../../online/room/protocol';
import type { RoomLinkView } from '../../ui/online/menuRoom';
import { LATE_MS } from './roomClock';

/**
 * 지금 달리러 나가야 할 판을 고른다(한 판에 한 번 — 포기하고 대기실로 돌아온 판에 다시 끌려가지 않게).
 * 출발 소식(go)이 아니라 방의 모습으로 가린다: 늦게 들은 사람과 끊겼다 이은 사람도 같은 길로 들어온다.
 * 새로 고친 창은 다르다. 이 연결로 처음 본 방에서 이미 돌던 판은 이어 달릴 수 없어 연결이 「멈춤」을 알리는데(CarryOver.welcome),
 * 방이 그것을 듣기 전의 모습에는 내가 아직 달린다.
 */
export class RaceDoor {
  private client: object | null = null;
  /** 마지막으로 나갔거나 나가지 않기로 한 판(goAt). */
  private done: number | undefined;

  next(view: RoomLinkView | null, client: { readonly time: { now(): number }; send(msg: RoomSay): boolean } | null): RaceView | null {
    const room = view?.room;
    if (!room || !client) return null;
    const race = room.phase === 'race' ? room.race : null, first = client !== this.client;
    this.client = client;
    if (!race || race.goAt === this.done) return null;
    const mine = race.runners.find((r) => r.id === view.you);
    if (!first && (!mine || mine.out || mine.ms !== null)) return null;
    this.done = race.goAt;
    if (first) return null;
    if (client.time.now() - race.goAt <= LATE_MS) return race;
    client.send({ t: 'stop', distance: 0 }); // 알리지 않으면 방은 내가 달리는 줄 알고 모두가 판의 상한까지 기다린다
    return null;
  }
}

/** 출발 신호까지 이만큼(ms)은 남아야 카메라가 돈다: 다 돌고도 신호등을 볼 시간. */
export const TURN_LEAD_MS = 5000;

/** 출발 소식을 들은 순간의 대기실. */
export interface Lobby {
  /** 출발 자리에 선 모두가 보인다. */
  shown: boolean;
  /** 어두워지거나 배경을 바꾸는 중이 아니고, 떠나며 처음 그릴 것도 다 그려 뒀다(roomDepart.ts Rehearsal). */
  settled: boolean;
  /** 모두 이번 판의 출발 자리에 서 있다. */
  seated: boolean;
  /** 운전석 시점을 쓴다. */
  hood: boolean;
  /** 움직임 줄이기. */
  still: boolean;
  /** 출발 신호까지(ms). */
  leadMs: number;
}

/** 카메라가 내 차 뒤로 돌아 들어가며 출발하나. 아니면 짧게 어두워진 사이에 바꾼다. */
export function turnsIn({ shown, settled, seated, hood, still, leadMs }: Lobby): boolean {
  return shown && settled && seated && !hood && !still && leadMs >= TURN_LEAD_MS && leadMs < Infinity;
}
