import { clamp } from '../../core/math';
import { carOrFirst } from '../../data/cars';
import { trackOrFirst } from '../../data/tracks';
import type { AccountState } from '../../online/account';
import type { Api } from '../../online/api';
import { RoomClient } from '../../online/room/client';
import type { RoomClientDeps, RoomNews, RoomSay } from '../../online/room/client';
import { call, listen, tell } from '../../online/room/listeners';
import type { Away, RoomConfig } from '../../online/room/protocol';
import type { CarPick } from '../../online/room/state';
import { ROOM_BUILD } from '../../online/room/version';
import type { RoomRequest } from '../../online/types';
import { paintFor, type SaveData, type SaveStore } from '../../save/store';
import type { MenuRoom, RoomLinkView } from '../../ui/online/menuRoom';
import { hearChat, type ChatLine } from '../../ui/online/roomChat';

export type { RoomLinkView } from '../../ui/online/menuRoom';

/** 브라우저에서 받아 쓰는 것(시험은 가짜로 바꾼다). */
export type RoomIo = Pick<RoomClientDeps, 'open' | 'now' | 'wall' | 'later' | 'random'>;

const BROWSER: RoomIo = {
  open: (url) => new WebSocket(url),
  now: () => performance.now(),
  wall: () => Date.now(),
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
 * 화면이 쓰는 것의 설명은 MenuRoom에 있다. 앞의 방은 언제나 leave로 버리므로(그 뒤로 아무것도 알리지 않는다) 늦게 온 답이 뒤의 방을 덮지 않는다.
 */
export class RoomLink implements MenuRoom {
  private readonly api: Pick<Api, 'enterRoom' | 'room'>;
  private readonly account: Pick<AccountState, 'id' | 'stamp' | 'clearIf' | 'subscribe'>;
  private readonly save: Pick<SaveStore, 'data' | 'subscribe'>;
  private readonly io: RoomIo;
  private current: RoomLinkView | null = null;
  private room: RoomClient | null = null;
  /** 지금 방에 들어간 계정. */
  private id: number | undefined;
  private lines: readonly ChatLine[] = [];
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

  create(): void {
    if (this.current?.code === null) this.retry();
    else this.start({ create: true });
  }

  enter(code: string): void {
    if (this.current?.code === code) this.retry();
    else this.start({ code });
  }

  retry(): void {
    if (!this.current || this.netBack()) return;
    const { link, code } = this.current;
    if (link.at === 'off') this.start(code === null ? { create: true } : { code });
  }

  /** 인터넷이 돌아왔다: 끊겨 있으면 바로 잇고 true. 다른 까닭으로 끝난 방에는 사람이 눌러야 들어간다(retry). */
  netBack(): boolean {
    const link = this.current?.link;
    if (!this.room || !link || !(link.at === 'again' || (link.at === 'off' && link.why === 'offline'))) return false;
    this.room.retryNow();
    this.tellCar(); // 그친 뒤에 바꾼 차는 아직 맡기지 못했다
    return true;
  }

  leave(): void {
    this.drop();
    this.lines = [];
    this.show(null);
  }

  private start(want: RoomRequest): void {
    this.drop();
    const { id } = this.account;
    const code = 'code' in want ? want.code : null;
    if (code !== this.current?.code || id !== this.id) this.lines = [];
    const view: RoomLinkView = { code, link: { at: 'entering' }, you: null, room: null };
    this.id = id;
    if (id === undefined) return void this.look(view);
    const { data } = this.save;
    this.car = carOf(data);
    this.told = { what: null };
    const room = new RoomClient({ ...this.io, want, build: ROOM_BUILD, car: this.car, config: configOf(data.last), enter: (to) => this.ticket(to, id) });
    this.room = room;
    room.subscribe((state) => this.show({ ...state, code: state.room?.code ?? code } as RoomLinkView)); // left는 오지 않는다: leave 뒤로는 알리지 않는다
    room.on((news) => {
      const now = this.current;
      if (now?.room && now.you !== null) this.lines = hearChat(this.lines, news, now.room, now.you);
      tell(this.hearers, news);
    });
    this.tellAway();
    if (!this.visible) room.send({ t: 'visible', on: false });
    this.show(view);
  }

  /** 로그인 전: 그 방이 있는지만 먼저 확인한다 — 계정을 다 만든 뒤에야 닫힌 방인 줄 알게 되지 않게. 물어보지 못했으면 있는 것으로 치고 로그인부터 한다. */
  private async look(view: RoomLinkView): Promise<void> {
    const wait: RoomLinkView = { ...view, link: { at: 'off', why: 'login' } };
    if (view.code === null) return this.show(wait);
    this.show(view);
    const got = await this.api.room(view.code);
    if (this.current !== view) return; // 그사이 나갔거나, 로그인했거나, 다른 방을 물었다
    if (!got.ok) this.show(wait);
    else if (got.value.room) this.show({ ...wait, host: got.value.room.host });
    else this.show({ ...view, link: { at: 'off', why: 'missing' } });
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
    // 로그인 전에 방을 확인하던 중이면 계정이 바뀐 것이 아니라 기다리던 로그인이다
    this.show({ ...this.current, link: { at: 'off', why: id === undefined || this.id === undefined ? 'login' : 'account' } });
  }

  private drop(): void {
    this.room?.leave();
    this.room = null;
  }

  // ── 읽기 ──

  view(): RoomLinkView | null {
    return this.current;
  }

  subscribe(fn: (view: RoomLinkView | null) => void): () => void {
    return listen(this.watchers, fn);
  }

  on(fn: (news: RoomNews) => void): () => void {
    return listen(this.hearers, fn);
  }

  chat(): readonly ChatLine[] {
    return this.lines;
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

  send(msg: RoomSay): boolean {
    return this.room?.send(msg) ?? false;
  }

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
    const car = carOf(this.save.data);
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

/** 저장된 차와 그 차의 색. 이제 없는 차면 메뉴처럼 목록의 첫째다. */
function carOf(data: SaveData): CarPick {
  const car = carOrFirst(data.last.carId);
  return { carId: car.id, paint: paintFor(data, car.id) ?? null, carClass: car.carClass };
}

/** 새 방의 설정: 메뉴 배경에 보이던 트랙과 조건 그대로. */
const configOf = ({ trackId, timeOfDay, weather }: SaveData['last']): RoomConfig =>
  ({ trackId: trackOrFirst(trackId).id, laps: LAPS, timeOfDay, weather, classes: null, bump: true });
