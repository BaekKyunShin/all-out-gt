import { clamp, smoothstep } from '../../core/math';
import { createRng } from '../../core/rng';
import { carOrFirst } from '../../data/cars';
import type { RoomClient, RoomSay } from '../../online/room/client';
import type { RaceView, RoomView, RunnerView } from '../../online/room/protocol';
import { LATE, LINE } from '../../online/room/sheet';
import { raceCapMs } from '../../online/room/state';
import type { AiCar } from '../../sim/ai/stepAi';
import { createContact, type Contact } from '../../sim/collision/collision';
import { DriftScore, driftNitro, type DriftEvent } from '../../sim/race/drift';
import type { RaceProgress } from '../../sim/race/progress';
import { roomGrid, type GridSlot } from '../../sim/race/roomGrid';
import { RaceSession } from '../../sim/race/session';
import { keysOf } from '../../sim/room/keys';
import { RoomWorld, type Turn, type WorldEvents } from '../../sim/room/roomWorld';
import { SIM_HZ, SIM_STEP, TICK_MS } from '../../sim/step';
import type { Track } from '../../sim/track/track';
import type { AssistLevel } from '../../sim/vehicle/assistLevels';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput, FULL_ASSISTS, type DriverInput } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import type { RivalEntry } from '../lineup';
import { poseBetween, type RivalLook } from './carMix';
import { DistanceBook } from './distanceBook';
import { friendPaint } from './friendPaint';
import { KeySender } from './keySender';
import { roomAi } from './roomAi';
import { RoomBodies, type Prev } from './roomBodies';
import { clockStep } from './roomClock';
import { RoomNear } from './roomNear';
import { RoomOrder, type OrderRunner } from './roomOrder';
import { RoomRewind } from './roomRewind';

/** 신호등 다섯 개가 켜지는 시간(초). 레이스와 같다. */
const LIGHTS_S = 4;
/** 다 켜진 뒤 꺼지기까지(초). 레이스처럼 판마다 다르되, 방의 시드로 뽑아 모두에게 같다. */
const HOLD_S = [0.3, 1] as const;

/** 아무도 들어오지 못한 판은 방이 닫는 때(raceCapMs)보다 이만큼(ms) 먼저 멈춘다: 달린 거리가 방에 닿아야 순위가 맞다(방은 마지막 랩 뒤를 모른다). */
const CAP_LEAD_MS = 1000;

/** 친구의 소식이 이만큼(틱) 없으면 끊긴 것으로 본다. */
const QUIET = 2 * SIM_HZ;
/** 다시 이어진 뒤 모두의 소식을 기다리는 가장 긴 시간(틱). */
const REJOIN = SIM_HZ;
/** 서버가 이만큼(틱) 답이 없으면 끊겼다고 보인다. 그 전에는 답이 오가는 동안 화면이 깜빡인다. */
const ANSWER = SIM_HZ;

/** 멈춘 것은 확정되지 않아도 이만큼(틱, 0.5초)만 기다렸다 알린다: 남은 친구가 모두 조용하면 끝내 확정되지 않는다. 그래도 방이 닫기 전이다(CAP_LEAD_MS). */
const LAST_WORD = 0.5 * SIM_HZ;
/** 결승도 이만큼(틱, 2.5초)까지만 확정을 기다린다: 되감기를 따라잡지 못하는 느린 PC라도, 방이 마감 뒤 판을 닫기 전에(REPORT_MS) 닿아야 한다. */
const LAST_LINE = 2.5 * SIM_HZ;

/** 끊긴 사이에 판이 닫혔으면 다시 이은 방이 주는 장부를 이만큼(틱, 1초)까지 기다린다: 받기 전에 닫으면 AI의 기록이 남들과 갈린다. */
const LAST_BOOK = SIM_HZ;

