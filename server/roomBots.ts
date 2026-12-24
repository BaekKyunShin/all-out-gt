import { WebSocket } from 'ws';
import type { Prev } from '../src/app/room/roomBodies';
import { RoomSession } from '../src/app/room/roomSession';
import { SURFACE_GRIP, surfaceOf } from '../src/data/challenge';
import { carOrFirst, CARS } from '../src/data/cars';
import { TIMES_OF_DAY, WEATHERS, type Weather } from '../src/data/conditions';
import { trackById, TRACKS } from '../src/data/tracks';
import { httpApi, type Api } from '../src/online/api';
import { RoomClient, type RoomSocket } from '../src/online/room/client';
import { LAPS_MAX } from '../src/online/room/parse';
import { canDrive } from '../src/online/room/protocol';
import type { RaceView, RoomConfig, RoomView, SeatView } from '../src/online/room/protocol';
import type { CarPick } from '../src/online/room/state';
import { ROOM_BUILD } from '../src/online/room/version';
import type { RoomRequest } from '../src/online/types';
import { aiField } from '../src/sim/ai/field';
import { buildRacingLine, RIVAL_LINE, type RacingLine } from '../src/sim/ai/racingLine';
import type { AiCar } from '../src/sim/ai/stepAi';
import { keyDrive } from '../src/sim/room/keyDrive';
import { buildTrack, type Track } from '../src/sim/track/track';
import { calibrate } from '../src/sim/vehicle/calibrate';
import { emptyInput } from '../src/sim/vehicle/types';
import { Vehicle } from '../src/sim/vehicle/vehicle';

/**
 * 친구 방의 화면 없는 참가자. 게임이 쓰는 RoomClient를 그대로 쓰므로 가입 · 입장권 · 소켓 · 규칙이 한꺼번에 맞물리는지 본다(roomBots.test.ts).
 * 손 도구 scripts/room/bots.mjs도 이것으로 떠 있는 개발 서버의 방을 채운다. 배포 함수와 브라우저 코드는 가져오지 않는다(boundary.test.ts).
 */

/** 개발 DB에만 만드는 계정이라 비밀번호를 숨기지 않는다(E2E가 쓰고 난 계정을 지울 때도 쓴다). */
export const PASSWORD = 'dev-only-room-bot';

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

/** 봇이 달리는 판 하나. */
export interface BotRace {
  /** 출발 신호부터 1초에 60번 부른다(화면 한 장). */
  frame(): void;
  /** 달리던 것을 그만두고 방에 알린다. 끝낸 판이면 아무 일도 없다. */
  stop(): void;
  dispose(): void;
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
  /** 출발 소식을 들으면 이 판을 어떻게 달릴지 정한다. 없으면 게임처럼 달린다(headless). */
  drive?: (race: RaceView, client: RoomClient, config: RoomConfig) => BotRace;
  /** 시험이 바꿔 끼우는 것: 시계와 소켓. */
  now?: () => number;
  open?: (url: string) => BotSocket;
}

export class RoomBot {
  readonly account: BotAccount;
  readonly client: RoomClient;
  private readonly options: BotOptions;
  private driving: BotRace | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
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
    this.driving?.stop();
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
    this.giveUp();
    this.park();
    this.client.leave();
  }

  private go(race: RaceView): void {
    this.park();
    if (!race.runners.some((r) => r.id === this.account.id)) return;
    const { client, options: { drive = headless } } = this, run = (this.driving = drive(race, client, this.room!.config));
    const frame = (): void => {
      const { link, room } = client.state();
      if (link.at === 'off' || room?.race?.goAt !== race.goAt) return this.park(); // 대기실로 돌아왔다
      this.timer = setTimeout(frame, FRAME_MS);
      run.frame();
    };
    this.timer = setTimeout(frame, race.goAt - client.time.now());
  }

  private park(): void {
    clearTimeout(this.timer);
    this.driving?.dispose();
    this.driving = undefined;
  }
}

const FRAME_MS = 1000 / 60;

// ── 화면 없는 PC ──

