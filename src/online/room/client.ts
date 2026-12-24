import type { ApiFailure, ApiResult } from '../api';
import { isNum, isRecord, parseJson } from '../json';
import type { RoomEntry, RoomEntryAnswer, RoomRequest } from '../types';
import { CarryOver, isLatest } from './carryOver';
import type { RoomSay } from './carryOver';
import { joinUrl, resumeUrl } from './hello';
import type { Hello } from './hello';
import { call, listen, tell } from './listeners';
import { CLOSE, isReport, PING, PONG, ROOM_PROTOCOL } from './protocol';
import type { ClientMsg, RaceView, RoomConfig, RoomView, ServerMsg } from './protocol';
import { ServerTime } from './serverTime';
import type { Batch, Book, News } from './sheet';
import { encodeBatch, encodeBook, openBook, openNews } from './sheetCodec';
import { raceEndsBy } from './state';
import type { CarPick } from './state';

export type { RoomSay } from './carryOver';

/**
 * 방과의 연결 하나: 들어가기 · 끊기면 다시 잇기 · 살아 있는지 보기 · 서버 시각. 방을 나갈 때까지 하나를 쥔다.
 * DOM을 모른다(화면 없는 봇도 쓴다) — 소켓 · 입장권 · 시계 · 타이머 · 난수를 받아 쓴다. 던지지 않는다.
 * 입장권과 재입장 토큰은 이 안에만 둔다: 저장하지 않고(새로 고치면 새 입장권으로 들어온다) 우리 코드로는 찍지 않는다.
 * 소켓 연결이 실패하면 크로미움이 주소째 그 사람의 콘솔에 찍는데, 이것은 막을 수 없다.
 */

/** WebSocket에서 쓰는 만큼. 브라우저의 것과 Node의 ws가 모두 맞는다. */
export interface RoomSocket {
  binaryType: string;
  readonly readyState: number;
  /** 아직 내보내지 못하고 쌓인 바이트. */
  readonly bufferedAmount: number;
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(): void;
  addEventListener(type: 'message', fn: (e: { data: unknown }) => void): void;
  addEventListener(type: 'close', fn: (e: { code: number }) => void): void;
  addEventListener(type: 'error', fn: () => void): void;
}

export interface RoomClientDeps {
  /** 새 방, 또는 들어갈 방의 코드. */
  want: RoomRequest;
  /** 게임 버전(Hello.build). */
  build: string;
  car: CarPick;
  /** 새로 지을 방의 설정. */
  config: RoomConfig;
  /** 입장권 받기(Api.enterRoom). */
  enter(want: RoomRequest): Promise<ApiResult<RoomEntryAnswer>>;
  open(url: string): RoomSocket;
  /** 내 시계(ms). performance.now를 넣는다 — 까닭은 ServerTime. */
  now(): number;
  /** 벽시계(ms, Date.now). 잠든 동안에도 간다 — 없으면 잠들었다 깬 것을 모른다(잠들지 않는 봇). */
  wall?(): number;
  /** ms 뒤에 한 번 부른다. 돌려주는 함수를 부르면 그만둔다. */
  later(fn: () => void, ms: number): () => void;
  /** 0 이상 1 미만의 난수(Math.random). */
  random(): number;
}

/**
 * 끝난 까닭(화면이 문구를 고른다).
 * - 방이 닫음: replaced · version · kicked · idle · expired · budget · flood · full · missing · auth(CLOSE의 이름 그대로)
 * - 입장권을 받지 못함: missing(없는 방) · login(로그인이 풀림) · account(다른 탭이 다른 계정으로 로그인) · limited(한도 — retryAfterSec) · server(친구 방을 꺼 두었거나 서버 오류, 모르는 까닭)
 * - offline: 3분쯤 이어 보아도 닿지 않음(retryNow로 다시) · left: leave를 불렀다
 */
export type RoomEnd = Exclude<keyof typeof CLOSE, 'retry'> | 'login' | 'account' | 'limited' | 'server' | 'offline' | 'left';

