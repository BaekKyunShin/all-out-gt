import { clamp } from '../../core/math';
import { createRng } from '../../core/rng';
import { carOrFirst } from '../../data/cars';
import type { RoomClient, RoomSay } from '../../online/room/client';
import type { RaceView, RoomView, RunnerView } from '../../online/room/protocol';
import { raceCapMs } from '../../online/room/state';
import { coolDown } from '../../sim/ai/coolDown';
import type { AiCar } from '../../sim/ai/stepAi';
import type { Contact } from '../../sim/collision/collision';
import { DriftScore, driftNitro, type DriftEvent } from '../../sim/race/drift';
import { frameOf } from '../../sim/race/ghostRecorder';
import { RaceProgress } from '../../sim/race/progress';
import { roomGrid, type GridSlot } from '../../sim/race/roomGrid';
import { RaceSession, type Entrant } from '../../sim/race/session';
import { SIM_HZ, SIM_STEP, TICK_MS } from '../../sim/step';
import type { Track } from '../../sim/track/track';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput, type Assists, type DriverInput } from '../../sim/vehicle/types';
import { Vehicle, type VehicleEnv } from '../../sim/vehicle/vehicle';
import { CarPack } from '../carPack';
import type { RivalEntry } from '../lineup';
import { AiBook } from './aiBook';
import { AiPack } from './aiPack';
import { AiRewind } from './aiRewind';
import { AiRun, copyNumbers } from './aiRun';
import { friendPaint } from './friendPaint';
import { LivePoseBuffer } from './livePoseBuffer';
import { PoseSender } from './poseSender';
import { roomAi } from './roomAi';
import { clockStep } from './roomClock';
import { RoomOrder, type OrderRunner } from './roomOrder';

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

/** AI 판을 되감아 다시 도는 빠르기와, 내가 30초 넘게 자리를 비웠을 때 AI만 따라잡는 빠르기(한 프레임에 도는 틱). */
const REDO = 240;
/** AI의 결승을 미리 보는 빠르기(한 프레임에 더 도는 틱). */
const FORESEE = 48;

/** 이 PC의 AI 차들(Rivals). vehicle은 화면에 그리는 몸이다. */
export interface RoomAiCars {
  readonly list: readonly (Omit<AiCar, 'vehicle'> & { id: string; vehicle: Vehicle })[];
  spawn(entries: readonly RivalEntry[], slots: readonly GridSlot[], seed: number, gripScale: number, devModel?: boolean): void;
  savePrev(): void;
}

export interface RoomSessionDeps {
  /** 이 방의 연결(RoomLink.client). */
  client: Pick<RoomClient, 'time' | 'state' | 'send' | 'sendPoses' | 'onPoses' | 'aiLog' | 'heardAt' | 'ping'>;
  track: Track;
  startS: number;
  gripScale: number;
  assists: Assists;
  /** 내 차. 출발 자리에는 여기서 세운다. */
  car: Vehicle;
  ai: RoomAiCars;
  devModel?: boolean;
  /** 자동 주행(시험 · 데모): 틱마다 조작을 만든다. */
  drive?: (cars: readonly Vehicle[], input: DriverInput) => void;
}

/** 틱마다 일어난 일(흔들림 · 소리 · 불꽃 · 알림). 크게 따라잡는 프레임에는 부르지 않는다. */
export interface RoomEvents {
  /** 틱 하나가 끝났다. wall = 벽 충격량(0 = 없음). 내 progress의 lapDone · sectorDone도 여기서 읽는다 — 다음 틱이 덮어쓴다. */
  tick(wall: number, contact: Contact): void;
  /** 내 차가 AI와 부딪혔다. */
  pair(impulse: number, contact: Contact): void;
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
  /** 트랙 복귀를 했다. idle과 함께, 카메라를 새 자리에 바로 붙일 때다. */
  recovered: boolean;
  /** 확정된 드리프트 점수(부스트는 이미 채웠다). */
  banked: number;
}

