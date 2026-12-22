import { ClassSlot } from './dom';
import type { NameTags } from './NameTags';
import type { OvertakePop } from './OvertakePop';
import type { Standings } from './Standings';
import type { RoomHudState, RoomRacer } from './types';

/** 시간 차를 고쳐 쓰는 간격(초). 매 프레임 바꾸면 끝자리가 흔들려 읽히지 않는다. */
const REFRESH = 0.25;

const gone = ({ state }: Pick<RoomRacer, 'state'>): boolean => state === 'left' || state === 'lost';

/**
 * 순위 차례가 바뀐 까닭. by = 나를 앞지른 사람(여럿이면 바로 앞에 선 사람, 없으면 -1).
 * quiet = 순위가 올랐지만 내가 해낸 것이 아니다: 지나간 사람이 모두 나갔거나 끊겨 있다.
 */
export function rankChange(before: readonly number[], after: readonly number[], me: number, racers: readonly Pick<RoomRacer, 'state'>[]): { by: number; quiet: boolean } {
  const was = before.indexOf(me), is = after.indexOf(me);
  const by = after.slice(0, is).findLast((i) => before.indexOf(i) > was) ?? -1;
  const passed = before.slice(0, was).filter((i) => after.indexOf(i) > is);
  return { by, quiet: by < 0 && passed.length > 0 && passed.every((i) => gone(racers[i]!)) };
}

/** 친구 방 레이스에서만 그리는 것: 사람만의 순위표 · 이름표 · 추월당한 순간. */
export class RoomLayer {
  private readonly parts: { tags: NameTags; standings: Standings; pop: OvertakePop };
  private readonly on: ClassSlot;
  private readonly offline: ClassSlot;
  /** 그리고 있는 판의 사람들. */
  private racers: readonly RoomRacer[] | undefined;
  /** 앞 프레임의 순위 차례. */
  private order: readonly number[] = [];
  private wait = 0;

  constructor(root: HTMLElement, parts: { tags: NameTags; standings: Standings; pop: OvertakePop }) {
    this.parts = parts;
    this.on = new ClassSlot(root, 'is-room');
    this.offline = new ClassSlot(root, 'is-offline');
  }

  get active(): boolean {
    return this.racers !== undefined;
  }

  /** 매 프레임(방이 아니면 undefined — 모두 걷는다). 이번에 바뀐 내 순위를 번쩍이지 않고 넘길지 답한다. */
  update(room: RoomHudState | undefined, dt: number): boolean {
    const { tags, standings, pop } = this.parts;
    this.on.set(!!room);
    this.offline.set(!!room?.offline);
    if (!room) {
      if (this.active) tags.clear();
      this.racers = undefined;
      return false;
    }
    const { order, me, racers } = room;
    const fresh = racers !== this.racers;
    // 새 판이면 견줄 것이 없다
    let by = -1, quiet = fresh;
    if (fresh || order.some((i, k) => i !== this.order[k])) {
      if (!fresh) ({ by, quiet } = rankChange(this.order, order, me, racers));
      this.racers = racers;
      this.order = [...order];
      this.wait = 0;
    }
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = REFRESH;
      standings.updateRoom(room, quiet);
      tags.write(room);
    }
    if (by >= 0) {
      pop.cut();
      tags.passedBy(by);
    }
    tags.move(room, dt);
    return quiet;
  }

  dispose(): void {
    this.parts.tags.dispose();
  }
}