/** 소식이 묵는 시간을 어림하는 값(틱): 흔들림의 몫과 윗값. */
const SHAKE = 4, DOWN_MAX = 0.5 * SIM_HZ;
/** 한 프레임에 되감아 다시 도는 데 쓰는 시간(ms). 남은 것은 다음 프레임에 잇는다. */
const REDO_MS = 2;
/** 이만큼(틱, 0.1초) 넘게 따라잡지 못했으면 몫을 늘린다: 느린 PC는 다시 도는 사이에 온 소식이 자꾸 앞으로 끌어내려, 몇 초씩 고쳐지지 않은 판을 달린다. */
const BEHIND = 0.1 * SIM_HZ, HURRY_MS = 8;
/** 내가 30초 넘게 자리를 비웠을 때 따라잡는 빠르기(한 프레임에 도는 틱). */
const CATCH_UP = 2 * SIM_HZ;
/** 남이 이 안(m)에 있으면 내 조작을 자주 보낸다. */
const CLOSE_M = 25;
/** 되감아 새로 생긴 부딪힘은 이 안(틱, 0.3초)의 것만, 같은 차와 이만큼(틱, 0.5초) 안에 소리가 없었을 때만 낸다. */
const FRESH = 0.3 * SIM_HZ, REST = 0.5 * SIM_HZ;
/** 소식이 이만큼(틱, 0.7~1초) 끊긴 친구는 옅어져 사라진다. */
const FADE = { from: 0.7 * SIM_HZ, to: SIM_HZ } as const;
/** 판이 닫힌 뒤 이때(틱, 10분)까지 못 들어온 AI는 완주하지 못한 것이다. */
const NEVER = 600 * SIM_HZ;

/** 이 PC의 AI 차들(Rivals). vehicle · prev는 화면에 그리는 몸으로 바뀐다. */
export interface RoomAiCars {
  readonly list: readonly (Omit<AiCar, 'vehicle'> & { id: string; vehicle: Vehicle; prev: Prev })[];
  spawn(entries: readonly RivalEntry[], slots: readonly GridSlot[], seed: number, gripScale: number, devModel?: boolean): void;
}

export interface RoomSessionDeps {
  /** 이 방의 연결(RoomLink.client). */
  client: Pick<RoomClient, 'time' | 'state' | 'send' | 'sendKeys' | 'sendBook' | 'onSheets' | 'heardAt' | 'ping'>;
  track: Track;
  startS: number;
  gripScale: number;
  assists: AssistLevel;
  /** 화면의 내 차. 판의 차를 따라 움직이기만 한다. */
  car: Vehicle;
  ai: RoomAiCars;
  devModel?: boolean;
  /** 자동 주행(시험 · 데모): 틱마다 키보드 조작을 만든다. me는 판의 차라 되감으면 다른 물체로 바뀐다. */
  drive?: (me: Vehicle, tick: number, input: DriverInput) => void;
}

/** 틱마다 일어난 일(흔들림 · 소리 · 불꽃 · 알림). 크게 따라잡는 프레임에는 부르지 않는다. */
export interface RoomEvents {
  /** 틱 하나가 끝났다. wall = 벽 충격량(0 = 없음), me = 판의 내 차(화면의 몸은 프레임 끝에 한 번 맞춘다). */
  tick(wall: number, contact: Contact, me: Vehicle): void;
  /** 내가 섹터나 랩을 마쳤다(p의 sectorDone · lapDone). 되감아 때가 달라져도 한 번씩만 온다. */
  gate(p: RaceProgress): void;
  /** 내 차가 AI나 친구와 부딪혔다. me = 부딪힌 틱의 내 차(되감아 알게 된 충돌이면 지금보다 뒤에 있다). */
  pair(impulse: number, contact: Contact, me: Vehicle): void;
  drift(event: DriftEvent): void;
}

/** 한 프레임의 결과. 같은 객체를 고쳐 쓴다. */
export interface RoomFrame {
  steps: number;
  /** 앞 틱과 지금 틱 사이에서 그릴 자리(0~1). */
  alpha: number;
  /** 크게 따라잡았다(창을 떠나 있었다). */
  idle: boolean;
  /** 30초 넘게 밀려 방금 그만두었다. */
  lost: boolean;
  /** 내 차가 이어지지 않고 옮겨졌다(트랙 복귀 · 크게 고쳐짐). idle과 함께, 카메라를 새 자리에 바로 붙일 때다. */
  recovered: boolean;
  /** 확정된 드리프트 점수(부스트는 이미 채웠다). */
  banked: number;
}

/** 이 판의 사람 하나(출발 자리 차례). */
export interface RoomRunner extends OrderRunner, Pick<RunnerView, 'id' | 'nick' | 'carId' | 'paint'> {
  /** 화면의 띠와 점에서 이 사람을 나타내는 색(friendPaint의 mark). 판이 도는 동안 그대로라 매 프레임 다시 구하지 않는다. */
  readonly color: string;
  /** 달린 거리(모두에게 같은 값). */
  readonly log: DistanceBook;
  /** 화면의 차(RoomRivals가 그린다). */
  readonly look: RivalLook;
  /** lost = 방과 끊겼다(돌아올 수 있고, 제 PC에서는 계속 달린다), left = 포기했거나 나갔다. */
  gone: 'lost' | 'left' | undefined;
}

