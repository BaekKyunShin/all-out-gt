import { isNum, isRecord } from '../json';
import type { Hello } from './hello';
import { parseClient } from './parse';
import { isPoseBatch, relayFrame } from './poseCodec';
import { CLOSE, PING, PONG } from './protocol';
import type { ClientMsg, ServerMsg } from './protocol';
import { newRoom } from './state';
import type { Conn, Resume, Room, RoomCore, RoomEvent } from './state';
import { step } from './step';
import type { Ticket } from './ticket';

/**
 * 방 운전기(설계 4-3 · 4-5): 소켓 · 저장소 · 알람과 방 규칙(step) 사이의 얇은 한 겹. Cloudflare 방 객체와 개발용 Node 서버가 같이 쓴다.
 * 방의 규칙은 여기 없다. 누가 한 말인지, 너무 많이 보내지 않는지, 언제 저장하고 누구에게 보내는지만 안다.
 * 모두 동기다: 기다리는 틈에 다른 사건이 끼어들면 낡은 방에 이어 쓰게 된다 → 서명 확인처럼 기다리는 일은 부르는 쪽이 먼저 끝낸다.
 */

/** 하루 예산의 단계. 뒤 단계는 앞 단계를 품는다. */
export const BUDGET = { open: 0, noRooms: 1, noRaces: 2, noEntry: 3 } as const;
export type Budget = (typeof BUDGET)[keyof typeof BUDGET];

/** 소켓 하나. 같은 소켓에는 늘 같은 객체를 넘긴다(누구의 말인지 객체로 찾는다). */
export interface HostSocket {
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(code: number): void;
  /** 휴면에서 살아남는 값(처음에는 null). 배포로 꼴이 바뀌었을 수 있어 읽을 때는 낯선 값이다. */
  get attachment(): unknown;
  set attachment(conn: Conn | null);
}

export interface RoomPort {
  load(): RoomCore | null;
  save(core: RoomCore): void;
  /** 저장소와 알람을 모두 지운다. */
  wipe(): void;
  /** 하나뿐인 알람을 이 시각으로 바꾼다(null = 끈다). */
  wake(at: number | null): void;
  /** 열린 소켓 모두(방금 받은 것까지). */
  sockets(): readonly HostSocket[];
  now(): number;
  /** 한 판의 무작위 시드(정수). */
  seed(): number;
  budget(): Budget;
}

/** 재입장: 주소의 선수 번호와 토큰의 해시(hashResumeToken). 맞는지는 규칙이 본다. */
export interface Rejoin { id: number; hash: string }

/** 방금 받은 소켓이 내민 것. */
export interface Arrival {
  /** 확인이 끝난 입장권(openTicket) 또는 재입장. 믿을 수 없는 것이면 undefined. */
  pass: Ticket | Rejoin | undefined;
  /** 첫인사(readHello의 답 그대로). */
  hello: Hello | 'version' | undefined;
  /** 새로 만든 재입장 토큰(newResumeToken). */
  resume: Resume;
}

/** 방 하나의 소켓 상한(닫히는 중인 것까지). */
const SOCKETS_MAX = 12;
const NO_CHAT = JSON.stringify({ t: 'no', why: 'chat' } satisfies ServerMsg);

/** 통: size개까지 몰아 쓸 수 있고 초당 perSec개씩 찬다. */
class Bucket {
  private readonly size: number;
  private readonly perSec: number;
  private left: number;
  private at = 0;

  constructor(size: number, perSec: number) {
    this.size = size;
    this.perSec = perSec;
    this.left = size;
  }

  /** 하나 쓴다. 비었으면 false. */
  take(now: number): boolean {
    const gained = (Math.max(0, now - this.at) / 1000) * this.perSec; // 서버 시계가 뒤로 맞춰져도 통이 줄지 않게
    this.left = Math.min(this.size, this.left + gained);
    this.at = now;
    if (this.left < 1) return false;
    this.left--;
    return true;
  }
}

/**
 * 이어진 소켓 하나와 그 한도. 계수는 메모리에만 둔다: 첨부에 두면 자세마다 첨부를 쓰게 되고,
 * 휴면은 방 전체가 10초 넘게 조용해야 오므로 그때 통을 새로 채워도 도배에는 도움이 되지 않는다.
 */
interface Line {
  readonly sock: HostSocket;
  readonly cid: string;
  /** 제어 메시지(글자 모두와, 넘기지 않는 자세). */
  readonly talk: Bucket;
  readonly chat: Bucket;
  readonly poses: Bucket;
  /** 넘쳐서 버린 것. 이 통까지 비면 도배다. 다시 차므로 긴 방에서 가끔 넘친 것은 쌓이지 않는다. */
  readonly spill: Bucket;
}
const lineOf = (sock: HostSocket, cid: string): Line =>
  ({ sock, cid, talk: new Bucket(20, 1), chat: new Bucket(5, 0.5), poses: new Bucket(12, 12), spill: new Bucket(40, 1) });

