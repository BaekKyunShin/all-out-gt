import { clamp } from '../../core/math';
import { carById, CARS } from '../../data/cars';
import { trackById, TRACKS } from '../../data/tracks';
import type { AccountState } from '../../online/account';
import type { Api } from '../../online/api';
import { RoomClient } from '../../online/room/client';
import type { LinkState, RoomClientDeps, RoomEnd, RoomNews, RoomSay, RoomState } from '../../online/room/client';
import { call, listen, tell } from '../../online/room/listeners';
import type { Away, RoomConfig } from '../../online/room/protocol';
import type { CarPick } from '../../online/room/state';
import { ROOM_BUILD } from '../../online/room/version';
import type { RoomRequest } from '../../online/types';
import type { SaveData, SaveStore } from '../../save/store';

/** 화면이 보는 방 연결. link가 off면 끝난 것이고 why가 까닭이다(문구는 화면이 고른다). 끝날 때 보던 방은 room에 남는다. */
export interface RoomLinkView extends RoomState {
  /** 나가면 모습이 null이 되므로 까닭에 left는 없다. */
  link: Exclude<LinkState, { at: 'off' }> | { at: 'off'; why: Exclude<RoomEnd, 'left'>; retryAfterSec?: number };
  /** 방의 코드. 새 방이면 들어가고 나서 안다(그 전에는 null). */
  code: string | null;
}

/** 브라우저에서 받아 쓰는 것(시험은 가짜로 바꾼다). */
export type RoomIo = Pick<RoomClientDeps, 'open' | 'now' | 'later' | 'random'>;