/**
 * 친구 방의 판 하나: 모두의 조작으로 도는 레이스(RoomRewind)를 방 시계(clockStep)의 틱만큼 달리게 하고, 내 조작 · 랩 · 결승을 방에 알리고, 순위를 낸다.
 * 화면 · 소리 · 저장은 모른다. 판마다 새로 만들고 끝나면 dispose한다.
 */
export class RoomSession {
  /** 이 판의 출발 신호(서버 시각). 방의 어느 판인지는 이것으로 가른다. */
  readonly goAt: number;
  /** 출발선부터 결승선까지(m). */
  readonly finishM: number;
  /** HUD가 읽는 세션: 나, 그 뒤로 near.cars의 차례. 진행은 판의 것을 그대로 가리킨다. */
  readonly race: RaceSession;
  readonly near: RoomNear;
  /** 사람끼리 부딪히는 방인가. */
  readonly bump: boolean;
  readonly drift = new DriftScore();
  /** 달리는 사람(RaceView.runners 차례)과 그 가운데 내 자리. */
  readonly runners: readonly RoomRunner[];
  readonly me: number;
  /** 이 판의 AI(RaceView.ai 차례). */
  readonly bots: readonly RivalEntry[];
  /** 그 AI들이 화면에서 어떤가. */
  readonly botLooks: readonly RivalLook[];
  /** 사람끼리의 순위 · 간격 · 추월. */
  readonly order: RoomOrder;
  /** 내 인터넷이 끊겨 있다: 친구들의 값이 낡았다. */
  offline = false;
  private readonly deps: RoomSessionDeps;
  private readonly rewind: RoomRewind;
  private readonly bodies: RoomBodies;
  private readonly sender: KeySender;
  /** 신호등이 켜지기 시작해 꺼질 때까지(초). */
  private readonly countdown: number;
  private readonly input = emptyInput();
  private readonly frame: RoomFrame = { steps: 0, alpha: 0, idle: false, lost: false, recovered: false, banked: 0 };
  private readonly unhear: () => void;
  /** 이번 프레임의 방 시계(tickAt). */
  private now = -Infinity;
  /** 방에서 나까지 오는 데 걸리는 시간의 어림(틱). */
  private down = 0;
  /** 끊겨 있던 마지막 때(틱). 다시 이어 장부를 받으면 잊는다. */
  private cutAt = -Infinity;
  /** 소식을 모두 넣은 판을 마지막으로 본 때(틱). */
  private freshAt = -Infinity;
  /** 30초 넘게 밀려 그만두었다. 그 뒤로는 나눠서 따라잡는다. */
  private frozen = false;
  /** 마지막으로 적은 키와, 다음 틱에 더할 부스트(0~1). */
  private keys = 0;
  private charge = 0;
  private recoverNext = false;
  /** 달리는 친구가 모두 조용해진 때(틱)와, 그때까지 서버에서 마지막으로 들은 때. */
  private hush: { at: number; heardAt: number } | undefined;
  /** 내 인터넷이 끊겼던 순위를 이때(틱)까지는 세워 둔다. */
  private holdUntil = -Infinity;
  /** 화면에 알린 섹터의 수(판 전체). */
  private gates = 0;
  /** 방에 알린 랩 수와, 마지막 랩을 마친 틱(되감으면 달라진다). */
  private laps = 0;
  private lapTick = Infinity;
  /** 결승을 알렸다. */
  private told = false;
  /** 그만둔 틱과, 방에 아직 알리지 않았다. */
  private stoppedAt: number | undefined;
  private owed = false;
  /** 결승 마감(출발 신호부터 ms). 1등이 들어오기 전이면 없다. */
  private deadlineMs = Infinity;
  /** 닫힌 판을 AI가 모두 들어올 때까지 이어 돈 사본. */
  private tail: RoomWorld | undefined;
  private on: RoomEvents | undefined;
  private wall = 0;
  private readonly wallContact = createContact();
  /** 차마다 부딪힌 소리를 마지막으로 낸 틱. */
  private readonly heard: number[];
  private readonly ahead: WorldEvents = {
    pair: (a, b, impulse, contact, tick, cars) => {
      const other = this.against(a, b);
      if (other < 0) return;
      this.near.touch(other);
      this.heard[other] = tick;
      this.on?.pair(impulse, contact, cars[this.me]!);
    },
    wall: (car, impulse, contact) => {
      if (car !== this.me) return;
      this.wall = impulse;
      Object.assign(this.wallContact, contact);
    },
  };
  /** 되감아 다시 도는 동안 새로 생긴 부딪힘. */
  private readonly again: WorldEvents = {
    pair: (a, b, impulse, contact, tick, cars) => {
      const other = this.against(a, b);
      if (other < 0 || tick < this.ticks - FRESH || Math.abs(tick - this.heard[other]!) < REST) return;
      this.heard[other] = tick;
      this.on?.pair(impulse, contact, cars[this.me]!);
    },
    wall() {},
  };