/** 이 판의 사람 하나(출발 자리 차례). */
export interface RoomRunner extends OrderRunner, Pick<RunnerView, 'id' | 'nick' | 'carId' | 'paint'> {
  /** 화면의 띠와 점에서 이 사람을 나타내는 색(friendPaint의 mark). 판이 도는 동안 그대로라 매 프레임 다시 구하지 않는다. */
  readonly color: string;
  /** 받은 자세. 내 것에는 내가 보낸 표본이 들어 있다. */
  readonly log: LivePoseBuffer;
  /** lost = 방과 끊겼다(돌아올 수 있고, 제 PC에서는 계속 달린다), left = 포기했거나 나갔다. */
  gone: 'lost' | 'left' | undefined;
}

/**
 * 친구 방의 판 하나: 내 차와 이 PC의 AI를 방 시계(clockStep)의 틱만큼 달리게 하고, 내 자세 · 랩 · 결승을 방에 알리고, 친구들의 자세를 모아 순위를 낸다.
 * 친구 차는 차 묶음에 넣지 않는다 — 서로 통과하고 슬립스트림도 없다.
 * 화면 · 소리 · 저장은 모른다. 판마다 새로 만들고 끝나면 dispose한다.
 */
export class RoomSession {
  /** 이 판의 출발 신호(서버 시각). 방의 어느 판인지는 이것으로 가른다. */
  readonly goAt: number;
  /** 출발선부터 결승선까지(m). */
  readonly finishM: number;
  readonly race: RaceSession;
  readonly pack = new CarPack();
  /** AI: 모두에게 같은 판 · 내 화면의 몸 · 방의 장부 맞추기. */
  private readonly play: AiRewind;
  private readonly ai: AiPack;
  private readonly book: AiBook;
  /** 30초 넘게 밀려 내 차가 굳었다. 그 뒤로는 AI만 간다. */
  private frozen = false;
  /** 판이 닫혔다(방이 이미 대기실로 갔어도). 장부가 굳어 모두의 AI 기록이 정해졌으므로, 내 차는 AI를 통과하고 아무것도 적지 않는다. */
  private closed = false;
  readonly drift = new DriftScore();
  /** 달리는 사람(RaceView.runners 차례)과 그 가운데 내 자리. */
  readonly runners: readonly RoomRunner[];
  readonly me: number;
  /** 이 판의 AI(RaceView.ai 차례). */
  readonly bots: readonly RivalEntry[];
  /** 사람끼리의 순위 · 간격 · 추월. */
  readonly order: RoomOrder;
  /** 앞 틱의 내 차(그림은 여기서 지금 자리로 잇는다). */
  readonly prev = { x: 0, y: 0, z: 0, yaw: 0 };
  /** 출발 신호부터 돈 틱. */
  ticks = 0;
  /** 내 인터넷이 끊겨 있다: 친구들의 값이 낡았다. */
  offline = false;
  private readonly deps: RoomSessionDeps;
  private readonly env: VehicleEnv;
  /** 신호등이 켜지기 시작해 꺼질 때까지(초). */
  private readonly countdown: number;
  private readonly sender: PoseSender;
  private readonly entrant: Entrant;
  private readonly input = emptyInput();
  private readonly frame: RoomFrame = { steps: 0, alpha: 0, idle: false, lost: false, recovered: false, banked: 0 };
  private readonly unhear: () => void;
  /** 이번 프레임의 방 시계(tickAt). */
  private now = -Infinity;
  private recoverNext = false;
  /** 달리는 친구가 모두 조용해진 때(틱)와, 그때까지 서버에서 마지막으로 들은 때. */
  private hush: { at: number; heardAt: number } | undefined;
  /** 내 인터넷이 끊겼던 순위를 이때(틱)까지는 세워 둔다. */
  private holdUntil = -Infinity;
  /** 알린 랩 수와, 그 랩을 마칠 때까지의 기록(ms). */
  private laps = 0;
  private lapsMs = 0;
  /** 멈췄다고 알린 자리(진행거리 s)와 그때(출발 신호부터 ms). */
  private stoppedS: number | undefined;
  private stoppedMs: number | undefined;
  /** 결승 마감(출발 신호부터 ms). 1등이 들어오기 전이면 없다. */
  private deadlineMs = Infinity;