export type LinkState =
  /** 처음 들어가는 중. */
  | { at: 'entering' }
  | { at: 'on' }
  /** 끊겨서 다시 잇는 중: tries번째. nextAt = 다음에 해 볼 때(내 시계), 지금 해 보는 중이면 null. 한 번도 못 들어갔으면 room이 null이다. */
  | { at: 'again'; tries: number; nextAt: number | null }
  | { at: 'off'; why: RoomEnd; retryAfterSec?: number };

/** 화면이 그리는 것. 바뀔 때마다 새 객체이고, 끊긴 동안에는 마지막으로 본 방이 남는다. */
export interface RoomState {
  link: LinkState;
  /** 내 선수 번호. */
  you: number | null;
  room: RoomView | null;
}

/** 한 번 일어나는 일. go는 끊겨서 놓쳤으면 다시 이은 뒤에 온다. */
export type RoomNews = Extract<ServerMsg, { t: 'go' | 'chat' | 'notice' | 'finish' | 'no' }>;

/** 다시 잇기: 1초에서 두 배씩 늘린다(윗값과 횟수는 Pace). 방이 다시 시작하면 모두가 한꺼번에 끊기므로 20%까지 흔들어 겹치지 않게 한다. */
const RETRY_MS = 1000, RETRY_SHAKE = 0.2;

/** 다시 잇고 살피는 박자(ms). */
interface Pace {
  /** 다시 이을 때까지 기다리는 시간의 윗값과, 그치기까지의 횟수. */
  readonly topMs: number;
  readonly max: number;
  /** 새 소켓을 열고 환영을 받을 때까지. 열리기만 하고 방이 말이 없는 것도 여기서 걸린다(핑은 방이 자고 있어도 답이 온다). */
  readonly openMs: number;
  readonly pingMs: number;
  /** 이만큼 아무것도 오지 않으면 끊긴 것이다. 달리는 동안의 값도 10초보다 넉넉하다: 대기실에서 맞춰 둔 핑이 출발한 뒤에 나간다. */
  readonly silentMs: number;
}
const CALM: Pace = { topMs: 30_000, max: 10, openMs: 10_000, pingMs: 10_000, silentMs: 25_000 };
/**
 * 내가 달리는 동안. 판은 기다려 주지 않으므로, 인터넷이 돌아온 뒤 다시 나서기까지 길어야 2.4초(흔든 2초), 회선만 멎어 시도가 붙들려 있었으면 거기에
 * 그 시도의 기한 5초(셋째마다 10초)를 더한 만큼이다. 브라우저가 스스로 늦추는 몫은 뺀 값이다: 크로미움은 연결 실패가 쌓이면 다음 연결을 1~5초 늦춘다.
 * 91번은 기다리는 시간의 합이 대기실과 같은 181초가 되는 수다 — 바로바로 거절될 때 3분이고, 시도마다 기한까지 붙들리면 13분쯤이다.
 * 인터넷이 끊긴 동안의 시도는 방에 닿지 않아 하루 한도를 쓰지 않고, 방 서버가 고장 나 모두 헛걸음해도 한 사람에 91번 · 여덟이면 728번이다(하루 10만 번의 0.7%).
 */
const RACING: Pace = { topMs: 2000, max: 91, openMs: 5000, pingMs: 4000, silentMs: 12_000 };
/**
 * 달리는 동안에도 이만큼에 한 번은 환영을 대기실만큼 기다린다. 새 연결은 환영까지 세 번쯤 오가서, 왕복이 1.7초를 넘는 느린 회선은 5초 안에 이어지지 않는다.
 * 기한을 연달아 넘긴 뒤에만 늘리지 않는 까닭: 끊긴 동안 바로 실패한 시도는 세어지지 않아, 인터넷이 돌아온 뒤에 짧은 시도부터 다시 헛되이 한다.
 */
const PATIENT_EVERY = 3;
/** 이만큼 이어져 있었으면 다음 끊김은 처음부터 센다. 환영만 받고 바로 끊기는 일이 되풀이될 때 1초마다 두드리지 않게. */
const STEADY_MS = 10_000;
/** 타이머가 이보다 늦게 돌았으면 끊긴 것이 아니라 이쪽이 멈춰 있던 것이다. 가린 탭의 1초 늦음은 봐준다. */
const LATE_MS = 5000;
/** 멈춰 있다 깬 뒤 핑의 답을 기다리는 시간. */
const ANSWER_MS = 5000;
/**
 * 글자 메시지를 보내는 속도: 열 개까지 몰아 보내고, 1초에 하나씩 자리가 난다. 방은 20개 · 초당 1개까지 받고 넘친 것은 말없이 버리며 되풀이하면 도배로 닫는다.
 * 방보다 작은 까닭: 망이 10초쯤 멎으면 그동안 보낸 것이 한꺼번에 닿는다.
 */