export class RoomHost {
  private readonly port: RoomPort;
  /** 지금 방(없으면 null). 이어진 연결은 언제나 lines와 짝이 맞는다. */
  private room: Room | null;
  private readonly lines = new Map<HostSocket, Line>();

  /** 저장소와 소켓 첨부만으로 방을 이어받는다(처음이든 휴면 뒤든). */
  constructor(port: RoomPort) {
    this.port = port;
    const saved = port.load();
    const core = saved?.v === 1 && saved.joins > 0 ? saved : null;
    const conns: Conn[] = [];
    for (const sock of port.sockets()) {
      const held = sock.attachment;
      if (held === null) continue; // 이미 닫았거나 아직 앉지 않은 소켓
      const conn = core && readConn(held);
      if (conn) {
        conns.push(conn);
        this.lines.set(sock, lineOf(sock, conn.cid));
      } else this.hangUp(sock, CLOSE.retry); // 두면 핑에는 답이 와서, 방이 모르는 채로 이어진 줄 안다
    }
    this.room = core && { core, conns };
  }

  // ── 사건 ──

  /** 방금 받은 소켓을 앉힌다. 거절도 업그레이드가 아니라 받은 소켓을 닫아서 한다 — 그래야 브라우저가 까닭을 안다. */
  enter(sock: HostSocket, { pass, hello, resume }: Arrival): void {
    if (hello === 'version') return this.hangUp(sock, CLOSE.version);
    if (!hello || pass === undefined) return this.hangUp(sock, CLOSE.auth);
    const refused = this.refusal(pass);
    if (refused !== null) return this.hangUp(sock, refused);
    const { build, car, config } = hello;
    const cid = this.newCid();
    this.lines.set(sock, lineOf(sock, cid));
    if ('hash' in pass) return this.run({ e: 'resume', cid, id: pass.id, hash: pass.hash, build, resume });
    const { id, nick, code, use, iat } = pass;
    this.run({ e: 'join', cid, id, nick, iat, build, create: use === 'create', car, resume }, this.room ?? newRoom(code, config, this.port.now()));
  }

  /** 소켓이 보낸 것(글자 또는 바이트). */
  message(sock: HostSocket, data: string | Uint8Array): void {
    const line = this.lines.get(sock);
    if (!line) return; // 우리가 닫은 소켓에서 이미 날아오던 것
    if (typeof data === 'string') this.hear(line, data);
    else this.relay(line, data);
  }

  /**
   * 소켓이 닫혔다. 우리가 닫은 것이면 할 일이 없다. 쉬던 방이 이 소식으로 깨어났으면 방금 닫힌 소켓이 목록에 없거나 첨부를 잃어
   * 누구였는지 모를 수 있다 → 짝 없는 자리가 있으면 규칙이 돌아보게 한다(그냥 두면 남은 사람은 다음 알람까지, 길면 30분을 모른다).
   */
  closed(sock: HostSocket): void {
    const { room } = this;
    const line = this.lines.get(sock);
    this.forget(sock);
    if (line) this.run({ e: 'drop', cid: line.cid });
    else if (room?.core.seats.some((s) => s.lostAt === null && !room.conns.some((c) => c.id === s.id))) this.run({ e: 'wake' });
  }

  alarm(): void {
    this.run({ e: 'wake' });
  }

  // ── 들어오기 ──

  /** 규칙에 넘기기 전에 거절할 까닭(닫는 코드). 정원 · 쓴 입장권 · 내보낸 사람은 규칙이 본다. */
  private refusal(pass: Ticket | Rejoin): number | null {
    if (this.port.sockets().length > SOCKETS_MAX) return CLOSE.full;
    const { room } = this;
    if ('hash' in pass) return room ? null : CLOSE.missing;
    if (pass.use === 'peek' || (room && pass.code !== room.core.code)) return CLOSE.auth;
    const budget = this.port.budget();
    // 만들 수 없는 손님에게는 예산이 아니라 없는 방이다(규칙이 그렇게 닫는다)
    const making = !room && pass.use === 'create';
    return budget >= BUDGET.noEntry || (making && budget >= BUDGET.noRooms) ? CLOSE.budget : null;
  }

  /** 지금 이어진 소켓끼리만 다르면 된다: 닫은 소켓의 사건은 규칙에 닿지 않는다. */
  private newCid(): string {
    const used = new Set([...this.lines.values()].map((l) => l.cid));
    let n = 1;
    while (used.has(`${n}`)) n++;
    return `${n}`;
  }

  // ── 받기 ──

  private hear(line: Line, text: string): void {
    const { sock, cid } = line;
    if (text === PING) return post(sock, PONG); // 배포에서는 자동 응답이 답해 여기까지 오지 않는다
    const msg = parseClient(text);
    const now = this.port.now();
    const chat = msg?.t === 'chat';
    if (!line.talk.take(now) || (chat && !line.chat.take(now))) {
      if (chat) post(sock, NO_CHAT);
      this.overflow(line, now);
      // 판 보고는 넘쳐도 받는다: 채팅이나 자세 때문에 버리면 완주한 사람이 「완주 못 함」이 된다(되풀이하면 도배로 닫힌다)
      if (!isReport(msg)) return;
    }
    if (!msg) return;
    if (msg.t !== 'start') return this.run({ e: 'msg', cid, msg });
    this.run({ e: 'start', cid, without: msg.without, seed: this.port.seed(), barred: this.port.budget() >= BUDGET.noRaces });
  }

