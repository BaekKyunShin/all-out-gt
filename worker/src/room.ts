import { DurableObject } from 'cloudflare:workers';
import { readAddress } from '../../src/online/room/address';
import { CLOSE, PING, PONG } from '../../src/online/room/protocol';
import { BUDGET, type Held, type HostSocket, RoomHost } from '../../src/online/room/roomHost';
import type { RoomCore } from '../../src/online/room/state';
import { Tally, type TallyState } from './budget';
import { budgetOf, type Env, secretsOf } from './env';

/** 앉히지 못한 손님에게 말할 닫는 코드를 앞단에 돌려주는 머리글. */
export const REFUSED = 'X-Room-Refused';

/** 저장소의 단 한 칸. 셈을 방과 함께 적어 저장 줄을 더 쓰지 않는다. */
interface Kept { core: RoomCore; tally: TallyState }
const KEY = 'room';

/** 오늘 예산의 단계를 모르는 방이 첫 손님을 앉히기 전에 답을 기다리는 시간. */
const ASK_MS = 500;
/** 소켓으로 받은 메시지는 스무 개가 요청 하나다. */
const MESSAGE = 1 / 20;
/** 방을 저장하면 알람도 거의 언제나 함께 바뀐다(한 줄씩). 알람은 저장 뒤에 바뀌어 따로 세면 자는 사이에 잊는다. */
const SAVE_ROWS = 2;
/** 쉬지 않는 동안 죽은 연결을 살피는 주기. */
const CHECK_MS = 30_000;

/**
 * 방 객체(설계 4-3): 방 하나에 하나. RoomHost에 저장소 · 알람 · 소켓을 끼우는 얇은 어댑터이고 규칙은 없다.
 * 조용하면 메모리에서 내려가고 소켓만 남는다(휴면 — 그동안은 사용 시간을 쓰지 않는다). 그래서 메모리에만 있는 것은 언제든 사라져도 되는 것이다.
 * AI의 장부만은 그렇지 않아, AI가 달리는 판 동안은 타이머로 휴면을 막는다(예약된 콜백이 있으면 쉬지 않는다).
 */