const TALK_MAX = 10, TALK_MS = 1000;
/** 불러오는 퍼센트는 빈자리가 이만큼일 때만 보낸다: 불러오는 내내 초마다 바뀌어, 두면 출발도 채팅도 나갈 자리가 없다. */
const PCT_FREE = 5;
/** 시각을 묻는 횟수와 간격(이어진 직후 · 출발할 때), 달리는 동안의 간격. */
const ASKS = 5, ASK_MS = 1000, ASK_RACE_MS = 30_000;
/**
 * 쌓인 바이트가 이보다 많으면 조작 묶음을 보내지 않는다: 보통 묶음(20~60바이트) 열 개쯤이 못 나가고 있다는 뜻이다. 다음 묶음이 못 보낸 것까지
 * 다시 싣고, 줄을 서면 뒤따르는 결승 보고까지 늦어진다. 다만 망이 멎은 것을 다 알지는 못한다: 운영체제 버퍼가 받아 주는 동안
 * bufferedAmount는 0에 머물고(크로미움에서 확인) 밀린 묶음은 한꺼번에 닿는다 → 그 몫은 방이 넉넉히 받는다.
 */
const BACKLOG = 512;
/** WebSocket.OPEN. */
const OPEN = 1;

const WHY_OF_CODE = new Map<number, RoomEnd | 'retry'>(Object.entries(CLOSE).map(([why, code]) => [code, why as keyof typeof CLOSE]));
/** 입장권 받기의 실패 가운데 화면이 가를 것. 나머지는 모두 server. */
const WHY_OF_API: Partial<Record<ApiFailure, RoomEnd>> = { auth: 'login', account: 'account', limited: 'limited' };

export class RoomClient {
  /** 서버 시각(화면과 주행이 now()로 읽는다). */
  readonly time: ServerTime;
  /** 서버에서 무엇이든(핑의 답 · 조작까지) 마지막으로 들은 때(내 시계). 주행이 친구가 조용한 것과 내가 끊긴 것을 가린다. 밖에서는 읽기만 한다. */
  heardAt = 0;
  private readonly deps: RoomClientDeps;
  private readonly carry: CarryOver;
  private current: RoomState = { link: { at: 'entering' }, you: null, room: null };
  private readonly watchers = new Set<(state: RoomState) => void>();
  private readonly hearers = new Set<(news: RoomNews) => void>();
  /** 이 판의 조작 장부를 듣는 쪽(하나). 아직 없으면 mail에 모아 둔다: 장면을 짓는 동안에도 소식은 온다. */
  private reader: ((sheets: News | Book) => void) | null = null;
  private mail: (News | Book)[] | null = null;
  /** reader와 mail이 듣는 판(goAt). */
  private sheetsOf: number | null = null;

  private want: RoomRequest;
  /** 이 창의 번호(Hello.win). */
  private readonly win: string;
  /** 마지막 입장권의 방과, 마지막 환영의 재입장 토큰. */
  private entry: Pick<RoomEntry, 'url' | 'code'> | null = null;
  private resume: string | null = null;
  private socket: RoomSocket | null = null;
  private openedAt = 0;
  private welcomedAt: number | null = null;
  private tries = 0;
  /** tries를 센 박자. */
  private paced = CALM;
  /** 잇는 중에 retryNow가 불렸다: 이번 시도가 실패하면 기다리지 않고 바로 한 번 더 한다. */
  private hurry = false;
  /** 이번 시도는 retryNow로 나섰다: 될 만해서 부른 것이니 환영을 넉넉히 기다린다. */
  private called = false;
  /** 잇기를 새로 하거나 그칠 때마다 오른다: 그사이 늦게 온 입장권을 가린다. */
  private round = 0;
  /** 타이머는 셋뿐이다: 잇기의 지금 단계(다시 해 볼 때 → 환영의 기한 → 핑) · 시각 묻기 · 밀린 것 보내기. */
  private stopStep: (() => void) | undefined;
  private stopAsk: (() => void) | undefined;
  private stopFlush: (() => void) | undefined;
  /** 더 보내지 않으면 보낼 자리가 다시 가득 차는 때. 다시 이어도 이어서 센다(방도 사람마다 하나로 센다). */
  private fullAt = 0;
  /** 다음 핑을 보낼 때 · 끊긴 것으로 칠 때 · 멈춰 있다 깨서 답을 기다리는 중인지. */
  private beatAt = 0;
  private deadAt = 0;
  private checking = false;

