import type { ClientMsg, RoomConfig, RoomView, RunnerView, SeatView } from './protocol';
import type { CarPick } from './state';

/**
 * 이 브라우저가 바란 것(차 · 자리 비움 · 보고 있음 · 준비 · 설정)의 마지막 값과 그 가운데 방에 아직 못 알린 것, 달리던 판의 보고.
 * 못 알리는 까닭은 둘이다: 보낼 자리가 아직 없거나(한꺼번에 많이 바꿨다), 끊겼다. 방은 다시 이은 소켓을 처음 값(준비 안 함 · 자리에 있음 · 보고 있음)으로
 * 앉히고 끊긴 동안의 일을 모르므로, 환영을 받으면 방이 보여 준 것과 다른 것만 다시 못 알린 것으로 친다.
 * 언제 보내고 언제 잇는지(소켓 · 타이머)는 client.ts의 일이다.
 */

/** 화면과 주행이 보내는 것. 나가기와 시각 묻기는 클라이언트가 스스로 보낸다. */
export type RoomSay = Exclude<ClientMsg, { t: 'leave' | 'time' }>;
type Say<T extends RoomSay['t']> = Extract<RoomSay, { t: T }>;

/** 방이 마지막 값만 알면 되는 것. 보내는 차례이기도 하다: 방은 설정이나 차가 바뀌거나 차고로 가면 준비를 풀고, 차고에 있으면 준비를 받지 않는다. */
const LATEST = ['config', 'car', 'away', 'visible', 'ready'] as const;
type Latest = (typeof LATEST)[number];
export const isLatest = (msg: RoomSay): msg is Say<Latest> => (LATEST as readonly string[]).includes(msg.t);

export class CarryOver {
  /** 마지막으로 고른 차(첫인사에도 싣는다). */
  car: CarPick;
  private away: Say<'away'> = { t: 'away', what: null };
  private visible = true;
  private ready = false;
  /** 마지막으로 보내려던 설정. 바란 값이 아니라 한 번의 일이라, 못 알렸을 때만 뜻이 있다(방장은 바뀔 수 있다). */
  private config: Say<'config'> | null = null;
  /** 방에 아직 못 알린 것. */
  private owed = new Set<Latest>();
  /** 불러오는 퍼센트만 달라졌다. 초마다 바뀌어 다른 것의 자리를 다 먹으므로 따로 센다. */
  private pctOwed = false;
  /** 이 브라우저가 아는 마지막 판과 그 보고. */
  private run: { goAt: number; lap?: Say<'lap'>; end?: Say<'finish' | 'stop'> } | null = null;

  constructor(car: CarPick) {
    this.car = car;
  }

  /**
   * 보내려는 것을 적는다(지금 보낼 수 있든 없든). room = 지금 보는 방. 맡았으면 true: 언젠가 간다. 준비가 언제 풀리고 막히는지(차 바꾸기 · 차고)는
   * 방 규칙과 같다. 방을 아직 못 봤으면 준비는 맡지 않는다 — 무엇에 준비하는지 모르고 누른 것이다.
   */
  note(msg: RoomSay, room: RoomView | null): boolean {
    switch (msg.t) {
      case 'config':
        this.config = msg;
        break;
      case 'car':
        if (!sameCar(this.car, msg)) this.unready();
        this.car = { carId: msg.carId, paint: msg.paint, carClass: msg.carClass };
        break;
      case 'away': {
        if (msg.what === 'garage') this.unready();
        const still = msg.what === this.away.what;
        this.away = msg;
        if (!still) break;
        this.pctOwed = true;
        return true;
      }
      case 'visible':
        this.visible = msg.on;
        break;
      case 'ready':
        if (msg.on && (room === null || this.away.what === 'garage')) return false;
        this.ready = msg.on;
        break;
      case 'lap':
      case 'finish':
      case 'stop': {
        if (!room?.race) return false;
        const run = this.runAt(room.race.goAt);
        if (msg.t === 'lap') run.lap = msg;
        else run.end ??= msg; // 방도 먼저 온 것만 받는다
        return true;
      }
      default:
        return false;
    }
    this.owed.add(msg.t);
    return true;
  }

  /** 다음에 보낼 것(없으면 undefined). 보냈으면 told를 부른다. */
  next(): Say<Latest> | undefined {
    switch (LATEST.find((t) => this.owed.has(t))) {
      case 'config': return this.config!;
      case 'car': return { t: 'car', ...this.car };
      case 'away': return this.away;
      case 'visible': return { t: 'visible', on: this.visible };
      case 'ready': return { t: 'ready', on: this.ready };
      case undefined: return this.pctOwed ? this.away : undefined;
    }
  }

