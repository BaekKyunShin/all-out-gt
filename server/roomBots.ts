import { WebSocket } from 'ws';
import { SURFACE_GRIP, surfaceOf } from '../src/data/challenge';
import { carById, CARS } from '../src/data/cars';
import type { Weather } from '../src/data/conditions';
import { trackById, TRACKS } from '../src/data/tracks';
import { httpApi, type Api } from '../src/online/api';
import { RoomClient, type RoomSocket } from '../src/online/room/client';
import { LAPS_MAX } from '../src/online/room/parse';
import { encodePoses, POSE_MAX, type PoseSample } from '../src/online/room/poseCodec';
import type { RaceView, RoomConfig, RoomView, SeatView } from '../src/online/room/protocol';
import { raceCapMs, type CarPick } from '../src/online/room/state';
import { ROOM_BUILD } from '../src/online/room/version';
import type { RoomRequest } from '../src/online/types';
import { AiDriver } from '../src/sim/ai/driver';
import { buildRacingLine, type RacingLine } from '../src/sim/ai/racingLine';
import { createContact, resolveWalls } from '../src/sim/collision/collision';
import { frameOf } from '../src/sim/race/ghostRecorder';
import { RaceProgress } from '../src/sim/race/progress';
import { roomGrid } from '../src/sim/race/roomGrid';
import { SIM_STEP } from '../src/sim/step';
import { buildTrack, type Track } from '../src/sim/track/track';
import { calibrate } from '../src/sim/vehicle/calibrate';
import { emptyInput, FULL_ASSISTS } from '../src/sim/vehicle/types';
import { Vehicle } from '../src/sim/vehicle/vehicle';

/**
 * 친구 방의 화면 없는 참가자. 게임이 쓰는 RoomClient를 그대로 쓰므로 가입 · 입장권 · 소켓 · 규칙이 한꺼번에 맞물리는지 본다(roomBots.test.ts).
 * 손 도구 scripts/room/bots.mjs도 이것으로 떠 있는 개발 서버의 방을 채운다. 배포 함수와 브라우저 코드는 가져오지 않는다(boundary.test.ts).
 */

/** 개발 DB에만 만드는 계정이라 비밀번호를 숨기지 않는다. */
const PASSWORD = 'dev-only-room-bot';
/** 자세 표본의 간격(틱) — 초당 15개라 묶음 하나에 10Hz면 한두 개, 5Hz면 세 개가 실린다. */
export const SAMPLE_TICKS = 8;
const TICK_MS = SIM_STEP * 1000;

// ── 계정 ──

export interface BotAccount { id: number; nick: string; api: Api }

/** 그 이름으로 로그인하고, 없는 계정이면 만든다(부를 때마다 계정이 쌓이지 않는다). page = 게임 페이지의 출처. */
export async function signIn(page: string, nick: string): Promise<BotAccount> {
  const api = httpApi(`${page}/api`, asBrowser(page));
  let got = await api.login(nick, PASSWORD);
  if (!got.ok && got.error === 'auth') got = await api.signup(nick, PASSWORD);
  if (!got.ok) throw new Error(`${nick}: ${troubleOf(got.error, got.retryAfterSec)}`);
  return { id: got.value.id, nick: got.value.nickname, api };
}

/** 로그인하거나 방에 들어가지 못한 까닭을 한 줄로. */
export const troubleOf = (why: string, retryAfterSec = 0): string =>
  (why === 'limited' ? `횟수 한도에 걸렸다. ${Math.ceil(retryAfterSec / 60)}분 뒤에 다시 해 본다` : `서버가 받지 않았다(${why})`);

/** 브라우저가 스스로 붙이는 것(출처 · 쿠키)을 붙이는 fetch. 사람마다 하나씩 만든다. */
function asBrowser(page: string): typeof fetch {
  const jar = new Map<string, string>();
  return async (url, init) => {
    const headers = new Headers(init?.headers);
    headers.set('origin', page);
    headers.set('cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '));
    const res = await fetch(url, { ...init, headers });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      jar.set(name!, value!);
    }
    return res;
  };
}

