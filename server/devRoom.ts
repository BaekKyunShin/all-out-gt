import { randomInt } from 'node:crypto';
import { STATUS_CODES, type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { readHello } from '../src/online/room/hello';
import { BUDGET, RoomHost, type Arrival, type HostSocket } from '../src/online/room/roomHost';
import type { RoomCore } from '../src/online/room/state';
import { hashResumeToken, isRoomCode, newResumeToken, openTicket } from '../src/online/room/ticket';
import type { RoomServer } from './rooms';

/**
 * 개발·미리보기 서버의 친구 방(설계 4-3): 배포의 Cloudflare 방 서버 대신 같은 운전기(RoomHost)를 이 프로세스에서 돌린다.
 * 바깥에서 보이는 행동이 배포와 같아야 하므로 규칙이나 한도를 여기에 두지 않는다. 다른 것은 하나 — 저장소가 메모리라 서버를 다시 켜면 방이 사라진다.
 * server/devApi.ts가 devEntry.ts를 거쳐 늦게 불러온다. 배포 함수와 브라우저 코드는 가져오지 않는다(ws — server/boundary.test.ts).
 */

interface Options {
  /** 서버가 실제로 듣는 포트. */
  port: number;
  secret: string;
  /** 지연 흉내(환경 변수 ROOM_LAG): `평균,흔들림` ms. 예를 들어 80,30이면 한 방향에 50~110ms가 더 걸린다. */
  lag?: string | undefined;
}

export interface DevRooms {
  /** 처리기(/api/room)가 쓰는 방 서버. */
  server: RoomServer;
  /** /room-ws/ws로 온 업그레이드 하나를 받는다. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>;
  /** 소켓과 타이머를 모두 치운다. */
  close(): void;
}

interface DevRoom { host: RoomHost; socks: Map<HostSocket, WebSocket> }

/** 페이지를 여는 이 컴퓨터의 이름. 127.0.0.1로 연 페이지도 소켓은 localhost로 연다(RoomServer.url). */
const HOSTS = ['localhost', '127.0.0.1'];

export function openDevRooms({ port, secret, lag }: Options): DevRooms {
  const origins = HOSTS.map((host) => `http://${host}:${port}`);
  const delay = readLag(lag);
  const timers = new Timers();
  const wss = new WebSocketServer({ noServer: true });
  /** 저장한 것이 있는 방만 담는다: 만들지 못한 방과 끝난 방은 남지 않는다. */
  const rooms = new Map<string, DevRoom>();

  const newRoom = (code: string): DevRoom => {
    const socks: DevRoom['socks'] = new Map();
    let core: RoomCore | null = null;
    let stopAlarm = (): void => {};
    // 알람에는 끊을 소켓이 따로 없다: 방이 어긋난 것이니 모두 끊어 다시 잇게 한다
    const ring = (): void => guard(() => host.alarm(), () => {
      for (const ws of socks.values()) ws.terminate();
    });
    const host = new RoomHost({
      load: () => core,
      save(next) {
        core = next;
        rooms.set(code, room);
      },
      wipe() {
        core = null;
        stopAlarm();
        rooms.delete(code);
      },
      wake(at) {
        stopAlarm();
        if (at !== null) stopAlarm = timers.later(ring, at - Date.now());
      },
      sockets: () => [...socks.keys()],
      now: () => Date.now(),
      seed: () => randomInt(2 ** 32),
      budget: () => BUDGET.open,
    });
    const room = { host, socks };
    return room;
  };

  /** 받은 소켓을 그 방에 앉힌다. 같은 틱에 듣기 시작해야 뒤따라온 첫 메시지를 잃지 않는다. */
  const seat = (ws: WebSocket, code: string, arrival: Arrival): void => {
    let room: DevRoom;
    const lane = (): Lane => {
      const go = laneOf(delay, timers);
      return (job) => go(() => guard(job, () => ws.terminate())); // 끊으면 close가 와서 방도 안다
    };
    const inward = lane(), outward = lane();
    const sock: HostSocket = {
      attachment: null,
      pingedAt: null, // 자동 응답이 없다: 핑도 글자로 넘겨 운전기가 답한다
      send: (data) => outward(() => ws.send(data)),
      close: (why) => outward(() => ws.close(why)),
    };
    // 들어오는 것도 받는 길의 첫 일이다: 이것만 빠르면 클라이언트가 첫 표본에서 서버 시각을 지연의 절반만큼 틀리게 안다
    inward(() => {
      room = rooms.get(code) ?? newRoom(code);
      room.socks.set(sock, ws);
      room.host.enter(sock, arrival);
    });
    ws.on('message', (data, isBinary) => inward(() => room.host.message(sock, isBinary ? (data as Buffer) : String(data))));
    ws.on('close', () => inward(() => {
      room.socks.delete(sock);
      room.host.closed(sock);
    }));
    ws.on('error', () => {}); // 뒤이어 close가 온다. 듣는 쪽이 없으면 서버가 죽는다
  };

  return {
    server: {
      url: `ws://localhost:${port}/room-ws`,
      secret,
      async peek(raw) {
        const ticket = await openTicket(raw, [secret], Date.now());
        return ticket && (rooms.get(ticket.code)?.host.open ?? false);
      },
    },
    async upgrade(req, socket, head) {
      if (!origins.includes(req.headers.origin ?? '')) return refuse(socket, 403);
      const query = new URLSearchParams(req.url!.split('?')[1]);
      const claim = await claimOf(query, secret);
      if (!claim) return refuse(socket, 400);
      const resume = await newResumeToken();
      // 그사이 서버가 닫혔으면 ws가 503으로 끊는다
      wss.handleUpgrade(req, socket, head, (ws) => seat(ws, claim.code, { pass: claim.pass, hello: readHello(query.get('hello') ?? ''), resume }));
    },
    close() {
      wss.close();
      for (const ws of wss.clients) ws.terminate();
      timers.close();
    },
  };
}

/**
 * 주소가 내민 것과 그 방의 코드. 꼴이 아니면 undefined. 열리지 않는 입장권은 꼴이 틀린 것이 아니다: 여기서 거절하면 브라우저는
 * 인터넷이 끊긴 줄 알고 되풀이하므로, 어느 방도 아닌 곳(빈 코드)에 앉혀 운전기가 까닭을 말하고 닫게 한다.
 */
async function claimOf(query: URLSearchParams, secret: string): Promise<{ code: string; pass: Arrival['pass'] } | undefined> {
  const raw = query.get('ticket');
  if (raw !== null) {
    const pass = await openTicket(raw, [secret], Date.now());
    return { code: pass?.code ?? '', pass };
  }
  const code = query.get('code');
  const hash = await hashResumeToken(query.get('resume') ?? '');
  return isRoomCode(code) && hash !== undefined ? { code, pass: { hash } } : undefined;
}

function refuse(socket: Duplex, status: 400 | 403): void {
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy());
}