  /** 다음에 보낼 것이 퍼센트뿐인가: 자리가 넉넉할 때까지 미뤄도 된다. */
  get canWait(): boolean {
    return this.owed.size === 0;
  }

  told(msg: Say<Latest>): void {
    this.owed.delete(msg.t);
    if (msg.t === 'away') this.pctOwed = false;
  }

  /** 준비가 풀렸다. 방도 스스로 풀지만 따로 알린다: 차를 바꿨다 되돌리거나 차고에 다녀온 것이 마지막 값에 묻히면 방은 풀 까닭을 모른다. */
  private unready(): void {
    if (this.ready) this.owed.add('ready');
    this.ready = false;
  }

  /** 출발 소식을 들었다. */
  started(goAt: number): void {
    this.runAt(goAt);
  }

  /** 등급이 달라 준비를 거절당했다. 아직 못 알린 준비는 그 뒤에 누른 것이다. */
  refused(): void {
    if (!this.owed.has('ready')) this.ready = false;
  }

  /**
   * 이어진 채로 방이 바뀌었다. 방이 준비를 풀었으면 따라 푼다. 내 준비가 아직 안 보이는 것만으로는 풀린 것이 아니다
   * — 준비를 보내고 답을 받기 전에 남의 소식이 먼저 올 수 있다. 아직 못 알린 준비는 방이 푼 것보다 나중에 누른 것이라, 설정이나 판이 바뀌었을 때만 푼다.
   */
  follow(before: RoomView, room: RoomView, you: number): void {
    const now = seatOf(room, you)?.ready ?? false;
    const undone = seatOf(before, you)?.ready && !now && !this.owed.has('ready');
    if (!sameSetup(before, room) || undone) this.ready &&= now;
  }

  /**
   * 환영을 받았다: 방이 모르는 것을 못 알린 것으로 치고, 다시 보낼 판 보고와 놓친 출발이 있는지를 준다. before = 끊기기 전에 보던 방(처음 들어왔으면 null).
   * 놓친 출발: 끊긴 사이에 내가 달리는 판이 시작됐다. 모르고 대기실에 있으면 방은 나를 달리는 사람으로 알고 모두가 기다린다.
   */
  welcome(before: RoomView | null, room: RoomView, you: number): { report?: RoomSay; missedGo: boolean } {
    const mine = seatOf(room, you);
    // 준비는 누를 때 보던 설정으로 할 다음 판의 것이다: 그사이 방장이 설정을 바꿨거나 판이 시작됐으면 되살리지 않는다.
    // 얼마나 끊겼는지는 보지 않는다 — 이어진 채 자리를 비운 사람과 같고, 가린 탭은 타이머가 1분에 한 번 돌아 잠깐 끊겨도 길다. 방장에게는 준비가 없다
    this.ready &&= before !== null && sameSetup(before, room) && room.hostId !== you;
    const unknown: Record<Latest, boolean> = {
      config: this.owed.has('config') && room.hostId === you && !same(this.config!.config, room.config), // 그사이 방장이 바뀌었으면 없던 일이다
      car: mine !== undefined && !sameCar(mine, this.car),
      away: mine !== undefined && mine.away !== this.away.what,
      visible: !this.visible,
      ready: this.ready && mine?.ready === false,
    };
    this.owed = new Set(LATEST.filter((t) => unknown[t]));
    this.pctOwed = false; // 다시 이은 자리는 불러오는 중이 아니므로 away로 간다

    const runner = runnerOf(room, you);
    const race = room.race;
    if (!runner || !race) return { missedGo: false };
    const known = this.run?.goAt === race.goAt;
    const run = this.runAt(race.goAt);
    // 달리던 창을 새로 고쳤다: 이어 달릴 수 없으니 멈춘 것으로 알린다. 달린 거리는 모른다(방이 이미 아는 거리보다 줄이지 않는다)
    if (before === null) run.end = { t: 'stop', distance: 0 };
    const report = run.end ?? (run.lap && run.lap.laps > runner.laps ? run.lap : undefined);
    return { report, missedGo: !known && before !== null };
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
/** 누른 준비가 아직 뜻이 있나: 설정이 그대로이고 그사이 판이 시작되지 않았다(방도 이 둘에서만 모두의 준비를 푼다). */
const sameSetup = (a: RoomView, b: RoomView): boolean => a.raceNo === b.raceNo && same(a.config, b.config);
const same = (a: RoomConfig, b: RoomConfig): boolean => (Object.keys(b) as (keyof RoomConfig)[]).every((k) => a[k] === b[k]);
