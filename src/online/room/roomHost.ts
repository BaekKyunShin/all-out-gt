import { isNum, isRecord } from '../json';
import type { Hello } from './hello';
import { parseClient } from './parse';
import { CLOSE, isReport, PING, PONG, ROOM_PROTOCOL } from './protocol';
import type { ClientMsg, ServerMsg } from './protocol';
import { SheetBook, type Book, type News } from './sheet';
import { encodeBook, encodeNews, openBatch, openBook } from './sheetCodec';
import { newRoom, seatOf, vanished } from './state';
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

/** 소켓에 붙여 두는 값. v = 그 소켓이 들어올 때의 전송 규칙(ROOM_PROTOCOL). */
export type Held = Conn & { v: number };

/** 소켓 하나. 같은 소켓에는 늘 같은 객체를 넘긴다(누구의 말인지 객체로 찾는다). */
export interface HostSocket {
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(code: number): void;
  /**
   * 자동 응답 핑이 마지막으로 온 시각(ms). 모르면 null. message로 온 핑은 운전기가 스스로 안다.
   * 자동 응답을 쓰는 쪽(배포)은 꼭 채운다: 비워 두면 핑만 하는 조용한 사람이 2분마다 끊긴다.
   */
  readonly pingedAt: number | null;
  /** 휴면에서 살아남는 값(처음에는 null). 배포로 꼴이 바뀌었을 수 있어 읽을 때는 낯선 값이다. */
  get attachment(): unknown;
  set attachment(held: Held | null);
}

export interface RoomPort {
  load(): RoomCore | null;
  save(core: RoomCore): void;
  /** 저장소와 알람을 모두 지운다. */
  wipe(): void;
  /** 하나뿐인 알람을 이 시각으로 바꾼다(null = 끈다). */
  wake(at: number | null): void;
  /** 이 방의 소켓 모두. 처음 만들 때만 읽는다 — 닫히는 중인 것이나 아직 앉히지 않은 것이 섞여 있어도 된다. */
  sockets(): readonly HostSocket[];
  now(): number;
  /** 한 판의 무작위 시드(정수). */
  seed(): number;
  budget(): Budget;
  /** 메모리에서 내려가지 않게 하거나(그동안 때때로 host.check를 부른다) 푼다. 달라질 때만 부른다. 쉬는 일이 없는 서버는 비워 둔다. */
  stayUp?(on: boolean): void;
}

/** 재입장: 토큰의 해시(hashResumeToken). 맞는지는 규칙이 본다. */
export interface Rejoin { hash: string }

/** 방금 받은 소켓이 내민 것. */
export interface Arrival {
  /** 확인이 끝난 입장권(openTicket) 또는 재입장. 믿을 수 없는 것이면 undefined. */
  pass: Ticket | Rejoin | undefined;
  /** 첫인사(readHello의 답 그대로). */
  hello: Hello | 'version' | undefined;
  /** 새로 만든 재입장 토큰(newResumeToken). */
  resume: Resume;
}

/**
 * 이만큼 핑도 말도 없으면 죽은 연결이다: 노트북이 꺼지거나 망이 사라지면 끊긴 소식이 오지 않는다. 브라우저는 10초마다(달리는 동안은 4초마다) 핑하지만
 * 가린 탭에서는 1분에 한 번으로 뜸해질 수 있어, 그 두 배를 기다린다.
 */
const DEAD_MS = 2 * 60_000;
/**
 * 이보다 큰 것은 하나만 와도 도배다(글자는 UTF-16 단위로 센다). 우리 클라이언트의 말은 1KB 안이고 조작 묶음도 그보다 작은데, 런타임은 수십 MB짜리도
 * 받아 준다 — 하나씩 버리기만 하면 60개가 쌓일 때까지 방의 메모리와 시간을 쓴다.
 * 바이트가 더 넉넉한 까닭: 방이 다시 시작하면 달리던 PC가 장부를 통째로 준다(여덟 명 · 20분이 줄 상한까지 차면 385KB, 보통 판은 10KB 안).
 */