  /** 만들면 바로 들어가기 시작한다. */
  constructor(deps: RoomClientDeps) {
    this.deps = deps;
    this.want = deps.want;
    this.win = `${deps.random()}`;
    this.carry = new CarryOver(deps.car);
    this.time = new ServerTime(() => deps.now(), () => (deps.wall ?? deps.now)(), () => deps.later(() => this.woke(), 0)); // 시각을 읽는 도중이라 바로 하지 않는다
    this.connect();
  }

  // ── 읽기 ──

  /** 지금 상태. 바뀌지 않았으면 같은 객체다. */
  state(): RoomState {
    return this.current;
  }

  /** 상태가 바뀔 때마다 부른다(지금 상태로 먼저 부르지는 않는다). 돌려준 함수를 부르면 끊는다. */
  subscribe(fn: (state: RoomState) => void): () => void {
    return listen(this.watchers, fn);
  }

  on(fn: (news: RoomNews) => void): () => void {
    return listen(this.hearers, fn);
  }

  /** 이 판의 조작 장부: 이어진 조각마다, 다시 이으면 장부를 통째로. 그동안 모인 것을 먼저 준다. 다음 판이 시작되면 저절로 끊긴다. */
  onSheets(fn: (sheets: News | Book) => void): () => void {
    this.reader = fn;
    const { mail } = this;
    this.mail = null;
    mail?.forEach((m) => call(fn, m));
    return () => {
      if (this.reader === fn) this.reader = null;
    };
  }

  // ── 보내기 ──

  /**
   * 보낸다. 맡았으면 true, 아무 데도 가지 않으면 false(다시 눌러야 한다 — 친 채팅은 입력칸에 남겨 둔다).
   * 차 · 자리 비움 · 보고 있음 · 준비와 달리던 판의 보고(lap · finish · stop)는 끊겨 있어도 맡는다: 다시 이으면 마지막 값이 간다.
   * 설정은 이어져 있을 때만 맡고(끊긴 사이 방장이 바뀔 수 있다), 나머지는 지금 나갈 자리가 있을 때만 보낸다. 그친 뒤에는 아무것도 맡지 않는다.
   */
  send(msg: RoomSay): boolean {
    const { link, room } = this.current;
    if (link.at === 'off') {
      // 누른 것이 아니라 일어난 일은 적어 둔다: 「다시 연결」로 이었을 때 방이 모르면, 다 불러온 사람이 계속 불러오는 중으로 보이고 완주가 사라진다
      if (msg.t === 'away' || msg.t === 'visible' || isReport(msg)) this.carry.note(msg, room);
      return false;
    }
    const on = link.at === 'on';
    const kept = (on || msg.t !== 'config') && this.carry.note(msg, room);
    if (!on) return kept;
    if (isReport(msg)) return this.post(msg) || kept; // 기다리면 기록이 늦고, 방도 넘쳐도 받는다
    if (!isLatest(msg)) return this.postIfRoom(msg);
    this.flush();
    return kept;
  }

  /** 조작 묶음을 보낸다. 끊겼거나 밀렸거나 내가 달리는 판이 아니면 false(다음 묶음이 다시 싣는다). */
  sendKeys(batch: Batch): boolean {
    const { socket } = this;
    if (this.current.link.at !== 'on' || !this.racing) return false;
    if (socket?.readyState !== OPEN || socket.bufferedAmount > BACKLOG) return false;
    socket.send(encodeBatch(batch));
    return true;
  }

  /** 방이 다시 시작해 장부를 잃었다: 내가 아는 것을 준다. */
  sendBook(book: Book): void {
    if (this.current.link.at === 'on' && this.socket?.readyState === OPEN) this.socket.send(encodeBook(book));
  }