  /** race = 출발 소식의 판. 내가 달리는 판이어야 한다. */
  constructor(race: RaceView, deps: RoomSessionDeps) {
    const { client, track, startS, gripScale, car, ai } = deps;
    const { you, room } = client.state();
    this.deps = deps;
    this.env = { track, gripScale, assists: deps.assists };
    this.goAt = race.goAt;
    this.me = race.runners.findIndex((r) => r.id === you);
    if (!room || this.me < 0) throw new Error('이 판을 달리는 사람이 아니다');
    this.countdown = LIGHTS_S + createRng(race.seed).range(...HOLD_S);
    this.finishM = track.length * room.config.laps;
    this.bots = race.ai.map((k) => roomAi(room.code, k, race.aiClass));

    const grid = roomGrid(race.runners.length, race.ai.length, startS, track.length);
    const mine = grid.humans[this.me]!;
    car.placeAt(track, mine.s, mine.lateral);
    car.nitro = 1;
    ai.spawn(this.bots, grid.ai, race.seed, gripScale, deps.devModel);
    // Rivals가 세운 차와 운전자는 모두에게 같은 판이 되고, 화면의 차(그리기 · 미니맵 · 바람 · 스침)는 나와 부딪히는 몸을 읽는다
    this.play = new AiRewind(new AiRun(ai.list, track, startS, room.config.laps, gripScale), track, race.runners.map((r) => calibrate(carOrFirst(r.carId))));
    this.book = new AiBook(this.play, this.me);
    this.ai = new AiPack(this.play, track, this.me, (entry) => {
      this.book.wrote(entry);
      this.sender.write(entry);
    });
    ai.list.forEach((r, i) => (r.vehicle = this.ai.cars[i]!));
    this.pack.reset(car, this.ai.cars);
    this.savePrev();

    // 신호등은 방 시계가 켜고 끈다(lightsAt): 세션의 카운트다운은 비워 두어 첫 틱에 바로 출발한다
    this.race = new RaceSession(track.length, startS, room.config.laps, [
      { id: 'player', isPlayer: true, s: () => this.stoppedS ?? car.q.s },
      ...ai.list.map((r, i) => ({ id: r.id, isPlayer: false, s: () => this.play.run.cars[i]!.q.s })),
    ], { countdownSeconds: 0, holdSeconds: 0 });
    this.entrant = this.race.entrants[0]!;

    this.runners = race.runners.map(({ id, nick, carId, paint }, i) => {
      const log = new LivePoseBuffer();
      log.push([gridPose(track, startS, carId, grid.humans[i]!)], 0);
      return { id, nick, carId, paint, color: friendPaint({ carId, paint }).mark, log, ms: null, away: false, gone: undefined };
    });
    this.order = new RoomOrder(this.runners, this.me);
    this.sender = new PoseSender((bytes) => this.stoppedS === undefined && this.current !== null && client.sendPoses(bytes), race.poseHz);
    this.unhear = client.onPoses(({ runner, samples }) => {
      const now = this.tickAt(client.time.now());
      if (runner !== this.me && this.current && now > -Infinity) this.runners[runner]?.log.push(samples, now);
    });
  }