const BROWSER: RoomIo = {
  open: (url) => new WebSocket(url),
  now: () => performance.now(),
  later(fn, ms) {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
  random: Math.random,
};

/** 새 방의 랩 수. */
const LAPS = 2;

/**
 * 게임이 쥐는 방 연결 하나(App에 산다 — 화면이 바뀌어도 끊기지 않는다). 방에 들어갈 때마다 RoomClient를 새로 만들고, 로그인 · 저장된 차 · 자리 비움을
 * 지금 방에 잇는다. 끊김과 다시 잇기는 RoomClient의 일이다.
 * 앞의 방은 언제나 leave로 버리므로(그 뒤로 아무것도 알리지 않는다) 늦게 온 답이 뒤의 방을 덮지 않는다.
 */
export class RoomLink {
  private readonly api: Pick<Api, 'enterRoom'>;
  private readonly account: Pick<AccountState, 'id' | 'stamp' | 'clearIf' | 'subscribe'>;
  private readonly save: Pick<SaveStore, 'data' | 'subscribe'>;
  private readonly io: RoomIo;
  private current: RoomLinkView | null = null;
  private room: RoomClient | null = null;
  /** 지금 방에 들어간 계정. */
  private id: number | undefined;
  private readonly watchers = new Set<(view: RoomLinkView | null) => void>();
  private readonly hearers = new Set<(news: RoomNews) => void>();

  private garage = false;
  private loading = false;
  private pct: number | undefined;
  private visible = true;
  /** 지금 방에 마지막으로 알린 차와 자리 비움. */
  private car: CarPick | null = null;
  private told: { what: Away; pct?: number | undefined } = { what: null };

  constructor(api: RoomLink['api'], account: RoomLink['account'], save: RoomLink['save'], io: RoomIo = BROWSER) {
    this.api = api;
    this.account = account;
    this.save = save;
    this.io = io;
    account.subscribe((now) => this.accountChanged(now?.id));
    save.subscribe(() => this.tellCar());
  }

  // ── 들어가기 · 나가기 ──

  /** 방을 만들어 들어간다. 만드는 중에 다시 눌러도 방은 하나다. */
  create(): void {
    if (this.current?.code === null) this.retry();
    else this.start({ create: true });
  }

  /** 그 코드의 방에 들어간다(다른 방에 있었으면 나온다). 이미 그 방이면 그대로 있고, 끊겼거나 끝났으면 다시 해 본다. */
  enter(code: string): void {
    if (this.current?.code === code) this.retry();
    else this.start({ code });
  }

  /** 다시 해 본다: 끊겼으면 바로 잇고(다시 연결), 끝났으면 그 방에 새로 들어간다(여기서 계속 · 다시 들어가기). 이어져 있거나 들어가는 중이면 그대로다. */
  retry(): void {
    if (!this.current) return;
    const { link, code } = this.current;
    if (this.room && (link.at === 'again' || (link.at === 'off' && link.why === 'offline'))) {
      this.room.retryNow();
      this.tellCar(); // 그친 뒤에 바꾼 차는 아직 맡기지 못했다
    } else if (link.at === 'off') this.start(code === null ? { create: true } : { code });
  }

  /** 나간다. 끝난 까닭도 비운다. */
  leave(): void {
    this.drop();
    this.show(null);
  }

  private start(want: RoomRequest): void {
    this.drop();
    const { id } = this.account;
    const code = 'code' in want ? want.code : null;
    const view: RoomLinkView = { code, link: { at: 'entering' }, you: null, room: null };
    if (id === undefined) return this.show({ ...view, link: { at: 'off', why: 'login' } });
    const { last } = this.save.data;
    this.id = id;
    this.car = carOf(last);
    this.told = { what: null };
    const room = new RoomClient({ ...this.io, want, build: ROOM_BUILD, car: this.car, config: configOf(last), enter: (to) => this.ticket(to, id) });
    this.room = room;
    room.subscribe((state) => this.show({ ...state, code: state.room?.code ?? code } as RoomLinkView)); // left는 오지 않는다: leave 뒤로는 알리지 않는다
    room.on((news) => tell(this.hearers, news));
    this.tellAway();
    if (!this.visible) room.send({ t: 'visible', on: false });
    this.show(view);
  }

  private async ticket(want: RoomRequest, id: number): ReturnType<Api['enterRoom']> {
    const stamp = this.account.stamp();
    const got = await this.api.enterRoom(want, id);
    if (!got.ok && got.error === 'auth') this.account.clearIf(stamp); // 로그인이 풀렸다: 기억을 지우면 accountChanged가 방을 끝낸다
    return got;
  }

  /** 로그아웃했거나 계정이 바뀌었다(다른 탭 포함). 그쳤어도 끊김이면 옛 계정의 자리로 다시 이을 수 있으므로 끝낸다. */
  private accountChanged(id: number | undefined): void {
    if (!this.current || id === this.id) return;
    const { link } = this.current;
    if (link.at === 'off' && link.why !== 'offline') return;
    this.drop();
    this.show({ ...this.current, link: { at: 'off', why: id === undefined ? 'login' : 'account' } });
  }

  private drop(): void {
    this.room?.leave();
    this.room = null;
  }

  // ── 읽기 ──

  /** 지금 모습. 방에 없으면 null. 바뀌지 않았으면 같은 객체다. */
  view(): RoomLinkView | null {
    return this.current;
  }

  /** 모습이 바뀔 때마다 부른다(지금 모습으로 먼저 부르지는 않는다). 돌려준 함수를 부르면 끊는다. */
  subscribe(fn: (view: RoomLinkView | null) => void): () => void {
    return listen(this.watchers, fn);
  }

  /** 방의 소식(출발 · 채팅 · 들어옴 등). 방이 바뀌어도 걸어 둔 채로 있다. */
  on(fn: (news: RoomNews) => void): () => void {
    return listen(this.hearers, fn);
  }

  /** 지금 방의 연결(주행이 자세와 서버 시각에 쓴다). 방에 들어갈 때마다 새것이다. */
  get client(): RoomClient | null {
    return this.room;
  }

  private show(view: RoomLinkView | null): void {
    if (JSON.stringify(view) === JSON.stringify(this.current)) return;
    this.current = view;
    for (const fn of this.watchers) {
      if (this.current !== view) return; // 듣는 쪽이 또 바꿨다: 모두가 이미 새 모습을 들었다
      call(fn, view);
    }
  }

  // ── 방에 알리기 ──

  /** 지금 방으로 보낸다. false면 아무 데도 가지 않은 것이다(RoomClient.send). */
  send(msg: RoomSay): boolean {
    return this.room?.send(msg) ?? false;
  }

  /** 차고에 들어가고 나온다. 차고에서 넘겨 보는 차는 알리지 않고 나올 때 고른 차만 알린다: 지나친 차까지 친구들 PC가 받지 않게. */
  setGarage(on: boolean): void {
    this.garage = on;
    this.tellCar();
    this.tellAway();
  }

  /** 트랙이나 차를 받는 중인가. 퍼센트(모르면 비운다)는 매 프레임 불러도 된다: 정수가 바뀔 때만 맡기고, 보내는 속도는 RoomClient가 맞춘다. */
  setLoading(on: boolean, pct?: number): void {
    this.loading = on;
    // 방은 0~100의 정수가 아니면 메시지를 통째로 버린다. 다 받기 전에는 100%가 아니다
    this.pct = pct === undefined || !Number.isFinite(pct) ? undefined : clamp(Math.floor(pct), 0, 99);
    this.tellAway();
  }

  /** 이 창이 보이는가(방장 자리를 넘길 때 본다). */
  setVisible(on: boolean): void {
    if (on === this.visible) return;
    this.visible = on;
    this.send({ t: 'visible', on });
  }

  private tellCar(): void {
    if (!this.room || this.garage) return;
    const car = carOf(this.save.data.last);
    if (JSON.stringify(car) !== JSON.stringify(this.car) && this.room.send({ t: 'car', ...car })) this.car = car;
  }

  private tellAway(): void {
    if (!this.room) return;
    const { told } = this;
    const what = this.garage ? 'garage' : this.loading ? 'loading' : null;
    const pct = what === 'loading' ? this.pct : undefined;
    if (what === told.what && pct === told.pct) return;
    this.told = { what, pct };
    this.room.send({ t: 'away', what, pct });
  }
}

/** 저장된 차. 이제 없는 차면 메뉴처럼 목록의 첫째다. */
function carOf({ carId, paint }: SaveData['last']): CarPick {
  const car = carById(carId) ?? CARS[0]!;
  return { carId: car.id, paint: paint ?? null, carClass: car.carClass };
}

/** 새 방의 설정: 메뉴 배경에 보이던 트랙과 조건 그대로. */
const configOf = ({ trackId, timeOfDay, weather }: SaveData['last']): RoomConfig =>
  ({ trackId: (trackById(trackId) ?? TRACKS[0]!).id, laps: LAPS, timeOfDay, weather, carClass: null });