  /**
   * 다시 이으려고 기다리는 중이면 바로 잇는다(인터넷이 돌아옴 · 화면으로 돌아옴). 이미 잇는 중이면 그것이 실패했을 때 바로 한 번 더 한다
   * — 인터넷이 돌아오기 직전에 나선 소켓은 대개 실패한다. 그친 것도 처음부터 다시 한다(「다시 연결」).
   */
  retryNow(): void {
    const { link } = this.current;
    if (link.at === 'off' && link.why === 'offline') this.tries = 1;
    else if (link.at !== 'again') return;
    else if (link.nextAt === null) {
      this.hurry = true;
      return;
    }
    this.called = true;
    this.connect();
  }

  /** 이어져 있는지 지금 물어본다(답이 오면 heardAt이 바뀐다). 핑의 박자와 끊긴 것으로 칠 때는 그대로다. */
  ping(): void {
    if (this.socket?.readyState === OPEN) this.socket.send(PING);
  }

  /** 방에서 나간다. 그 뒤로는 아무 일도 알리지 않는다. */
  leave(): void {
    this.post({ t: 'leave' });
    this.watchers.clear();
    this.hearers.clear();
    this.reader = this.mail = null;
    this.end('left');
  }

  // ── 잇기 ──

  /** 마지막으로 본 방에서 내가 달리는 판이 돌고 있다(결승한 뒤에도. 멈췄으면 아니다). */
  private get racing(): boolean {
    const { room, you } = this.current;
    return room?.phase === 'race' && (room.race?.runners.some((r) => r.id === you && !r.out) ?? false);
  }

  /**
   * 재입장 토큰이 없으면 시도마다 입장권을 받아야 하는데, 한 사람에 10분 30장이라 자주 두드리면 한도에 걸려 끝난다 → 대기실의 박자로.
   * 끊긴 동안에는 방이 바뀌지 않아 끝난 판도 도는 것으로 보인다 → 아무리 늦어도 끝났을 때가 지나면 대기실의 박자로.
   */
  private get pace(): Pace {
    const { room } = this.current;
    if (!this.racing || !room?.race || this.resume === null) return CALM;
    return this.time.now() < raceEndsBy(room.race, room.config.laps) ? RACING : CALM;
  }

  /** 옛 소켓을 버리고 새로 잇는다: 재입장 토큰이 있으면 그것으로, 없으면 입장권을 받아서. */
  private connect(): void {
    this.drop();
    const { round, entry, resume, tries } = this;
    if (tries > 0) this.update({ link: { at: 'again', tries, nextAt: null } });
    if (round !== this.round) return; // 듣는 쪽이 그사이 나갔다
    if (entry && resume !== null) this.dial(resumeUrl(entry.url, entry.code, resume, this.hello()));
    else void this.enter(round);
  }

  private async enter(round: number): Promise<void> {
    let got: ApiResult<RoomEntryAnswer>;
    try {
      got = await this.deps.enter(this.want);
    } catch (e) {
      console.error(e); // enter는 던지지 않는다 — 우리 쪽 버그라도 들어가는 중에 멈춰 있지 않게
      got = { ok: false, error: 'offline' };
    }
    if (round !== this.round) return;
    if (!got.ok) return got.error === 'offline' ? this.lose() : this.end(WHY_OF_API[got.error] ?? 'server', got.retryAfterSec);
    const { value } = got;
    if (value.ticket === undefined) return this.end('missing');
    this.entry = { url: value.url, code: value.code };
    this.want = { code: value.code }; // 다시 받을 때 방을 또 만들지 않게
    this.dial(joinUrl(value.url, value.ticket, this.hello()));
  }

  private hello(): Hello {
    const { build, config } = this.deps;
    const { room } = this.current;
    return { v: ROOM_PROTOCOL, build, car: this.carry.car, config: room?.config ?? config, win: this.win, again: room !== null };
  }