const HUGE = 64 * 1024, HUGE_BYTES = 512 * 1024;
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
 * 한 사람의 한도. 소켓마다 두면 다시 이을 때마다 새 통이라, 한 사람이 몇 분 만에 모든 방의 하루 저장 한도를 태울 수 있다.
 * 메모리에만 둔다: 첨부에 두면 조작마다 첨부를 쓰게 되고, 휴면은 방 전체가 10초 넘게 조용해야 오므로 그때 통을 새로 채워도
 * 도배에는 도움이 되지 않는다.
 */
class Meter {
  /** 제어 메시지(글자 모두와 조작 묶음이 아닌 바이트). 다시 잇기도 하나로 친다. */
  readonly talk = new Bucket(20, 1);
  readonly chat = new Bucket(5, 0.5);
  /**
   * 키를 바꿀 때마다 곧바로 보내면 초당 20개다(KeySender의 GAP). 와이파이가 멎었다 풀리면 밀린 것이 한꺼번에 닿는다: 클라이언트가 끊긴 것으로 치기까지
   * 12초 × 10개. 넉넉히 두는 까닭: 보내는 쪽만 멎으면 남의 소식은 계속 와서 끊긴 줄 모른다.
   */
  readonly keys = new Bucket(400, 22);
  /** 넘쳐서 버린 것. 이 통까지 비면 도배다. 다시 차므로 긴 방에서 가끔 넘친 것은 쌓이지 않는다. */
  readonly spill = new Bucket(40, 1);
}

/** 이어진 소켓 하나. */
interface Line {
  readonly sock: HostSocket;
  readonly cid: string;
  /** 마지막으로 소식(말 · 조작 · 핑)이 온 것을 안 시각. */
  heardAt: number;
}

export class RoomHost {
  private readonly port: RoomPort;
  /** 지금 방(없으면 null). 이어진 연결은 언제나 lines와 짝이 맞는다. */
  private room: Room | null;
  private readonly lines = new Map<HostSocket, Line>();
  /** 선수 번호 → 한도. */
  private readonly meters = new Map<number, Meter>();
  /** 달리는 판의 조작 장부. */
  private sheets: SheetBook | undefined;
  private up = false;

  /** 저장소와 소켓 첨부만으로 방을 이어받는다(처음이든 휴면 뒤든). */
  constructor(port: RoomPort) {
    this.port = port;
    const saved = port.load();
    const core = saved?.v === 2 && saved.joins > 0 ? saved : null;
    const conns: Conn[] = [];
    for (const sock of port.sockets()) {
      const held = sock.attachment;
      if (held === null) continue; // 이미 닫았거나 아직 앉지 않은 소켓
      const conn = core && readConn(held);
      if (conn) {
        conns.push(conn);
        this.lines.set(sock, { sock, cid: conn.cid, heardAt: sock.pingedAt ?? port.now() });
      } else this.hangUp(sock, CLOSE.retry); // 두면 핑에는 답이 와서, 방이 모르는 채로 이어진 줄 안다
    }
    this.room = core && { core, conns };
    this.keepSheets();
    this.stayUp();
  }

  /** 방이 실제로 있는가. 저장된 것이 있어도 꼴이 다르면(배포로 바뀜) 없는 방이다. */
  get open(): boolean {
    return this.room !== null;
  }

  // ── 사건 ──