// ── 방에 앉은 봇 ──

/** 미리 달려 둔 한 판. 봇은 이것을 방 시계에 맞춰 흘려보내기만 한다. */
export interface BotRun {
  /** SAMPLE_TICKS마다 하나(틱 오름차순). */
  samples: PoseSample[];
  /** 랩을 마친 시각(출발부터 ms). 마지막이 결승 기록이다. */
  lapsAt: number[];
  /** 한 바퀴(m). */
  lapM: number;
}

/** 봇의 소켓. 인사 없이 끊어 볼 수 있어야 한다. */
export interface BotSocket extends RoomSocket { terminate(): void }

export interface BotOptions {
  account: BotAccount;
  want: RoomRequest;
  /** 게임 페이지의 출처(http://localhost:<포트>). 방 서버는 다른 출처의 소켓을 받지 않는다. */
  page: string;
  car: CarPick;
  /** 새로 지을 방의 설정. */
  config: RoomConfig;
  /** 출발 소식을 들으면 이 판을 어떻게 달릴지 정한다(slot = 내 출발 자리, 맨 앞이 0). 달리지 않으려면 null — 포기를 알린다. */
  drive(race: RaceView, slot: number, config: RoomConfig): BotRun | null;
  /** 시험이 바꿔 끼우는 것: 시계와 소켓. */
  now?: () => number;
  open?: (url: string) => BotSocket;
}

export class RoomBot {
  readonly account: BotAccount;
  readonly client: RoomClient;
  private readonly options: BotOptions;
  private driving: Driving | null = null;
  private socket: BotSocket | null = null;
  private down = false;

  /** 만들면 바로 들어가기 시작한다. */
  constructor(options: BotOptions) {
    const { account, want, page, car, config, open = (url) => new WebSocket(url, { origin: page }) } = options;
    this.options = options;
    this.account = account;
    this.client = new RoomClient({
      want, car, build: ROOM_BUILD, config,
      enter: (to) => account.api.enterRoom(to, account.id),
      open: (url) => {
        if (this.down) throw new Error('인터넷이 없다');
        return (this.socket = open(url));
      },
      now: options.now ?? (() => performance.now()),
      later(fn, ms) {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
      random: Math.random,
    });
    this.client.on((news) => {
      if (news.t === 'go') this.go(news.race);
    });
  }

  get room(): RoomView | null {
    return this.client.state().room;
  }

  /** 방에서 보이는 내 줄. */
  get seat(): SeatView | undefined {
    return this.room?.seats.find((s) => s.id === this.account.id);
  }

  ready(on = true): void {
    this.client.send({ t: 'ready', on });
  }

  /** 방장으로서 출발시킨다. 지금 준비하지 않은 사람은 빼고 간다. */
  start(): void {
    const waiting = (this.room?.seats ?? []).filter((s) => !s.ready && !s.lost && s.id !== this.account.id);
    this.client.send({ t: 'start', without: waiting.map((s) => s.id) });
  }

  /** 달리던 판을 그만둔다. */
  giveUp(): void {
    this.driving?.giveUp();
  }

  /** 인터넷이 나간 것처럼 인사 없이 끊기고, online을 부를 때까지 다시 잇지 못한다. */
  offline(): void {
    this.down = true;
    this.socket?.terminate();
  }

  online(): void {
    this.down = false;
    this.client.retryNow();
  }

  leave(): void {
    this.driving?.stop();
    this.client.leave();
  }

  private go(race: RaceView): void {
    this.driving?.stop();
    const slot = race.runners.findIndex((r) => r.id === this.account.id);
    if (slot < 0) return;
    const run = this.options.drive(race, slot, this.room!.config);
    if (run) this.driving = new Driving(this.client, race, run);
    else this.client.send({ t: 'stop', distance: 0 });
  }
}

/** 달리는 판 하나: 방이 정한 주기마다 그사이의 자세를 보내고 랩 · 결승 · 마감을 알린다. 끊겨도 방 시계대로 계속 간다. */
class Driving {
  private readonly client: RoomClient;
  private readonly race: RaceView;
  private readonly run: BotRun;
  private timer: ReturnType<typeof setTimeout>;
  /** 다음에 보낼 표본의 자리. */
  private next = 0;
  private laps = 0;