  private dial(url: string): void {
    let socket: RoomSocket;
    this.openedAt = this.deps.now();
    try {
      socket = this.deps.open(url);
    } catch {
      return this.lose(); // 오류 글에 주소(입장권)가 들어 있을 수 있어 찍지 않는다
    }
    this.socket = socket;
    socket.binaryType = 'arraybuffer';
    // 버린 소켓에서 늦게 온 일은 무시한다
    socket.addEventListener('message', (e) => { if (socket === this.socket) this.hear(e.data); });
    socket.addEventListener('close', (e) => { if (socket === this.socket) this.closed(e.code); });
    socket.addEventListener('error', () => {}); // 뒤이어 close가 온다. ws는 듣는 쪽이 없으면 던진다
    const { openMs } = this.called || this.tries % PATIENT_EVERY === 0 ? CALM : this.pace;
    this.stopStep = this.deps.later(() => this.lose(), openMs);
  }

  /** 지금 소켓이 닫혔다. 4000번대는 방이 까닭을 말한 것이고, 나머지는 인터넷이 끊겼거나 방 서버가 다시 시작한 것이다. */
  private closed(code: number): void {
    const why = code >= 4000 && code < 5000 ? (WHY_OF_CODE.get(code) ?? 'server') : 'retry';
    if (why === 'retry') return this.lose();
    if (this.resume !== null && this.current.link.at !== 'on' && (why === 'auth' || why === 'missing')) {
      // 환영을 놓쳐 새 토큰을 모르거나, 자리가 치워졌거나, 다른 창이 이어받았다 → 새 입장권으로 한 번 더(다른 창이 있으면 이번에는 replaced로 닫힌다)
      this.resume = null;
      return this.connect();
    }
    this.end(why);
  }

  /** 끊겼다: 기다렸다가 다시 잇는다. 할 만큼 했으면 그친다. */
  private lose(): void {
    const now = this.deps.now();
    const { hurry, pace } = this;
    // 박자가 바뀌어도 처음부터 센다: 레이스 중에 40번 해 보고 이은 사람이 대기실에서 한 번 끊겼다고 그치지 않게
    if (pace !== this.paced || (this.welcomedAt !== null && now - this.welcomedAt >= STEADY_MS)) this.tries = 0;
    this.paced = pace;
    this.drop();
    this.hurry = false;
    this.called = hurry;
    if (hurry) {
      this.tries = Math.min(this.tries + 1, pace.max);
      return this.connect();
    }
    if (this.tries >= pace.max) return this.end('offline');
    const shake = 1 - RETRY_SHAKE + 2 * RETRY_SHAKE * this.deps.random();
    const wait = Math.min(pace.topMs, RETRY_MS * 2 ** this.tries) * shake;
    this.tries++;
    this.stopStep = this.deps.later(() => this.connect(), wait);
    this.update({ link: { at: 'again', tries: this.tries, nextAt: now + wait } });
  }

  private end(why: RoomEnd, retryAfterSec?: number): void {
    this.drop();
    this.update({ link: { at: 'off', why, ...(retryAfterSec === undefined ? {} : { retryAfterSec }) } });
  }

  /** 소켓과 타이머를 모두 거둔다. */
  private drop(): void {
    this.round++;
    this.stopStep?.();
    this.stopAsk?.();
    this.stopFlush?.();
    this.welcomedAt = null;
    const { socket } = this;
    this.socket = null;
    socket?.close();
  }

  // ── 받기 ──

  private hear(data: unknown): void {
    this.alive();
    if (data instanceof ArrayBuffer) return this.relay(new Uint8Array(data));
    if (typeof data !== 'string' || data === PONG) return;
    const msg = readServer(data);
    if (msg?.t === 'welcome') return this.welcome(msg);
    if (!msg || this.current.link.at !== 'on') return;
    switch (msg.t) {
      case 'time':
        this.time.take(msg.c, msg.s);
        return this.alive();
      case 'room': return this.see(msg.room);
      case 'go':
        this.carry.started(msg.race.goAt);
        this.newSheets(msg.race);
        this.ask(ASKS); // GO까지 7초 동안 새로 잰다
        break;
      case 'no':
        if (msg.why === 'class') this.carry.refused();
    }
    tell(this.hearers, msg);
  }