/**
 * 방의 일을 하다 던져도 서버(페이지 · /api · 다른 방)는 산다: 스택째 알리고 giveUp으로 소켓을 끊는다. 소켓이 듣는 일 밖으로 새면
 * ws가 그 소켓의 close를 내지 않아 방이 끊긴 것을 모르고, 타이머 밖으로 새면 줄의 뒷일이 멈춘다. 끊긴 소켓의 close에서 또 던지면
 * 더 끊을 것이 없어 한 번 알리고 끝난다.
 */
function guard(job: () => void, giveUp: () => void): void {
  try {
    job();
  } catch (e) {
    console.error('[dev-room] 방이 던졌다:', e);
    giveUp();
  }
}

/** 이 서버가 건 타이머 모두. 닫은 뒤에는 걸지 않는다 — 끊긴 소켓의 뒷일이 알람을 다시 맞춰도 옛 서버가 매달리지 않게. */
class Timers {
  private readonly live = new Set<NodeJS.Timeout>();
  private closed = false;

  /** ms 뒤에 한 번 부른다. 돌려주는 함수를 부르면 그만둔다. */
  later(fn: () => void, ms: number): () => void {
    if (this.closed) return () => {};
    const timer = setTimeout(() => {
      this.live.delete(timer);
      fn();
    }, ms);
    this.live.add(timer);
    return () => {
      clearTimeout(timer);
      this.live.delete(timer);
    };
  }

  close(): void {
    this.closed = true;
    for (const timer of this.live) clearTimeout(timer);
    this.live.clear();
  }
}

interface Lag { mean: number; jitter: number }

function readLag(text = ''): Lag | undefined {
  if (text === '') return undefined;
  const [, mean, jitter] = /^(\d+),(\d+)$/.exec(text) ?? [];
  if (mean === undefined || jitter === undefined) throw new Error(`ROOM_LAG는 평균,흔들림(ms)이다(예: 80,30): ${text}`);
  return { mean: Number(mean), jitter: Number(jitter) };
}

type Lane = (job: () => void) => void;

/**
 * 소켓 한 방향의 길: 맡긴 일을 저마다 늦춰 하되 맡긴 차례를 지킨다(웹소켓에서는 뒤의 것이 앞지르지 못한다). 흉내 내지 않으면 바로 한다.
 * 맡긴 일은 던지지 않아야 한다(guard).
 */
function laneOf(lag: Lag | undefined, timers: Timers): Lane {
  if (!lag) return (job) => job();
  const queue: { at: number; job: () => void }[] = [];
  const run = (): void => {
    for (let next = queue[0]; next; next = queue[0]) {
      const wait = next.at - Date.now();
      if (wait > 0) return void timers.later(run, wait);
      next.job();
      queue.shift();
    }
  };
  return (job) => {
    const at = Date.now() + Math.max(0, lag.mean + (Math.random() * 2 - 1) * lag.jitter);
    if (queue.push({ at, job }) === 1) run();
  };
}