  /** race = 출발 소식의 판. 내가 달리는 판이어야 한다. */
  constructor(race: RaceView, deps: RoomSessionDeps) {
    const { client, track, startS, gripScale, car, ai } = deps;
    const { you, room } = client.state(), n = race.runners.length;
    this.deps = deps;
    this.goAt = race.goAt;
    this.me = race.runners.findIndex((r) => r.id === you);
    if (!room || this.me < 0) throw new Error('이 판을 달리는 사람이 아니다');
    const { laps, bump } = room.config;
    this.bump = bump;
    this.countdown = LIGHTS_S + createRng(race.seed).range(...HOLD_S);
    this.finishM = track.length * laps;
    this.bots = race.ai.map((k) => roomAi(room.code, k, race.aiClass));

    const grid = roomGrid(n, race.ai.length, startS, track.length);
    const people = race.runners.map((r, i) => {
      const v = new Vehicle(calibrate(carOrFirst(r.carId)));
      v.placeAt(track, grid.humans[i]!.s, grid.humans[i]!.lateral);
      v.nitro = 1;
      return v;
    });
    ai.spawn(this.bots, grid.ai, race.seed, gripScale, deps.devModel);
    const world = new RoomWorld(people, ai.list, { track, startS, laps, gripScale, bump });
    this.bodies = new RoomBodies(world.cars.map((v, i) => (i === this.me ? car : new Vehicle(v.params))), world);
    ai.list.forEach((r, i) => { // Rivals가 세운 차는 판의 것이 되고, 그림 · 미니맵 · 물보라는 화면의 몸을 읽는다
      r.vehicle = this.bodies.cars[n + i]!;
      r.prev = this.bodies.prev[n + i]!;
    });

    this.botLooks = this.bots.map((_, i) => this.lookAt(n + i));
    this.runners = race.runners.map(({ id, nick, carId, paint }, i) => ({
      id, nick, carId, paint, color: friendPaint({ carId, paint }).mark, log: new DistanceBook(world.progress[i]!.distance),
      look: this.lookAt(i),
      ms: null, away: false, gone: undefined,
    }));
    this.order = new RoomOrder(this.runners, this.me);
    this.near = new RoomNear(world, this.me);
    this.heard = world.cars.map(() => -Infinity);
    this.rewind = new RoomRewind(world, this.me, deps.assists, (w) => {
      this.runners.forEach(({ log }, i) => log.write(w.tick, w.progress[i]!.distance));
      const mine = w.progress[this.me]!, { sectorDone, lapsDone } = mine, gates = lapsDone * 3 + ((sectorDone + 1) % 3);
      if (mine.lapDone) this.lapTick = w.tick;
      if (sectorDone < 0 || gates <= this.gates) return;
      this.gates = gates;
      this.on?.gate(mine);
    });
    this.race = new RaceSession(track.length, startS, laps, [this.me, ...this.near.cars].map((i) => ({
      id: i === this.me ? 'player' : (ai.list[i - n]?.id ?? `friend${i}`), isPlayer: i === this.me, s: () => world.cars[i]!.q.s,
    })));
    this.mirror();

    this.sender = new KeySender((batch) => this.current?.phase === 'race' && client.sendKeys(batch), n);
    let live = false;
    this.unhear = client.onSheets((sheets) => {
      if (!('sheets' in sheets)) {
        const late = this.tickAt(client.time.now()) - sheets.at;
        if (live && late > -Infinity) this.down = clamp(this.down + (late - this.down) * (late > this.down ? 0.3 : 0.02), 0, DOWN_MAX);
        this.rewind.hear(sheets);
      } else {
        this.cutAt = -Infinity;
        if (!this.rewind.renew(sheets)) client.sendBook(this.rewind.book);
      }
    });
    live = true; // 장면을 짓는 동안 모인 소식은 묵은 시간을 말해 주지 않는다
  }