  private welcome({ you, resume, now, room }: Extract<ServerMsg, { t: 'welcome' }>): void {
    this.resume = resume;
    this.welcomedAt = this.deps.now();
    this.hurry = false;
    const { held } = this.time;
    if (!held) this.time.take(this.openedAt, now); // 여는 데 걸린 시간까지 왕복으로 친 거친 표본. 이미 더 잘 알면 쓰이지 않는다(깬 뒤에는 쓰이므로 주지 않는다)
    this.time.goAt = room.race?.goAt ?? null;
    const { report, missedGo } = this.carry.welcome(this.current.room, room, you);
    if (missedGo && room.race) this.newSheets(room.race, you);
    if (report) this.post(report);
    this.flush();
    this.stopStep?.();
    this.alive();
    this.socket!.send(PING); // 방은 핑이 온 시각으로 죽은 연결을 안다. 첫 핑 전에 꺼진 노트북은 영영 이어진 사람으로 남는다
    this.beatIn(this.pace.pingMs);
    this.stopAsk = this.deps.later(() => this.ask(ASKS), held ? 0 : ASK_MS); // 방금 다시 알린 것들과 한꺼번에 몰리지 않게. 깬 뒤에는 시각이 서 있어 바로 묻는다
    this.update({ link: { at: 'on' }, you, room });
    if (missedGo && room.race) tell(this.hearers, { t: 'go', race: room.race, now });
  }

  private see(room: RoomView): void {
    const { room: before, you } = this.current;
    if (before && you !== null) this.carry.follow(before, room, you);
    this.time.goAt = room.race?.goAt ?? null;
    // 방은 이것을 출발 소식(go)보다 먼저 보낸다: 듣는 쪽이 여기서 바로 판을 세운다
    if (room.phase === 'race' && room.race && room.race.goAt !== before?.race?.goAt) this.newSheets(room.race);
    this.update({ room });
  }

  private relay(bytes: Uint8Array): void {
    const sheets = openNews(bytes) ?? openBook(bytes);
    if (!sheets) return;
    if (this.reader) call(this.reader, sheets);
    else this.mail?.push(sheets);
  }

  /** 새 판: 앞 판을 듣던 쪽을 끊고 새로 모은다(한 판에 한 번). 내가 달리지 않는 판의 것은 모으지 않는다. */
  private newSheets({ goAt, runners }: RaceView, you = this.current.you): void {
    if (goAt === this.sheetsOf) return;
    this.sheetsOf = goAt;
    this.reader = null;
    this.mail = runners.some((r) => r.id === you) ? [] : null;
  }

  private update(change: Partial<RoomState>): void {
    this.current = { ...this.current, ...change };
    for (const fn of this.watchers) call(fn, this.current); // 듣는 쪽이 또 바꿨으면 뒤쪽은 새 상태로 부른다
  }

  // ── 보내는 속도 ──

  /** 열려 있으면 바로 보낸다. 닫히는 중인 소켓은 말없이 버리므로 먼저 본다. */
  private post(msg: ClientMsg): boolean {
    if (this.socket?.readyState !== OPEN) return false;
    this.socket.send(JSON.stringify(msg));
    this.fullAt = Math.max(this.fullAt, this.deps.now()) + TALK_MS;
    return true;
  }

  /** 빈자리가 free개가 될 때까지(ms). 이미 있으면 0 이하. */
  private waitMs(free = 1): number {
    return this.fullAt - this.deps.now() - (TALK_MAX - free) * TALK_MS;
  }

  /** 밀린 것부터 보내고, 그러고도 자리가 있을 때만 보낸다. */
  private postIfRoom(msg: ClientMsg): boolean {
    this.flush();
    return this.waitMs() <= 0 && this.post(msg);
  }

  /** 못 알린 것을 자리가 있는 만큼 보내고, 남으면 자리가 날 때 잇는다. 소켓이 닫히는 중이면 그대로 둔다(다시 이은 뒤에 간다). */
  private flush(): void {
    this.stopFlush?.();
    for (let msg = this.carry.next(); msg; msg = this.carry.next()) {
      const wait = this.waitMs(this.carry.canWait ? PCT_FREE : 1);
      if (wait > 0) {
        this.stopFlush = this.deps.later(() => this.flush(), Math.ceil(wait));
        return;
      }
      if (!this.post(msg)) return;
      this.carry.told(msg);
    }
  }

  // ── 살아 있는지 보기 ──