  /** 방금 받은 소켓을 앉힌다. 거절도 업그레이드가 아니라 받은 소켓을 닫아서 한다 — 그래야 브라우저가 까닭을 안다. */
  enter(sock: HostSocket, { pass, hello, resume }: Arrival): void {
    if (hello === 'version') return this.hangUp(sock, CLOSE.version);
    if (!hello || pass === undefined) return this.hangUp(sock, CLOSE.auth);
    const refused = this.refusal(pass);
    if (refused !== null) return this.hangUp(sock, refused);
    const { build, car, config, win, again } = hello;
    const now = this.port.now();
    this.sweep(now);
    const cid = this.newCid();
    const line: Line = { sock, cid, heardAt: now };
    this.lines.set(sock, line);
    if ('hash' in pass) this.run({ e: 'resume', cid, hash: pass.hash, build, resume });
    else {
      const { id, nick, code, use, iat } = pass;
      this.run({ e: 'join', cid, id, nick, iat, build, create: use === 'create', car, win, again, resume }, this.room ?? newRoom(code, config, now));
    }
    if (!this.lines.has(sock)) return; // 규칙이 거절했다
    if (this.sheets) post(sock, encodeBook(this.sheets));
    // 이을 때마다 저장한다 → 다시 잇기만 되풀이하는 것도 도배로 센다
    const id = this.idOf(line);
    if (!this.meterOf(id).talk.take(now)) this.overflow(line, id, now);
  }

  /** 소켓이 보낸 것(글자 또는 바이트). */
  message(sock: HostSocket, data: string | Uint8Array): void {
    const line = this.lines.get(sock);
    if (!line) return; // 우리가 닫은 소켓에서 이미 날아오던 것
    const now = this.port.now();
    line.heardAt = now;
    if (data.length > (typeof data === 'string' ? HUGE : HUGE_BYTES)) this.run({ e: 'flood', cid: line.cid });
    else if (typeof data === 'string') this.hear(line, data, now);
    else this.relay(line, data, now);
  }

  /**
   * 소켓이 닫혔다. 우리가 닫은 것이면 할 일이 없다. 쉬던 방이 이 소식으로 깨어났으면 방금 닫힌 소켓이 목록에 없거나 첨부를 잃어
   * 누구였는지 모를 수 있다 → 짝 없는 자리가 있으면 규칙이 돌아보게 한다(그냥 두면 남은 사람은 다음 알람까지, 길면 30분을 모른다).
   */
  closed(sock: HostSocket): void {
    const line = this.lines.get(sock);
    this.forget(sock);
    if (line) this.run({ e: 'drop', cid: line.cid });
    else if (this.room && vanished(this.room).length > 0) this.run({ e: 'wake' });
    this.sweep(this.port.now());
  }

  alarm(): void {
    this.sweep(this.port.now());
    this.run({ e: 'wake' });
  }

  /**
   * 쉬지 않는 동안 때때로: 알람이 듣지 않아도(저장 한도) 죽은 연결만 남은 방은 쉬게 된다.
   * 마지막 연결이 끊기는 것을 다루다 던졌으면 쉬어도 되는지 보지 못했고, 그 뒤로는 아무 사건도 오지 않으므로 여기서 다시 본다.
   */
  check(): void {
    this.sweep(this.port.now());
    this.stayUp();
  }

  /**
   * 죽은 연결을 끊긴 것으로 친다(설계 4-3). 이것 때문에 방을 깨우지는 않고, 사건이 있을 때 함께 본다. 조작 길에서는 부르지 않는다(초당 70번).
   * 살아 있던 소켓이었다면 다시 잇도록 닫는다.
   */
  private sweep(now: number): void {
    for (const line of [...this.lines.values()]) {
      if (now - line.heardAt <= DEAD_MS) continue;
      line.heardAt = line.sock.pingedAt ?? 0;
      if (now - line.heardAt <= DEAD_MS) continue;
      this.hangUp(line.sock, CLOSE.retry);
      this.run({ e: 'drop', cid: line.cid });
    }
  }

  // ── 들어오기 ──

  /** 규칙에 넘기기 전에 거절할 까닭(닫는 코드). 정원 · 쓴 입장권 · 내보낸 사람은 규칙이 본다. */
  private refusal(pass: Ticket | Rejoin): number | null {
    const { room } = this;
    if ('hash' in pass) return room ? null : CLOSE.missing;
    if (pass.use === 'peek' || (room && pass.code !== room.core.code)) return CLOSE.auth;
    const budget = this.port.budget();
    const seated = room !== null && seatOf(room.core, pass.id) !== undefined; // 새로 고친 사람은 언제나 돌아온다
    // 만들 수 없는 손님에게는 예산이 아니라 없는 방이다(규칙이 그렇게 닫는다)
    const making = !this.open && pass.use === 'create';
    return (budget >= BUDGET.noEntry && !seated) || (making && budget >= BUDGET.noRooms) ? CLOSE.budget : null;
  }