  /**
   * 매 프레임. input = 지금 누르고 있는 조작.
   * late = 이 화면의 일을 늦게 시작한 만큼(ms): 바쁜 PC에서는 화면마다 달라, 시작한 순간의 시계로 그리면 차가 고르게 나아가지 못하고 떨린다.
   */
  update(input: DriverInput, on?: RoomEvents, late = 0): RoomFrame {
    const { deps: { client }, frame, bodies, near, race, current: room } = this;
    this.deadlineMs = room?.race!.deadlineMs ?? Infinity;
    if (room?.race!.runners[this.me]!.out) this.stop(); // 판이 닫혔다. 밀린 것보다 먼저 본다 — 끝난 판으로 돌아온 사람은 결과를 본다
    const serverNow = client.time.now() - late, clock = clockStep(serverNow, this.goAt, this.ticks);
    this.now = this.tickAt(serverNow);
    if (client.state().link.at !== 'on') this.cutAt = this.now;
    if (room?.phase !== 'race' && !(room?.phase === 'results' && this.now - this.cutAt < LAST_BOOK)) this.rewind.close();
    Object.assign(frame, { alpha: clock.alpha, idle: clock.idle, lost: clock.lost && this.status === 'driving', recovered: false, banked: 0 });
    if (this.ticks === 0) race.lightsOn = this.lightsAt(-this.now * SIM_STEP);
    if (clock.lost) {
      this.frozen = true;
      this.stop();
    }
    frame.steps = this.frozen ? clamp(Math.floor(this.now) - this.ticks, 0, CATCH_UP) : clock.steps;
    this.on = frame.idle ? undefined : on;

    bodies.jumped.clear(); // 그리는 쪽이 이 프레임 내내 읽는다
    const mended = this.meet();
    Object.assign(this.input, frame.idle ? emptyInput() : input);
    for (let i = 1; i <= frame.steps; i++) {
      if (i === frame.steps) {
        bodies.keep(this.world);
      }
      this.tick();
    }
    if (frame.steps > 0 || mended) bodies.place(this.world);
    frame.recovered = bodies.jumped.has(this.me);
    if (frame.idle) near.nearMisses.length = 0;

    this.runners.forEach(({ log }, i) => log.settle(this.rewind.known(i)));
    this.rewind.tidy();
    this.send();
    this.tell();
    this.mirror();
    this.follow();
    this.order.update(Math.max(this.ticks, Math.floor(this.now)), this.cutOff());
    if (this.rewind.closed) this.finishAi();
    return frame;
  }

  /** 지금의 판. 되감으면 다른 물체로 바뀐다. */
  get world(): RoomWorld {
    return this.rewind.world;
  }

  /** 출발 신호부터 돈 틱. */
  get ticks(): number {
    return this.world.tick;
  }

  /** 앞 틱의 내 차(그림은 여기서 지금 자리로 잇는다). */
  get prev(): Prev {
    return this.bodies.prev[this.me]!;
  }

  /** 이 판을 달리는(결과를 보이는) 방. 다른 판으로 넘어갔으면 null — 보고에는 어느 판의 것인지 적혀 있지 않다. */
  get current(): RoomView | null {
    const { room } = this.deps.client.state();
    return room?.race?.goAt === this.goAt ? room : null;
  }

  /** 내 결승 기록(ms, 아직이면 null). 방이 고쳐 주면 그 값이다. */
  get ms(): number | null {
    return this.runners[this.me]!.ms;
  }

  /** 방 시계(출발 신호부터 ms). 시각을 모르면 -Infinity. */
  get nowMs(): number {
    return this.now * TICK_MS;
  }

  /** 잠들었다 깨어 방 시계가 서 있다(다시 잴 때까지). */
  get held(): boolean {
    return this.deps.client.time.held;
  }

  /** 내 판이 끝난 때(출발 신호부터 ms): 결승 · 마감 · 판이 닫힘. 아직 달리는 중이면 없다. */
  get endedMs(): number | undefined {
    return this.ms ?? this.cameMs ?? (this.stoppedAt === undefined ? undefined : this.stoppedAt * TICK_MS); // 방이 기록을 받지 않아도 들어온 때는 그대로다: 카드가 다시 뜨지 않는다
  }