  private alive(): void {
    this.heardAt = this.deps.now();
    if (this.checking && this.time.held) return; // 자기 전에 받아 둔 것이 이제 들렸을 수 있다: 깬 뒤에 물은 시각의 답이 와야 산 것이다
    this.deadAt = this.heardAt + this.pace.silentMs;
    this.checking = false;
  }

  private beatIn(ms: number): void {
    this.beatAt = this.deps.now() + ms;
    this.stopStep = this.deps.later(() => this.beat(), ms);
  }

  private beat(): void {
    const now = this.deps.now();
    if (now > this.beatAt + LATE_MS && !this.checking) {
      // 이쪽이 멈춰 있었다(잠든 노트북 · 오래 가린 탭): 그동안 조용했던 것은 끊긴 증거가 아니니 한 번 물어본다
      this.check();
    } else if (now >= this.deadAt) return this.lose();
    this.ping();
    this.beatIn(Math.min(this.pace.pingMs, Math.ceil(this.deadAt - now))); // 브라우저는 소수를 버린다: 두면 기한 바로 앞에서 0ms 타이머가 되풀이된다
  }

  private check(): void {
    this.checking = true;
    this.deadAt = this.deps.now() + ANSWER_MS;
  }

  /** 잠들었다 깼는데 내 시계는 그동안 서 있었다(ServerTime이 안다). 다시 잴 때까지 서버 시각이 서 있으므로 바로 묻고, 소켓은 대개 죽었으므로 짧게만 기다린다. */
  private woke(): void {
    const { at } = this.current.link;
    if (at === 'again') return this.retryNow();
    if (at !== 'on') return;
    this.stopStep?.();
    this.check();
    this.beat();
    this.ask(ASKS);
  }

  // ── 서버 시각 ──

  /**
   * 시각을 묻는다: left번은 1초 간격으로, 그 뒤로는 달리는 동안만 30초마다. 대기실에서는 묻지 않는다
   * — 물을 때마다 쉬는 방이 깨어 하루 한도를 쓰는데(핑은 깨우지 않는다), 출발 소식을 듣고 새로 재도 GO까지 넉넉하다.
   * 보낼 자리가 없으면 이번 것은 건너뛴다.
   */
  private ask(left: number): void {
    this.stopAsk?.();
    if (left <= 0 && !this.current.room?.race) return;
    this.postIfRoom({ t: 'time', c: this.deps.now() });
    this.stopAsk = this.deps.later(() => this.ask(left - 1), left > 1 ? ASK_MS : ASK_RACE_MS);
  }
}

// ── 방이 보낸 글 읽기 ──

/**
 * 방이 보낸 글 → 메시지. 모르는 종류(새 방 서버와 옛 탭) · 깨진 글이면 undefined.
 * 우리 서버의 말이라 값은 믿고, 화면이 걸어 들어가는 그릇(줄 목록 · 설정 · 판)이 있는지만 본다: 그릇이 없으면 화면이 던지지만,
 * 이름이나 숫자 하나가 빠진 것은 그 칸만 비어 보인다. 꼴이 정말 바뀌면 전송 규칙의 버전이 올라 들어오지도 못한다.
 */
function readServer(text: string): ServerMsg | undefined {
  const m = parseJson(text);
  return isRecord(m) && isWhole(m) ? (m as unknown as ServerMsg) : undefined;
}

function isWhole(m: Record<string, unknown>): boolean {
  switch (m.t) {
    case 'welcome': return isNum(m.you) && isNum(m.now) && typeof m.resume === 'string' && isRoom(m.room);
    case 'room': return isRoom(m.room);
    case 'go': return isRace(m.race);
    case 'time': return isNum(m.c) && isNum(m.s);
    case 'chat': case 'notice': case 'finish': case 'no': return true;
    default: return false;
  }
}

const isRows = (v: unknown): boolean => Array.isArray(v) && v.every(isRecord);
const isRace = (v: unknown): boolean => isRecord(v) && isRows(v.runners) && Array.isArray(v.ai);
const isRoom = (v: unknown): boolean =>
  isRecord(v) && isRecord(v.config) && isRows(v.seats) && Array.isArray(v.grid) && Array.isArray(v.ai) &&
  (v.race === null || isRace(v.race)) && (v.results === null || isRows(v.results));