  /** 지금 이어진 소켓끼리만 다르면 된다: 닫은 소켓의 사건은 규칙에 닿지 않는다. */
  private newCid(): string {
    const used = new Set([...this.lines.values()].map((l) => l.cid));
    let n = 1;
    while (used.has(`${n}`)) n++;
    return `${n}`;
  }

  // ── 받기 ──

  private hear(line: Line, text: string, now: number): void {
    if (text === PING) return post(line.sock, PONG); // 배포에서는 자동 응답이 답해 여기까지 오지 않는다
    const msg = parseClient(text);
    const id = this.idOf(line);
    const { talk, chat } = this.meterOf(id);
    const over = !talk.take(now) || (msg?.t === 'chat' && !chat.take(now));
    if (over && msg?.t === 'chat') post(line.sock, NO_CHAT);
    if (msg && (!over || mustHear(msg))) this.tell(line.cid, msg, now);
    if (over) this.overflow(line, id, now); // 다룬 뒤에 센다: 이것으로 도배가 되어 닫히더라도 방금 온 결승은 남는다
  }

  /** 규칙에 말을 넘긴다. 출발에는 난수와 예산을 붙인다. */
  private tell(cid: string, msg: ClientMsg, now: number): void {
    // 판 보고만은 먼저 세고 치운다: 끊김도 밀린 단계를 넘기므로, 알람이 늦으면 방금 닿은 결승보다 먼저 판이 닫힌다
    const report = isReport(msg);
    if (!report) this.sweep(now);
    if (msg.t === 'start') this.run({ e: 'start', cid, without: msg.without, seed: this.port.seed(), barred: this.port.budget() >= BUDGET.noRaces });
    else this.run({ e: 'msg', cid, msg });
    if (report) this.sweep(now);
  }

  /** 조작은 규칙도 저장도 거치지 않고 장부에 이어 바로 모두에게. 보낸 사람도 받는다: 어디까지 받았는지 알아야 그 뒤만 다시 싣는다. */
  private relay(line: Line, bytes: Uint8Array, now: number): void {
    const id = this.idOf(line), { keys, talk } = this.meterOf(id);
    // 넘기지 않을 조작도 조작의 통에서 뺀다: 멎은 사이에 판이 끝났으면 밀린 것이 결과 화면에 한꺼번에 닿는다
    const batch = openBatch(bytes);
    if (!(batch ? keys : talk).take(now)) return this.overflow(line, id, now);
    const { sheets } = this, runner = this.runnerOf(id);
    if (runner < 0 || !sheets) return;
    if (batch) return this.share(sheets.take(runner, batch, now));
    const theirs = openBook(bytes);
    if (!theirs) return;
    if (sheets.restore(theirs, now)) this.spread(sheets);
    else if (!sheets.gathering) post(line.sock, encodeBook(sheets)); // 되찾기가 끝난 뒤에 왔다: 이제는 방의 것이 맞다
  }

  private share(news: News | undefined): void {
    if (!news) return;
    const frame = encodeNews(news);
    for (const { sock } of this.lines.values()) post(sock, frame);
  }

  private spread(book: Book): void {
    const frame = encodeBook(book);
    for (const { sock } of this.lines.values()) post(sock, frame);
  }