  /** 나는 지금: 달리는 중(출발 전도) · 결승함 · 멈춤(그만둠 · 30초 넘게 밀림 · 결승했지만 마감을 넘김). race.phase는 멈춘 것을 모른다. */
  get status(): 'driving' | 'finished' | 'stopped' {
    if (this.ms !== null) return 'finished';
    return this.stoppedAt === undefined && this.cameMs === null ? 'driving' : 'stopped';
  }

  /** 내가 결승선을 지난 때(ms, 아직이면 null). 확정되기 전에는 몇 ms 달라질 수 있다. */
  private get cameMs(): number | null {
    return this.world.ms[this.me]!;
  }

  /** 그 차(판의 번호)를 반투명하게 그리는가: 나와 서로 지나간다. AI는 runners.length부터다. */
  passing(car: number): boolean {
    return this.rewind.passing(car);
  }

  /** near.cars의 그 차를 지나간 것이 앞지른 것인가. 그만두고 서 있거나, 아직 불러오는 중이거나, 소식이 끊겨 옅어진 친구는 아니다. */
  contends(i: number): boolean {
    const friend = this.runners[this.near.cars[i]!];
    return !friend || (!friend.away && friend.look.fade() === 1);
  }

  /** 그 차(판의 번호)가 화면에서 어떤가. */
  private lookAt(car: number): RivalLook {
    const { bodies } = this, vehicle = bodies.cars[car]!, prev = bodies.prev[car]!;
    return {
      vehicle, prev,
      poseAt: (alpha, out) => poseBetween(prev, vehicle, alpha, out),
      fade: () => (car < this.runners.length ? this.fadeOf(car) : 1),
      passing: () => this.passing(car),
      moved: () => bodies.jumped.has(car),
    };
  }

  /** 소식이 끊긴 사람을 옅게(1 = 이어짐, 0 = 사라짐): 1초 가까이 모르는 차의 자리는 지어낸 것이다. */
  private fadeOf(runner: number): number {
    const { cov } = this.rewind.book.sheets[runner]!;
    return 1 - smoothstep(FADE.from, FADE.to, this.ticks - cov - this.down);
  }

  /** AI의 결승 기록(ms, 아직 달리는 중이면 null). 번호는 RaceView.ai의 차례다. 모든 PC에서 같다. */
  aiMs(i: number): number | null {
    return (this.tail ?? this.world).ms[this.runners.length + i]!;
  }

  /** AI가 결승선까지 남긴 거리(m). */
  aiLeftM(i: number): number {
    return Math.max(0, this.finishM - this.world.progress[this.runners.length + i]!.distance);
  }

  /** 트랙 복귀(R): 다음 틱에 한다. 달리는 중에만 받는다(출발 전이면 자리를 벗어난다). */
  requestRecover(): void {
    this.recoverNext = this.ticks > 0 && this.status === 'driving';
  }

  /** 부스트 보너스(0~1): 조작 장부에 적어야 모든 PC의 내 차가 같다. */
  boost(amount: number): void {
    if (this.status === 'driving') this.charge += amount;
  }

  /**
   * 이 판을 그만둔다(포기 · 판이 닫힘 · 30초 넘게 밀림): 방에 한 번 알리고, 차는 천천히 선다. 방을 나갈 때는 leave보다 먼저 부른다 —
   * 달린 거리가 결과표의 차례를 정하고, 막 들어온 기록은 아직 알리지 않았을 수 있다.
   */
  stop(): void {
    if (this.status === 'driving') this.halt();
    this.tell(true);
  }

  dispose(): void {
    this.unhear();
  }

  // ── 틱 ──

  private tick(): void {
    const { rewind, near, on } = this;
    this.wall = 0;
    if (this.stoppedAt === undefined && !this.told) this.press(); // 막 들어왔어도 확정될 때까지는 적는다: 고쳐지면 아직 달리는 중이다
    rewind.advance(this.ahead);
    this.bodies.step();
    near.tick(this.world);
    this.mirror();
    if (this.status === 'driving') this.scoreDrift(this.wall > 0, on);
    if (this.status === 'driving' && this.ticks * TICK_MS >= (this.deadlineMs < Infinity ? this.deadlineMs : raceCapMs(this.race.laps) - CAP_LEAD_MS)) this.halt();
    on?.tick(this.wall, this.wallContact, this.world.cars[this.me]!);
  }