  /**
   * 매 프레임. input = 지금 누르고 있는 조작.
   * late = 이 화면의 일을 늦게 시작한 만큼(ms): 바쁜 PC에서는 화면마다 달라, 시작한 순간의 시계로 그리면 차가 고르게 나아가지 못하고 떨린다.
   */
  update(input: DriverInput, on?: RoomEvents, late = 0): RoomFrame {
    const { deps: { client, ai }, frame, pack, race, current: room } = this;
    this.deadlineMs = room?.race!.deadlineMs ?? Infinity;
    if (room?.race!.runners[this.me]!.out) this.stop(); // 판이 닫혔다. 밀린 것보다 먼저 본다 — 끝난 판으로 돌아온 사람은 결과를 본다
    const serverNow = client.time.now() - late;
    const clock = clockStep(serverNow, this.goAt, this.ticks), { alpha, idle, lost } = clock;
    this.frozen ||= lost;
    const steps = this.frozen ? 0 : clock.steps;
    Object.assign(frame, { steps, alpha, idle, lost: lost && this.status === 'driving', recovered: false, banked: 0 });
    this.now = this.tickAt(serverNow);
    if (this.ticks === 0) race.lightsOn = this.lightsAt(-this.now * SIM_STEP);
    if (lost) this.stop();
    this.meetAi();
    this.ai.solid = !idle && this.stoppedS === undefined && !this.closed;
    Object.assign(this.input, idle ? emptyInput() : input);
    for (let i = 1; i <= steps; i++) {
      if (i === steps) {
        this.savePrev();
        ai.savePrev();
      }
      this.tick(idle ? undefined : on);
    }
    if (this.frozen) this.aiAlone();
    if (frame.recovered) this.savePrev(); // 옛 자리에서 끌려오지 않게
    if (idle) pack.nearMisses.length = 0;
    this.sender.flush(this.ticks);
    this.follow();
    this.order.update(Math.max(this.ticks, Math.floor(this.now)), this.cutOff());
    return frame;
  }

  /** 이 판을 달리는(결과를 보이는) 방. 다른 판으로 넘어갔으면 null — 보고와 자세에는 어느 판의 것인지 적혀 있지 않다. */
  get current(): RoomView | null {
    const { room } = this.deps.client.state();
    return room?.race?.goAt === this.goAt ? room : null;
  }

  /** 친구 차를 그릴 틱. 내 차가 앞 틱과 지금 틱 사이에 그려지므로 친구도 그 순간의 자리에 그린다. */
  get drawTick(): number {
    return Math.max(0, this.ticks - 1, this.now - 1);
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
    return this.ms ?? this.entrant.finishedAtMs ?? this.stoppedMs;
  }

  /** 나는 지금: 달리는 중(출발 전도) · 결승함 · 멈춤(그만둠 · 30초 넘게 밀림 · 결승했지만 마감을 넘김). race.phase는 멈춘 것을 모른다. */
  get status(): 'driving' | 'finished' | 'stopped' {
    if (this.ms !== null) return 'finished';
    return this.stoppedS === undefined && this.entrant.finishedAtMs === undefined ? 'driving' : 'stopped';
  }

  /**
   * AI의 결승 기록(ms, 아직 달리는 중이면 null). 번호는 RaceView.ai의 차례다. 모든 PC에서 같다.
   * 판이 닫혔으면 아직 들어오지 못한 AI도 끝까지 달렸을 때의 기록을 준다. 그래도 못 들어오면 null이다.
   */
  aiMs(i: number): number | null {
    return this.closed ? this.play.finish(Infinity)![i]! : this.play.run.ms[i]!;
  }

  /** AI가 결승선까지 남긴 거리(m). */
  aiLeftM(i: number): number {
    return Math.max(0, this.finishM - this.play.run.progress[i]!.distance);
  }

  /** 트랙 복귀(R): 다음 틱에 한다. 달리는 중에만 받는다(출발 전이면 자리를 벗어난다). */
  requestRecover(): void {
    this.recoverNext = this.ticks > 0 && this.status === 'driving';
  }