export class Room extends DurableObject<Env> {
  readonly tally: Tally;
  readonly host: RoomHost;
  /** 운전기는 누구의 말인지 객체로 찾는다 → 같은 소켓에는 늘 같은 것을 준다. */
  private readonly socks = new WeakMap<WebSocket, Sock>();
  private phase: RoomCore['phase'] | null = null;
  /** 저장이 던졌다: 다시 될 때까지 새로 들이지 않고, 있던 판만 메모리로 끝낸다. */
  private stuck = false;
  /** 휴면을 막는 타이머를 치운다. */
  private rest = (): void => {};

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
    const { storage } = ctx;
    const kept = storage.kv.get<Kept>(KEY);
    this.phase = kept?.core.phase ?? null;
    this.tally = new Tally(kept?.tally);
    this.host = new RoomHost({
      load: () => kept?.core ?? null,
      save: (core) => this.save(core),
      wipe: () => {
        this.tally.spend(0, SAVE_ROWS);
        this.phase = null;
        storage.deleteAll().catch(complain); // 알람도 함께 지워진다(wrangler.jsonc의 compatibility_date)
        void this.report();
      },
      wake: (at) => void this.wake(at),
      sockets: () => ctx.getWebSockets().map((ws) => this.sock(ws)),
      now: () => Date.now(),
      seed: () => crypto.getRandomValues(new Uint32Array(1))[0]!,
      budget: () => (this.stuck ? BUDGET.noEntry : this.tally.budget()),
      stayUp: (on) => {
        this.rest();
        if (!on) return;
        const timer = setInterval(() => this.guard([], () => this.host.check()), CHECK_MS);
        this.rest = () => clearInterval(timer);
      },
    });
  }

  /** 앞단(index.ts)이 거른 손님 하나를 앉힌다. */
  override async fetch(request: Request): Promise<Response> {
    const to = await readAddress(new URL(request.url).searchParams, secretsOf(this.env)!, Date.now());
    if (!to) return new Response(null, { status: 400 });
    this.tally.knock();
    const { pass } = to.arrival;
    // 없는 방을 만들 수도 없는 손님은 예산과 상관없이 「없는 방」이다 → 묻지 않는다
    const seatable = this.host.open || (pass !== undefined && 'use' in pass && pass.use === 'create');
    if (this.tally.due || (seatable && !this.tally.fresh)) {
      const told = this.report();
      if (seatable && !this.tally.heard) await within(told, ASK_MS);
    }
    const { 0: client, 1: server } = new WebSocketPair();
    const sock = new Sock(server, this.ctx, false);
    this.socks.set(server, sock);
    this.guard([server], () => this.host.enter(sock, to.arrival));
    if (sock.refused !== null) return new Response(null, { status: 403, headers: { [REFUSED]: `${sock.refused}` } });
    this.tally.seat();
    return new Response(null, { status: 101, webSocket: client });
  }

  /** 이 방이 아직 있나(앞단의 /peek). 없는 방에 물어도 저장소에 아무것도 쓰지 않는다. */
  alive(): boolean {
    this.tally.knock();
    return this.host.open;
  }

  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): void {
    this.tally.spend(MESSAGE, 0);
    this.guard([ws], () => this.host.message(this.sock(ws), typeof data === 'string' ? data : new Uint8Array(data)));
    if (this.tally.due) void this.report();
  }

  override webSocketClose(ws: WebSocket): void {
    this.tally.spend(MESSAGE, 0);
    this.guard([], () => this.host.closed(this.sock(ws)));
    ws.close(); // 휴면하는 소켓은 닫는 악수에 런타임이 대신 답하지 않는다. 이미 닫힌 것에는 아무 일도 없다
  }

  /** 망이 사라진 소켓. 이때는 닫혔다는 소식이 따로 오지 않는다. */
  override webSocketError(ws: WebSocket, _error: unknown): void {
    this.guard([], () => this.host.closed(this.sock(ws)));
  }

  override alarm(): void {
    this.tally.spend(1, 0);
    // 알람에는 끊을 소켓이 따로 없다: 방이 어긋난 것이니 모두 다시 잇게 한다. 밖으로 던지면 런타임이 여섯 번까지 다시 울린다
    this.guard(this.ctx.getWebSockets(), () => this.host.alarm());
  }

  /**
   * 던지면 바뀐 방이 통째로 버려지므로 여기서 붙잡는다. 출발할 때와 판이 끝날 때 예산에 알린다 — 적기 전에 꺼내야, 자고 일어나 같은 것을 또 알리지 않는다.
   */
  private save(core: RoomCore): void {
    this.tally.spend(0, SAVE_ROWS);
    const turned = (this.phase === 'race') !== (core.phase === 'race');
    this.phase = core.phase;
    if (turned || this.tally.due) void this.report();
    try {
      this.ctx.storage.kv.put<Kept>(KEY, { core, tally: this.tally.state });
      this.stuck = false;
    } catch (e) {
      if (!this.stuck) complain(e);
      this.stuck = true;
    }
  }

  private async wake(at: number | null): Promise<void> {
    const { storage } = this.ctx;
    try {
      await (at === null ? storage.deleteAlarm() : storage.setAlarm(at));
    } catch {
      // 저장 한도가 찼다(까닭은 save가 찍었다). 밀린 판은 다음에 온 말이 넘긴다 — 판이 있는 동안 클라이언트가 30초마다 시각을 묻는다
    }
  }

  /** 쓴 것을 예산에 알리고 단계를 듣는다. 방은 이 답을 기다리지 않는다. 던지지 않는다. */
  private async report(): Promise<void> {
    const used = this.tally.take();
    try {
      this.tally.learn(await budgetOf(this.env).report(used));
    } catch (e) {
      this.tally.giveBack(used);
      complain(e);
    }
  }

  private sock(ws: WebSocket): Sock {
    let sock = this.socks.get(ws);
    if (!sock) this.socks.set(ws, (sock = new Sock(ws, this.ctx, true)));
    return sock;
  }

  /** 방의 일을 하다 던지면 알리고 그 소켓을 다시 잇게 닫는다. 닫힌 소식이 와서 방도 안다. */
  private guard(blamed: readonly WebSocket[], job: () => void): void {
    try {
      job();
    } catch (e) {
      complain(e);
      for (const ws of blamed) this.sock(ws).close(CLOSE.retry);
    }
  }
}

/**
 * 운전기에 끼우는 소켓. 새 손님의 것은 앉을 때(첨부를 받을 때) 비로소 받는다: 방에 한마디도 하지 않은 휴면 소켓은 닫아도 방이 쉴 때까지
 * (10초, 바쁜 방이면 더 오래) 끊기지 않아 브라우저가 까닭을 늦게 안다. 그래서 거절은 코드만 적어 두고 앞단이 닫는다.
 */
class Sock implements HostSocket {
  refused: number | null = null;
  private readonly ws: WebSocket;
  private readonly ctx: DurableObjectState;
  private taken: boolean;

  constructor(ws: WebSocket, ctx: DurableObjectState, taken: boolean) {
    this.ws = ws;
    this.ctx = ctx;
    this.taken = taken;
  }

  send(data: string | Uint8Array<ArrayBuffer>): void {
    this.ws.send(data);
  }
  close(code: number): void {
    if (this.taken) this.ws.close(code);
    else this.refused = code;
  }
  get pingedAt(): number | null {
    return this.ctx.getWebSocketAutoResponseTimestamp(this.ws)?.getTime() ?? null;
  }
  get attachment(): unknown {
    return this.taken ? this.ws.deserializeAttachment() : null;
  }
  set attachment(held: Held | null) {
    if (!this.taken) {
      if (held === null) return;
      this.ctx.acceptWebSocket(this.ws);
      this.taken = true;
    }
    this.ws.serializeAttachment(held);
  }
}

const complain = (e: unknown): void => console.error('[room]', e);

/** 끝나기를 기다리되 ms까지만. */
async function within(job: Promise<void>, ms: number): Promise<void> {
  let stop = (): void => {};
  const late = new Promise<void>((done) => {
    const timer = setTimeout(done, ms);
    stop = () => clearTimeout(timer);
  });
  await Promise.race([job, late]);
  stop();
}