  /** 이번 틱의 내 조작을 적는다. */
  private press(): void {
    const { rewind, deps, input, me } = this;
    if (this.recoverNext) {
      rewind.write(LINE.recover);
      this.bodies.jump(me);
      this.recoverNext = false;
    }
    deps.drive?.(this.world.cars[me]!, this.ticks, input);
    const keys = keysOf(input), boost = Math.min(255, Math.floor(this.charge * 255));
    if (keys !== this.keys) rewind.write(LINE.keys, (this.keys = keys));
    if (boost === 0) return;
    rewind.write(LINE.boost, boost);
    this.charge -= boost / 255;
  }

  /** 달라진 소식을 판에 넣는다. 판이 바뀌었으면 true. */
  private meet(): boolean {
    const { rewind, bodies } = this, before = rewind.world, until = performance.now() + (this.now - this.freshAt > BEHIND ? HURRY_MS : REDO_MS);
    rewind.guess(LATE + this.down + SHAKE);
    const mended = rewind.settle(() => performance.now() < until, this.again);
    if (!rewind.behind) this.freshAt = this.now;
    if (mended) bodies.shift(before, rewind.world);
    return mended;
  }

  /** 드리프트 점수와 부스트 충전. 프레임이 아니라 틱마다 재어 느린 PC도 같은 만큼 받는다. */
  private scoreDrift(wallHit: boolean, on: RoomEvents | undefined): void {
    const { drift, frame } = this, car = this.world.cars[this.me]!;
    const banked = drift.update(SIM_STEP, car.bodySlipAngle, Math.abs(car.speed), wallHit);
    if (banked > 0) this.boost(driftNitro(banked));
    frame.banked += banked;
    if (drift.lastEvent) on?.drift(drift.lastEvent);
  }

  /** 세션과 내 기록에 판의 지금 모습을 옮긴다. */
  private mirror(): void {
    const { race, world, me, cameMs } = this, known = this.current?.race!.runners[me];
    race.timeMs = this.ticks * TICK_MS;
    [me, ...this.near.cars].forEach((car, i) => {
      const e = race.entrants[i]!;
      e.progress = world.progress[car]!;
      e.finishedAtMs = world.ms[car] ?? undefined;
    });
    // 방이 받아 주기 전의 내 기록은 내가 안다. 마감을 넘겼으면 없던 것이 된다
    this.runners[me]!.ms = known?.out ? null : (known?.ms ?? (cameMs !== null && cameMs <= this.deadlineMs ? cameMs : null));
    race.phase = cameMs !== null ? 'finished' : this.ticks > 0 ? 'racing' : 'countdown';
    if (this.ticks > 0) race.lightsOn = 0;
  }

  // ── 방 ──

  private send(now = false): void {
    const { rewind, me } = this, { world, book } = rewind, mine = world.cars[me]!;
    const close = world.people.some((v, i) => i !== me && Math.hypot(v.x - mine.x, v.z - mine.z) < CLOSE_M);
    this.sender.flush(this.ticks, rewind.mine, book.sheets[me]!, rewind.mark, close, now);
    rewind.mark = null;
  }

  private report(msg: RoomSay): void {
    if (this.current?.phase === 'race') this.deps.client.send(msg);
  }

  /** 여기서 멈춘다. 알리는 것은 tell이 한다. */
  private halt(): void {
    this.send(true);
    this.stoppedAt = this.ticks;
    this.owed = true;
    this.rewind.write(LINE.end);
    this.mirror();
  }

  /**
   * 랩 · 결승 · 멈춤을 방에 알린다. 늦게 온 남의 조작에 부딪혀 몇 ms 달라질 수 있으므로, 내 자리가 확정된 뒤에 한 번만 알린다.
   * now = 기다리지 않는다(방을 나간다).
   */
  private tell(now = false): void {
    const { world, me, lapTick } = this, p = world.progress[me]!, sure = now ? Infinity : this.rewind.known(me), ms = world.ms[me]!;
    const settled = lapTick <= sure || this.ticks >= Math.max(lapTick, this.cutAt) + LAST_LINE;
    if (this.told) return;
    // 멈춘 뒤 천천히 서는 차가 선을 넘은 것은 랩이 아니다
    if (p.lapsDone > this.laps && settled && lapTick <= (this.stoppedAt ?? Infinity)) {
      this.laps = p.lapsDone;
      if (ms === null) this.report({ t: 'lap', laps: this.laps, distance: p.distance });
      else if (ms <= this.deadlineMs) {
        this.told = true;
        this.owed = false;
        if (this.stoppedAt === undefined) this.rewind.write(LINE.end);
        this.stoppedAt = undefined; // 마감 틱에 멈췄는데, 고쳐 보니 그 앞에서 들어왔다
        return this.report({ t: 'finish', ms, bestLapMs: p.bestLapMs! });
      } else if (this.stoppedAt === undefined) this.halt(); // 마감보다 몇 ms 늦게 들어왔다. 방도 받지 않는다(onFinish)
    }
    if (!this.owed || (this.stoppedAt! > sure && this.ticks < this.stoppedAt! + LAST_WORD)) return;
    this.owed = false;
    this.report({ t: 'stop', distance: p.distance });
  }