  /**
   * 이 판을 그만둔다(포기 · 마감 · 판이 닫힘 · 30초 넘게 밀림): 방에 한 번 알리고, 차는 천천히 선다(30초 넘게 밀렸으면 더 돌지 않아 그 자리에 굳는다).
   * 결승한 뒤에는 아무 일도 없다.
   * 방을 나갈 때는 leave보다 먼저 부른다 — 달린 거리가 결과표의 차례를 정한다.
   */
  stop(): void {
    if (this.status === 'driving') this.halt();
  }

  private halt(): void {
    this.sender.flush(this.ticks, true);
    this.stoppedS = this.deps.car.q.s;
    this.stoppedMs = this.ticks * TICK_MS;
    this.ai.letGo(); // 이제부터 적는 줄은 방에 가지 않는다
    this.report({ t: 'stop', distance: this.entrant.progress.distance });
  }

  dispose(): void {
    this.unhear();
  }

  // ── 틱 ──

  private tick(on: RoomEvents | undefined): void {
    const { deps, pack, input, frame } = this;
    const { car, track } = deps;
    if (this.recoverNext) {
      car.recover(track);
      this.sender.recovered();
      this.recoverNext = false;
      frame.recovered = true;
    }
    const driving = this.status === 'driving';
    if (!driving) coolDown(car, track, input);
    else deps.drive?.(pack.cars, input);
    const wall = pack.tick(true, input, this.env, this.ai, (impulse, contact) => on?.pair(impulse, contact));
    this.ai.settle(car);
    input.shiftUp = input.shiftDown = false;
    if (driving) this.scoreDrift(wall > 0, on);
    this.count();
    const { progress } = this.entrant;
    const sample = this.sender.take(this.ticks, car, progress.distance);
    if (sample) this.runners[this.me]!.log.push([sample], this.ticks);
    if (progress.lapsDone > this.laps) this.lapDone(progress);
    if (this.ticks * TICK_MS >= (this.deadlineMs < Infinity ? this.deadlineMs : raceCapMs(this.race.laps) - CAP_LEAD_MS)) this.stop();
    on?.tick(wall, pack.wall);
  }

  private count(): void {
    this.ticks++;
    this.race.update(SIM_STEP);
    // AI의 진행은 되감을 때마다 달라질 수 있어 판의 것을 그대로 쓴다. 기록도 틱 안에서 보간한 것이다
    this.play.run.progress.forEach((p, i) => {
      const e = this.race.entrants[i + 1]!;
      copyNumbers(p, e.progress);
      e.finishedAtMs = this.play.run.ms[i] ?? undefined;
    });
  }

  /** 내 차가 굳은 뒤에도 AI는 제때의 자리로 간다(결과표의 기록이 모두와 같아야 한다). 오래 비웠으면 여러 프레임에 나눠 따라잡는다. */
  private aiAlone(): void {
    if (this.ai.cars.length === 0) return;
    for (let n = Math.min(REDO, Math.floor(this.now) - this.ticks); n > 0; n--) {
      if (n === 1) this.deps.ai.savePrev();
      this.ai.advance();
      this.count();
    }
  }

  /** 방의 장부를 읽고, 달라졌으면 AI 판을 되감아 맞춘다. */
  private meetAi(): void {
    const { client, car } = this.deps, room = this.current;
    if (this.ai.cars.length === 0) return;
    if (!this.closed && room?.phase !== 'race') {
      this.closed = true;
      this.ai.letGo();
    }
    if (!room) return;
    const again = this.book.follow(client.aiLog, this.ticks, client.state().link.at === 'on', this.closed);
    if (again) this.sender.rewrite(again);
    this.ai.rewind(REDO, car);
    // 방은 AI를 기다리지 않고 판을 닫는다: 마지막 랩이거나 누가 결승했으면 아직 달리는 AI의 결승을 미리 봐 둔다
    if (!this.closed && (this.laps >= this.race.laps - 1 || this.runners.some((r) => r.ms !== null))) this.play.finish(FORESEE);
  }

