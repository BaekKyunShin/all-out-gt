import { TIMES_OF_DAY, WEATHERS, type TimeOfDay, type Weather } from '../../data/conditions';
import { trackOrFirst } from '../../data/tracks';
import { listen, tell } from '../../online/room/listeners';
import { sameConfig } from '../../online/room/protocol';
import type { RoomConfig } from '../../online/room/protocol';
import type { MenuRoom, RoomLinkView } from './menuRoom';

/** 고른 설정을 방에 보내기까지 기다리는 시간: 잇달아 고르는 동안 지나가는 값(「제한 없음 → B만」의 「A 이하」)이 모두의 준비를 거듭 풀지 않게. */
const SEND_AFTER_MS = 600;

/** 지금 방의 설정을 고를 수 있나: 방장이 대기실에서만(방의 규칙 그대로). 잠깐 끊긴 동안은 그대로 고르게 둔다 — 이어지면 마지막 것이 간다. */
export function canSetUp(view: RoomLinkView | null): boolean {
  return view !== null && view.link.at !== 'off' && view.room !== null && view.room.hostId === view.you && view.room.phase === 'lobby';
}

/**
 * 방의 설정: 보일 것과 방에 보낼 것. 방장이 고르면 이 화면은 바로 바뀌고 방에는 멈춘 뒤나 대기실로 나갈 때 한 번만 간다.
 * 화면보다 오래 산다: 대기실로 나온 뒤에도 방이 답할 때까지는 고른 것이 보여야 배경이 옛 설정으로 돌아갔다 오지 않는다.
 * 방장이 아니면 언제나 방의 것이다.
 */
export class SetupDesk {
  private readonly link: MenuRoom;
  /** 고른 것. 방이 이것이라고 답하면 비운다. */
  private mine: RoomConfig | null = null;
  /** 이 연결에서 마지막으로 맡긴 것. 끊기면 닿았는지 모르므로 비운다. */
  private told: RoomConfig | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly watchers = new Set<(v: void) => void>();

  constructor(link: MenuRoom) {
    this.link = link;
    link.subscribe(() => this.roomChanged());
  }

  /** 보일 설정. 방에 서기 전이면 null. */
  get config(): RoomConfig | null {
    return this.mine ?? this.link.view()?.room?.config ?? null;
  }

  /** 방장이 고른다. */
  pick(change: Partial<RoomConfig>): void {
    if (!this.config || !canSetUp(this.link.view())) return;
    this.mine = { ...this.config, ...change };
    this.sendLater();
    tell(this.watchers, undefined);
  }

  /** 기다리던 것이 있으면 지금 보낸다(대기실로 나간다). */
  flush(): void {
    if (this.timer) this.send();
  }

  /** 고를 때와 방이 바뀔 때마다 부른다. 돌려준 함수를 부르면 끊는다. */
  watch(fn: () => void): () => void {
    return listen(this.watchers, fn);
  }

  private sendLater(): void {
    this.stopWaiting();
    this.timer = setTimeout(() => this.send(), SEND_AFTER_MS);
  }

  private stopWaiting(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private send(): void {
    this.stopWaiting();
    const mine = this.mine!;
    if (sameConfig(this.told ?? this.link.view()!.room!.config, mine)) this.settle();
    else if (this.link.send({ t: 'config', config: mine })) this.told = mine;
  }

  private roomChanged(): void {
    const view = this.link.view();
    if (this.mine && !canSetUp(view)) {
      this.stopWaiting();
      this.mine = this.told = null;
    }
    if (view?.link.at !== 'on') this.told = null;
    else if (this.mine && !this.timer) {
      this.settle();
      if (this.mine && !this.told) this.sendLater(); // 다시 이어졌는데 방은 모른다
    }
    tell(this.watchers, undefined);
  }

  /** 방이 고른 것과 같아졌으면 이제부터는 방의 것이다. */
  private settle(): void {
    if (this.mine && sameConfig(this.link.view()!.room!.config, this.mine)) this.mine = this.told = null;
  }
}

const desks = new WeakMap<MenuRoom, SetupDesk>();

/** 그 방 연결의 설정(처음 부를 때 만들고, 방 연결과 함께 산다). */
export function setupDeskOf(link: MenuRoom): SetupDesk {
  let desk = desks.get(link);
  if (!desk) desks.set(link, (desk = new SetupDesk(link)));
  return desk;
}

/** 장면의 트랙과 조건. */
export interface Scene {
  trackId: string;
  timeOfDay: TimeOfDay;
  weather: Weather;
}

/**
 * 설정이 말하는 트랙과 조건(대기실의 배경과 레이스가 같이 쓴다). 방은 뜻을 모르고 나르기만 하므로 처음 보는 값은
 * 모두의 화면에서 같은 것(첫 트랙 · 낮 · 맑음)으로 바꾼다 — 저마다 다른 길을 달리지 않게.
 */
export const sceneOf = ({ trackId, timeOfDay, weather }: RoomConfig): Scene => ({
  trackId: trackOrFirst(trackId).id,
  timeOfDay: TIMES_OF_DAY.find((t) => t === timeOfDay) ?? 'day',
  weather: WEATHERS.find((w) => w === weather) ?? 'clear',
});