  /** 방이 아는 기록과 멈춤을 옮긴다. */
  private follow(): void {
    const room = this.current;
    if (!room) return;
    this.runners.forEach((r, i) => {
      const { ms, out } = room.race!.runners[i]!;
      if (i !== this.me) r.ms = ms;
      const seat = room.seats.find((s) => s.id === r.id);
      r.gone = out ? 'left' : seat?.lost ? 'lost' : undefined;
      r.away = out || (i === this.me ? this.stoppedAt !== undefined : seat?.away === 'loading');
    });
  }

  /**
   * 끊긴 것이 내 쪽인가: 연결이 끊겼거나, 달리는 친구가 모두 조용한데 서버도 답이 없다(소켓이 말없이 죽으면 연결은 12초 뒤에야 안다).
   * 서버가 답하면 조용한 것은 친구들이다 — 둘이 하는 판에서는 친구 하나만 끊겨도 모두 조용하다.
   * 다시 이어진 뒤에도 모두의 소식이(방이 되돌려 주는 내 것도) 닿기까지는 그대로 친다 — 하나씩 닿는 동안 순위가 튀지 않게.
   */
  private cutOff(): boolean {
    const { runners, me, now, rewind, rewind: { book }, deps: { client } } = this;
    let live = 0, heard = 0;
    for (let i = 0; i < runners.length; i++) {
      const { ms, away, gone } = runners[i]!;
      if (i === me || ms !== null || away || gone) continue;
      live++;
      if (now - book.sheets[i]!.cov < QUIET) heard++;
    }
    if (live === 0 || heard > 0) this.hush = undefined;
    else if (!this.hush) {
      this.hush = { at: now, heardAt: client.heardAt };
      client.ping();
    }
    const { hush } = this, off = client.state().link.at !== 'on', deaf = hush?.heardAt === client.heardAt;
    this.offline = off || (deaf && now - hush!.at >= ANSWER);
    const cut = off || deaf;
    if (cut) this.holdUntil = now + REJOIN;
    return cut || ((heard < live || now - rewind.known(me) >= QUIET) && now < this.holdUntil);
  }

  /** 방은 AI를 기다리지 않고 판을 닫는다: 아직 달리는 AI는 사본으로 끝까지 돌려 본다. 모두의 장부가 굳었으므로 모든 PC에서 같다. */
  private finishAi(): void {
    const { rewind, world } = this;
    if (!this.tail) {
      if (rewind.confirmed < world.tick || !world.people.every((_, i) => world.done(i))) return;
      this.tail = world.copy();
    }
    const { tail } = this, still: Turn = { keys: 0, boost: 0, recover: false, end: false, late: false, lost: false, assists: FULL_ASSISTS };
    const turns = tail.people.map(() => still), until = performance.now() + REDO_MS;
    while (tail.ms.some((ms, i) => ms === null && i >= tail.people.length) && tail.tick < NEVER && performance.now() < until) tail.step(turns);
  }

  /** 내가 낀 부딪힘의 상대(아니면 −1). */
  private against(a: number, b: number): number {
    return a === this.me ? b : b === this.me ? a : -1;
  }

  // ── 시계 ──

  /** 그 서버 시각의 틱(소수, 출발 전이면 음수, 시각을 모르면 -Infinity). */
  private tickAt(serverNow: number): number {
    return (serverNow - this.goAt) / TICK_MS;
  }

  /** 출발까지 left초 남았을 때 켜진 신호등. */
  private lightsAt(left: number): number {
    return left > 0 ? clamp(Math.floor(((this.countdown - left) / LIGHTS_S) * 5 + 1e-9), 0, 5) : 0;
  }
}