  /** 드리프트 점수와 부스트 충전. 프레임이 아니라 틱마다 재어 느린 PC도 같은 만큼 받는다. */
  private scoreDrift(wallHit: boolean, on: RoomEvents | undefined): void {
    const { deps: { car }, drift, frame } = this;
    const banked = drift.update(SIM_STEP, car.bodySlipAngle, Math.abs(car.speed), wallHit);
    if (banked > 0) car.nitro = Math.min(1, car.nitro + driftNitro(banked));
    frame.banked += banked;
    if (drift.lastEvent) on?.drift(drift.lastEvent);
  }

  private lapDone(progress: RaceProgress): void {
    this.laps = progress.lapsDone;
    this.lapsMs += progress.lastLapMs!;
    if (this.laps < this.race.laps) return this.report({ t: 'lap', laps: this.laps, distance: progress.distance });
    if (this.lapsMs > this.deadlineMs) return this.halt(); // 마감이 든 틱에 몇 ms 늦게 들어왔다. 방도 받지 않는다(onFinish)
    // 세션이 적은 기록은 틱 단위다. 공식 기록은 결승선을 지난 순간을 틱 안에서 보간한 것
    this.runners[this.me]!.ms = this.entrant.finishedAtMs = this.lapsMs;
    this.sender.flush(this.ticks, true); // 기록이 자세보다 먼저 닿으면 친구들의 순위가 잠깐 뒤바뀐다
    this.report({ t: 'finish', ms: this.lapsMs, bestLapMs: progress.bestLapMs! });
  }

  // ── 방 ──

  private report(msg: RoomSay): void {
    if (this.current?.phase === 'race') this.deps.client.send(msg);
  }

  /** 방이 아는 기록과 멈춤을 옮긴다. */
  private follow(): void {
    const room = this.current;
    if (!room) return;
    this.runners.forEach((r, i) => {
      const { ms, out } = room.race!.runners[i]!;
      // 방이 받아 주기 전의 내 기록은 내가 안다. 마감을 넘겼다고 하면 없던 것이 된다
      if (i !== this.me || ms !== null || out) r.ms = ms;
      const seat = room.seats.find((s) => s.id === r.id);
      r.gone = out ? 'left' : seat?.lost ? 'lost' : undefined;
      r.away = out || (i === this.me ? this.stoppedS !== undefined : seat?.away === 'loading');
    });
  }

  /**
   * 끊긴 것이 내 쪽인가: 연결이 끊겼거나, 달리는 친구가 모두 조용한데 서버도 답이 없다(소켓이 말없이 죽으면 연결은 12초 뒤에야 안다).
   * 서버가 답하면 조용한 것은 친구들이다 — 둘이 하는 판에서는 친구 하나만 끊겨도 모두 조용하다.
   * 다시 이어진 뒤에도 모두의 소식이 닿기까지는 그대로 친다 — 하나씩 닿는 동안 순위가 튀지 않게.
   */
  private cutOff(): boolean {
    const { runners, me, now, deps: { client } } = this;
    let live = 0, heard = 0;
    for (let i = 0; i < runners.length; i++) {
      const { ms, away, gone, log } = runners[i]!;
      if (i === me || ms !== null || away || gone) continue;
      live++;
      if (now - log.lastTick < QUIET) heard++;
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
    return cut || (heard < live && now < this.holdUntil);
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

  private savePrev(): void {
    const { x, y, z, yaw } = this.deps.car;
    Object.assign(this.prev, { x, y, z, yaw });
  }
}

/** 출발 자리에 선 모습(0틱 표본): 그 사람의 첫 자세가 올 때까지 보인다. */
function gridPose(track: Track, startS: number, carId: string, { s, lateral }: GridSlot): Parameters<LivePoseBuffer['push']>[0][number] {
  const car = new Vehicle(calibrate(carOrFirst(carId)));
  car.placeAt(track, s, lateral);
  const progress = new RaceProgress(track.length, startS);
  progress.reset(car.q.s);
  return { tick: 0, frame: frameOf(car), distance: Math.fround(progress.distance), flags: 0 };
}