  constructor(client: RoomClient, race: RaceView, run: BotRun) {
    this.client = client;
    this.race = race;
    this.run = run;
    this.timer = setTimeout(() => this.beat(), race.goAt - client.time.now());
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  giveUp(): void {
    this.stop();
    const { samples, lapsAt } = this.run;
    if (this.laps < lapsAt.length) this.client.send({ t: 'stop', distance: samples[Math.max(0, this.next - 1)]!.distance });
  }

  private beat(): void {
    const { client, race } = this;
    const { link, room } = client.state();
    if (link.at === 'off' || room?.phase !== 'race' || room.race?.goAt !== race.goAt) return; // 판이 끝났다
    const at = client.time.now() - race.goAt;
    this.sendPoses(at);
    this.report(at);
    const { deadlineMs } = room.race;
    if (deadlineMs !== null && at >= deadlineMs) return this.giveUp();
    const every = 1000 / race.poseHz;
    this.timer = setTimeout(() => this.beat(), every - (at % every));
  }

  private sendPoses(at: number): void {
    const { samples } = this.run;
    const from = this.next;
    while (this.next < samples.length && samples[this.next]!.tick * TICK_MS <= at) this.next++;
    const fresh = samples.slice(Math.max(from, this.next - POSE_MAX), this.next);
    if (fresh.length > 0) this.client.sendPoses(encodePoses(fresh));
  }

  private report(at: number): void {
    const { lapsAt, lapM } = this.run;
    while (this.laps < lapsAt.length && lapsAt[this.laps]! <= at) {
      const laps = ++this.laps;
      if (laps < lapsAt.length) this.client.send({ t: 'lap', laps, distance: laps * lapM });
      else this.client.send({ t: 'finish', ms: lapsAt.at(-1)!, bestLapMs: Math.min(...lapsAt.map((ms, k) => ms - (lapsAt[k - 1] ?? 0))) });
    }
  }
}

// ── 트랙 위를 달리는 주행 ──

interface Course { track: Track; line: RacingLine; startS: number }
/** 트랙마다 한 번만 짓는다. */
const courses = new Map<string, Course>();

function courseOf(trackId: string): Course {
  const def = trackById(trackId);
  if (!def) throw new Error(`모르는 트랙: ${trackId}`);
  let course = courses.get(trackId);
  if (!course) {
    const track = buildTrack(def.layout);
    course = { track, line: buildRacingLine(track, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 }), startS: def.startS }; // Game과 같은 주행선
    courses.set(trackId, course);
  }
  return course;
}

/** 결승선을 지난 뒤 속도를 줄이며 굴러가는 시간(틱). */
const COAST_TICKS = 5 / SIM_STEP;

/**
 * 이 판을 AI가 미리 달려 둔다: 게임의 AI 차와 같은 물리와 운전자이고, 남의 차는 보지 않는다(친구 차와는 부딪히지 않는다).
 * slot = 내 출발 자리의 차례(맨 앞이 0). 사람의 자리는 차례만으로 정해져 모두 몇 명인지는 몰라도 된다. pace = 실력(1이 한계).
 */
export function aiRun({ trackId, weather, laps }: RoomConfig, carId: string, slot: number, pace: number): BotRun {
  const { track, line, startS } = courseOf(trackId);
  const gripScale = SURFACE_GRIP[surfaceOf(weather as Weather)];
  const car = new Vehicle(calibrate(carById(carId)!));
  const grid = roomGrid(slot + 1, 0, startS, track.length).humans[slot]!;
  car.placeAt(track, grid.s, grid.lateral);
  const ai = new AiDriver(track, line, car, { pace, seed: slot, gripScale });
  const progress = new RaceProgress(track.length, startS);
  progress.reset(car.q.s);
  const input = emptyInput(), contact = createContact();
  const samples: PoseSample[] = [], lapsAt: number[] = [];
  let end = raceCapMs(laps) / TICK_MS;
  for (let tick = 0; tick <= end; tick++) {
    if (tick % SAMPLE_TICKS === 0) samples.push({ tick, frame: frameOf(car), distance: progress.distance, flags: 0 });
    ai.update(SIM_STEP, [], input);
    if (lapsAt.length === laps) Object.assign(input, { throttle: 0, brake: car.speed > 8 ? 0.4 : 0, nitro: false });
    car.step(SIM_STEP, input, { track, gripScale, assists: FULL_ASSISTS });
    resolveWalls(car, track, contact);
    progress.update(car.q.s, SIM_STEP);
    if (!progress.lapDone || lapsAt.length === laps) continue;
    lapsAt.push((lapsAt.at(-1) ?? 0) + progress.lastLapMs!);
    if (lapsAt.length === laps) end = tick + COAST_TICKS;
  }
  if (lapsAt.length < laps) throw new Error(`AI가 완주하지 못했다: ${trackId} · ${carId}`);
  return { samples, lapsAt, lapM: track.length };
}

// ── 손 도구가 쓰는 것 ──

/** 봇이 지을 방의 설정. 방은 트랙을 모르고 받아 주므로(게임이 고른 값만 온다고 믿는다) 여기서 거른다. */
export function roomConfig(trackId: string, laps: number): RoomConfig {
  if (!trackById(trackId)) throw new Error(`없는 트랙이다: ${trackId}(${TRACKS.map((t) => t.id).join(' · ')} 가운데 하나)`);
  if (!Number.isInteger(laps) || laps < 1 || laps > LAPS_MAX) throw new Error(`랩 수는 1~${LAPS_MAX}다`);
  return { trackId, laps, timeOfDay: 'day', weather: 'clear', carClass: null };
}

/** k번째 봇의 차. 방이 등급을 정했으면 그 등급에서 고른다. */
export function carOf(k: number, carClass: string | null): CarPick {
  const pool = CARS.filter((c) => carClass === null || c.carClass === carClass);
  const car = pool[(k * 7) % pool.length]!; // 같은 차가 되도록 겹치지 않게
  return { carId: car.id, paint: null, carClass: car.carClass };
}

/**
 * 대기실에 올 때마다 잠깐 뒤에 준비한다(사람처럼 저마다 조금 늦게). 등급이 바뀌었으면 차도 바꾼다.
 * boss면 제가 방장일 때 모두 준비하는 대로 출발시킨다.
 */
export function keepRacing(bot: RoomBot, k: number, boss = false): void {
  let waiting = false;
  const look = (): void => {
    waiting = false;
    const { room, seat } = bot;
    if (bot.client.state().link.at !== 'on' || room?.phase !== 'lobby' || !seat) return;
    if (seat.id === room.hostId) {
      const others = room.seats.filter((s) => s.id !== seat.id && !s.lost);
      if (boss && others.length > 0 && others.every((s) => s.ready)) bot.start();
    } else if (!seat.ready) {
      const { carClass } = room.config;
      if (carClass !== null && carClass !== seat.carClass) bot.client.send({ t: 'car', ...carOf(k, carClass) });
      bot.ready();
    }
  };
  const lookSoon = (): void => {
    if (waiting) return;
    waiting = true;
    setTimeout(look, 1000 + 300 * k);
  };
  bot.client.subscribe(lookSoon);
  lookSoon(); // 이미 앉아 있으면 알려 올 일이 없을 수 있다
}