/** 트랙마다 한 번만 짓는다. */
const courses = new Map<string, { track: Track; line: RacingLine; startS: number }>();

function courseOf(trackId: string) {
  const def = trackById(trackId);
  if (!def) throw new Error(`모르는 트랙: ${trackId}`);
  let course = courses.get(trackId);
  if (!course) {
    const track = buildTrack(def.layout);
    courses.set(trackId, (course = { track, line: buildRacingLine(track, RIVAL_LINE), startS: def.startS }));
  }
  return course;
}

/**
 * 게임과 같은 판(RoomSession)을 화면 없이 달린다: 남의 조작을 받아 되감고, 부딪히고, AI도 똑같이 돌린다.
 * 운전은 키보드로 누를 수 있는 조작만 한다. corner = 빠르기(굽이 한계의 몫).
 */
export function headless(race: RaceView, client: RoomClient, { trackId, weather }: RoomConfig, corner?: number): BotRace & { readonly session: RoomSession } {
  const { track, line, startS } = courseOf(trackId), gripScale = SURFACE_GRIP[surfaceOf(weather as Weather)], input = emptyInput();
  const list: (AiCar & { id: string; vehicle: Vehicle; prev: Prev })[] = [];
  const mine = race.runners.find((r) => r.id === client.state().you)!;
  const session = new RoomSession(race, {
    client, track, startS, gripScale, assists: 0, car: new Vehicle(calibrate(carOrFirst(mine.carId))), drive: keyDrive(track, gripScale, { corner }, () => session.requestRecover()),
    ai: {
      list,
      spawn: (entries, slots, seed) => void list.push(...aiField(entries.map((e) => e.spec), slots, seed, gripScale, track, line)
        .map((car, i) => ({ ...car, id: `ai${i}`, prev: { x: 0, y: 0, z: 0, yaw: 0 } }))), // 앞 자리는 판이 곧 제 것으로 바꾼다
    },
  });
  return { session, frame: () => void session.update(input), stop: () => session.stop(), dispose: () => session.dispose() };
}

// ── 손 도구가 쓰는 것 ──

/** 봇이 지을 방의 설정. 방은 트랙을 모르고 받아 주므로(게임이 고른 값만 온다고 믿는다) 여기서 거른다. */
export function roomConfig(trackId: string, laps: number, look: { timeOfDay?: string | undefined; weather?: string | undefined; bump?: boolean } = {}): RoomConfig {
  if (!trackById(trackId)) throw new Error(`없는 트랙이다: ${trackId}(${TRACKS.map((t) => t.id).join(' · ')} 가운데 하나)`);
  if (!Number.isInteger(laps) || laps < 1 || laps > LAPS_MAX) throw new Error(`랩 수는 1~${LAPS_MAX}다`);
  const timeOfDay = TIMES_OF_DAY.find((t) => t === (look.timeOfDay ?? 'day')), weather = WEATHERS.find((w) => w === (look.weather ?? 'clear'));
  if (!timeOfDay) throw new Error(`없는 시간대다: ${look.timeOfDay}`);
  if (!weather) throw new Error(`없는 날씨다: ${look.weather}`);
  return { trackId, laps, timeOfDay, weather, classes: null, bump: look.bump ?? true };
}

/** k번째 봇의 차. 방이 고를 수 있는 등급을 정했으면 거기서 고른다. */
export function carOf(k: number, classes: RoomConfig['classes']): CarPick {
  const pool = CARS.filter((c) => canDrive(classes, c.carClass));
  const car = pool[(k * 7) % pool.length]!; // 같은 차가 되도록 겹치지 않게
  return { carId: car.id, paint: null, carClass: car.carClass };
}

/**
 * 대기실에 올 때마다 잠깐 뒤에 준비한다(사람처럼 저마다 조금 늦게). 등급 제한에 걸리면 차도 바꾼다.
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
      const { classes } = room.config;
      if (!canDrive(classes, seat.carClass)) bot.client.send({ t: 'car', ...carOf(k, classes) });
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