  /** 자세는 규칙도 저장도 거치지 않고 바로 나머지에게. 초당 수십 번 불리니 받는 사람마다 하는 일은 보내기뿐이다. */
  private relay(line: Line, bytes: Uint8Array): void {
    const runner = this.runnerOf(line);
    const good = runner >= 0 && isPoseBatch(bytes);
    const now = this.port.now();
    if (!(good ? line.poses : line.talk).take(now)) return this.overflow(line, now);
    if (!good) return;
    const frame = relayFrame(runner, bytes);
    for (const { sock } of this.lines.values()) if (sock !== line.sock) post(sock, frame);
  }

  /** 달리는 판에서의 순번(달리지 않거나 멈췄으면 -1). 결승한 사람은 아직 판에 있다 — 차가 결승선에서 사라지지 않게. */
  private runnerOf({ cid }: Line): number {
    const { core, conns } = this.room!;
    if (core.phase !== 'race') return -1;
    const id = conns.find((c) => c.cid === cid)?.id;
    return core.race!.runners.findIndex((r) => r.id === id && !r.out);
  }

  /** 하나를 버렸다. 너무 많이 버렸으면 규칙에 알린다(닫기와 차단은 규칙이 한다). */
  private overflow({ spill, cid }: Line, now: number): void {
    if (!spill.take(now)) this.run({ e: 'flood', cid });
  }

  // ── 규칙 부르기 ──

  /** 사건 하나를 규칙에 넣고 할 일을 한다: 저장 → 첨부 → 닫기와 보내기 → 알람. 방이 없으면 아무 일도 없다. */
  private run(ev: RoomEvent, room = this.room): void {
    if (!room) return;
    const { port } = this;
    const { room: next, effects } = step(room, ev, port.now());
    if (next.core !== room.core) port.save(next.core);
    this.room = next.core.joins > 0 ? next : null; // 만들지 못한 방은 남기지 않는다
    for (const conn of next.conns) if (!room.conns.includes(conn)) keep(this.sockOf(conn.cid), conn);
    let said: ServerMsg | undefined, text = '';
    for (const x of effects) {
      switch (x.x) {
        case 'close':
          this.hangUp(this.sockOf(x.cid), x.code);
          break;
        case 'send':
          if (x.msg !== said) { // 같은 글이 이어서 여럿에게 간다
            said = x.msg;
            text = JSON.stringify(said);
          }
          if (x.to !== 'all') post(this.sockOf(x.to), text);
          else for (const sock of this.lines.keys()) post(sock, text);
          break;
        case 'wake':
          port.wake(x.at);
          break;
        case 'end':
          this.room = null;
          port.wipe();
      }
    }
  }

  private sockOf(cid: string): HostSocket {
    return [...this.lines.values()].find((l) => l.cid === cid)!.sock; // 규칙은 이어진 소켓과 방금 온 소켓만 부른다
  }

  private hangUp(sock: HostSocket, code: number): void {
    this.forget(sock);
    attempt(() => sock.close(code));
  }

  /** 첨부도 비운다: 닫히는 중인 소켓은 휴면 뒤에도 목록에 남아 있을 수 있어, 되살아나면 한 사람에 연결이 둘이 된다. */
  private forget(sock: HostSocket): void {
    this.lines.delete(sock);
    keep(sock, null);
  }
}

const post = (sock: HostSocket, data: string | Uint8Array<ArrayBuffer>): void => attempt(() => sock.send(data));
const keep = (sock: HostSocket, conn: Conn | null): void => attempt(() => void (sock.attachment = conn));

/** 이미 죽은 소켓은 던진다. 나머지의 일은 이어 간다(끊긴 소식은 따로 온다). */
function attempt(fn: () => void): void {
  try {
    fn();
  } catch {
    // 죽은 소켓이다
  }
}

const isReport = (msg: ClientMsg | undefined): boolean => msg?.t === 'lap' || msg?.t === 'finish' || msg?.t === 'stop';

/** 첨부에서 되살린 연결. 꼴이 틀리면 undefined. */
function readConn(v: unknown): Conn | undefined {
  if (!isRecord(v)) return undefined;
  const { cid, id, build, ready, away, pct, visible } = v;
  if (typeof cid !== 'string' || !isNum(id) || typeof build !== 'string' || typeof ready !== 'boolean' || typeof visible !== 'boolean') return undefined;
  if ((away !== null && away !== 'garage' && away !== 'loading') || (pct !== null && !isNum(pct))) return undefined;
  return { cid, id, build, ready, away, pct, visible };
}
