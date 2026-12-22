import type { ClientMsg, RoomView, RunnerView, SeatView } from './protocol';
import { LOST_MS } from './state';
import type { CarPick } from './state';

/**
 * 끊긴 사이를 넘어 지니고 가는 것: 이 브라우저가 바란 것(차 · 자리 비움 · 보고 있음 · 준비)과 달리던 판의 보고.
 * 방은 다시 이은 소켓을 처음 값(준비 안 함 · 자리에 있음 · 보고 있음)으로 앉히고 끊긴 동안의 일을 모르므로, 환영을 받으면 다른 것만 다시 알린다.
 * 언제 잇는지(소켓 · 타이머)는 client.ts의 일이다.
 */

/** 화면과 주행이 보내는 것. 나가기와 시각 묻기는 클라이언트가 스스로 보낸다. */
export type RoomSay = Exclude<ClientMsg, { t: 'leave' | 'time' }>;
type Say<T extends RoomSay['t']> = Extract<RoomSay, { t: T }>;

export class CarryOver {
  /** 마지막으로 고른 차(첫인사에도 싣는다). */
  car: CarPick;
  private away: Say<'away'> = { t: 'away', what: null };
  private visible = true;
  private ready = false;
  /** 이 브라우저가 아는 마지막 판과 그 보고. */
  private run: { goAt: number; lap?: Say<'lap'>; end?: Say<'finish' | 'stop'> } | null = null;

  constructor(car: CarPick) {
    this.car = car;
  }

  /** 보내려는 것을 적는다(보냈든 끊겨서 못 보냈든). room = 지금 보는 방. 준비가 언제 풀리고 막히는지(차 바꾸기 · 차고)는 방 규칙과 같다. */
  note(msg: RoomSay, room: RoomView | null): void {
    switch (msg.t) {
      case 'car':
        if (!sameCar(this.car, msg)) this.ready = false;
        this.car = { carId: msg.carId, paint: msg.paint, carClass: msg.carClass };
        return;
      case 'away':
        if (msg.what === 'garage') this.ready = false;
        this.away = msg;
        return;
      case 'visible':
        this.visible = msg.on;
        return;
      case 'ready':
        this.ready = msg.on && this.away.what !== 'garage';
        return;
      case 'lap':
      case 'finish':
      case 'stop': {
        if (!room?.race) return;
        const run = this.runAt(room.race.goAt);
        if (msg.t === 'lap') run.lap = msg;
        else run.end ??= msg; // 방도 먼저 온 것만 받는다
      }
    }
  }

  /** 출발 소식을 들었다. */
  started(goAt: number): void {
    this.runAt(goAt);
  }

  /** 등급이 달라 준비를 거절당했다. */
  refused(): void {
    this.ready = false;
  }

  /**
   * 이어진 채로 방이 바뀌었다. 방이 준비를 풀었으면 따라 푼다. 내 준비가 아직 안 보이는 것만으로는 풀린 것이 아니다
   * — 준비를 보내고 답을 받기 전에 남의 소식이 먼저 올 수 있다.
   */
  follow(before: RoomView, room: RoomView, you: number): void {
    const now = seatOf(room, you)?.ready ?? false;
    if (!sameSetup(before, room) || (seatOf(before, you)?.ready && !now)) this.ready &&= now;
  }

  /**
   * 환영을 받았다: 다시 알릴 것과, 놓친 출발이 있는지. before = 끊기기 전에 보던 방(처음 들어왔으면 null), silentMs = 방에서 소식이 끊겼던 시간.
   * 놓친 출발: 끊긴 사이에 내가 달리는 판이 시작됐다. 모르고 대기실에 있으면 방은 나를 달리는 사람으로 알고 모두가 기다린다.
   */
  welcome(before: RoomView | null, room: RoomView, you: number, silentMs: number): { say: RoomSay[]; missedGo: boolean } {
    const say: RoomSay[] = [];
    const mine = seatOf(room, you);
    if (mine && !sameCar(mine, this.car)) say.push({ t: 'car', ...this.car });
    if (mine && mine.away !== this.away.what) say.push(this.away);
    if (!this.visible) say.push({ t: 'visible', on: false });
    // 누를 때 보던 것과 달라졌으면 되살리지 않는다(방장이 트랙을 바꿨거나 다음 판이 시작됐다). 대기실에서 대기실로 돌아오면 그사이 한 판이
    // 지나갔는지 보이지 않으므로, 방이 자리를 치울 만큼 오래 끊겼어도 그만둔다. 방장에게는 준비가 없다
    this.ready &&= silentMs < LOST_MS && before !== null && sameSetup(before, room) && room.hostId !== you;
    if (this.ready && mine?.ready === false) say.push({ t: 'ready', on: true });

    const runner = runnerOf(room, you);
    const race = room.race;
    if (!runner || !race) return { say, missedGo: false };
    const known = this.run?.goAt === race.goAt;
    const run = this.runAt(race.goAt);
    // 달리던 창을 새로 고쳤다: 이어 달릴 수 없으니 멈춘 것으로 알린다. 달린 거리는 모른다(방이 이미 아는 거리보다 줄이지 않는다)
    if (before === null) run.end = { t: 'stop', distance: 0 };
    if (run.end) say.push(run.end);
    else if (run.lap && run.lap.laps > runner.laps) say.push(run.lap);
    return { say, missedGo: !known && before !== null };
  }

  /** 그 판의 보고 칸. 다른 판의 것은 버린다. */
  private runAt(goAt: number): NonNullable<CarryOver['run']> {
    if (this.run?.goAt !== goAt) this.run = { goAt };
    return this.run!;
  }
}

const seatOf = (room: RoomView, id: number): SeatView | undefined => room.seats.find((s) => s.id === id);
/** 아직 달리는 나(결승도 멈춤도 하지 않은). */
const runnerOf = (room: RoomView, id: number): RunnerView | undefined =>
  (room.phase === 'race' ? room.race?.runners.find((r) => r.id === id && r.ms === null && !r.out) : undefined);
const sameCar = (a: CarPick, b: CarPick): boolean => a.carId === b.carId && a.paint === b.paint && a.carClass === b.carClass;
/** 설정 · 단계 · 달리는 판이 그대로인가. */
const sameSetup = (a: RoomView, b: RoomView): boolean =>
  a.phase === b.phase && a.race?.goAt === b.race?.goAt && JSON.stringify(a.config) === JSON.stringify(b.config);