  /**
   * 사건마다 장부를 방에 맞춘다: 판이 시작되면 새로 펴고(첫 조작이 온 뒤에 펴면 다시 시작한 방으로 안다), 방이 멈춘 것으로 친 사람(포기 · 나감)의 장을 끝내고,
   * 대기실로 돌아오면 치운다. 출발 신호가 지난 판의 장부를 처음 편 것이면 방이 다시 시작한 것이라 이어져 있던 모두에게 묻는다 — 더 아는 PC가 제 장부를 준다.
   * 판이 닫힌 뒤에 잃었으면 만들지 않는다: 저마다 아는 데까지로 끝낸다.
   */
  private keepSheets(): void {
    const { phase, race } = this.room?.core ?? {}, now = this.port.now();
    if (!race || phase === 'lobby') this.sheets = undefined;
    if (!race || phase !== 'race') return;
    if (this.sheets?.goAt !== race.goAt) {
      this.sheets = new SheetBook(race.goAt, race.runners.length, now);
      if (this.sheets.gathering) this.spread(this.sheets);
    }
    race.runners.forEach(({ out }, i) => {
      if (out) this.share(this.sheets!.quit(i, now));
    });
  }

  /**
   * 달리는 판 동안은 쉬지 않는다: 장부가 메모리에만 있다. 조작이 끊임없이 와 어차피 쉬지 못하므로, 더 쓰는 시간은 모두가 조용해진 동안뿐이다.
   */
  private stayUp(): void {
    const { room } = this, up = this.lines.size > 0 && room?.core.phase === 'race';
    if (up !== this.up) this.port.stayUp?.((this.up = up));
  }

  /** 달리는 판에서의 순번(달리지 않거나 멈췄으면 -1). 결승한 사람은 아직 판에 있다 — 차가 결승선에서 사라지지 않게. */
  private runnerOf(id: number): number {
    const { core } = this.room!;
    return core.phase === 'race' ? core.race!.runners.findIndex((r) => r.id === id && !r.out) : -1;
  }

  /** 이어진 소켓이 누구의 것인가. 규칙이 받아들인 연결에서 읽는다. */
  private idOf({ cid }: Line): number {
    return this.room!.conns.find((c) => c.cid === cid)!.id;
  }

  private meterOf(id: number): Meter {
    let meter = this.meters.get(id);
    if (!meter) this.meters.set(id, (meter = new Meter()));
    return meter;
  }

  /** 하나를 버렸다. 너무 많이 버렸으면 규칙에 알린다(닫기와 차단은 규칙이 한다). */
  private overflow({ cid }: Line, id: number, now: number): void {
    if (this.meterOf(id).spill.take(now)) return;
    this.meters.delete(id); // 빈 통으로 돌아오면 첫마디에 또 도배가 된다. 되풀이하는 사람은 규칙이 횟수로 막는다
    this.run({ e: 'flood', cid });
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
    this.keepSheets();
    this.stayUp();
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
const keep = (sock: HostSocket, conn: Conn | null): void => attempt(() => void (sock.attachment = conn && { v: ROOM_PROTOCOL, ...conn }));

/** 이미 죽은 소켓은 던진다. 나머지의 일은 이어 간다(끊긴 소식은 따로 온다). */
function attempt(fn: () => void): void {
  try {
    fn();
  } catch {
    // 죽은 소켓이다
  }
}

/** 넘쳐도 받는 말: 버리면 완주한 사람이 「완주 못 함」이 되고, 나간 사람이 30초 동안 「연결 끊김」으로 남는다(되풀이하면 도배로 닫힌다). */
const mustHear = (msg: ClientMsg): boolean => isReport(msg) || msg.t === 'leave';

/** 첨부에서 되살린 연결. 꼴이 틀리거나 전송 규칙의 버전이 다르면 undefined: 소켓은 배포를 넘겨 살아남으므로, 두면 옛 탭과 새 탭이 서로 다른 꼴로 말한다. */
function readConn(v: unknown): Conn | undefined {
  if (!isRecord(v) || v.v !== ROOM_PROTOCOL) return undefined;
  const { cid, id, build, ready, away, pct, visible } = v;
  if (typeof cid !== 'string' || !isNum(id) || typeof build !== 'string' || typeof ready !== 'boolean' || typeof visible !== 'boolean') return undefined;
  if ((away !== null && away !== 'garage' && away !== 'loading') || (pct !== null && !isNum(pct))) return undefined;
  return { cid, id, build, ready, away, pct, visible };
}
