import { serialize } from 'node:v8';
import { describe, expect, it, vi } from 'vitest';
import type { Hello } from './hello';
import type { AiEntry } from './aiEntry';
import { emptyLog, follow, openLedger } from './ledger';
import { encodePoses, openRelay, relayFrame } from './poseCodec';
import { CLOSE, PING, PONG, ROOM_PROTOCOL } from './protocol';
import type { ClientMsg, ServerMsg } from './protocol';
import { BUDGET, RoomHost } from './roomHost';
import type { Arrival, Budget, Held, HostSocket, RoomPort } from './roomHost';
import { CAR, conn, CONFIG, MIN, ON, raceOf, racing, roomOf, SEC, showing, T0 } from './roomTestKit';
import { EMPTY_MS, IDLE_MS, nextWake } from './state';
import type { Room, RoomCore } from './state';
import type { Ticket } from './ticket';

/** 방 운전기: 가짜 소켓 · 저장소 · 알람으로 본다. 방 규칙 자체는 step · race 시험의 일이다. */

const CODE = '482913';
const HELLO: Hello = { v: ROOM_PROTOCOL, build: '3.1', car: { carId: 'car-a', paint: null, carClass: 'S' }, config: CONFIG, win: 'win-1', again: false };
const GARBAGE = '{"t":"몰라"}';
const TIME: ClientMsg = { t: 'time', c: 5 };
const CHAT: ClientMsg = { t: 'chat', text: '안녕' };
const LAP: ClientMsg = { t: 'lap', laps: 1, distance: 3300 };
const ADD_AI: ClientMsg = { t: 'ai', add: true };
const finish = (ms: number): ClientMsg => ({ t: 'finish', ms, bestLapMs: 60_000 });
const start = (without: number[] = []): ClientMsg => ({ t: 'start', without });
/** 자세 한 묶음. 틱으로 서로 가린다. */
const posesAt = (tick: number): Uint8Array<ArrayBuffer> => encodePoses([{
  tick, distance: tick / 4, flags: 0,
  frame: { x: 1, y: 0, z: 2, yaw: 0, nx: 0, nz: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, speed: 30, brake: false, reverse: false },
}]);

/** 첨부는 실제처럼 굳혀 두고, 읽을 때마다 새 값을 준다. */
class FakeSocket implements HostSocket {
  readonly got: (ServerMsg | string | Uint8Array)[] = [];
  /** 방이 닫은 코드. */
  code: number | null = null;
  /** 보내거나 닫으면 던진다(이미 죽은 소켓). */
  dead = false;
  writes = 0;
  held = 'null';
  /** 자동 응답 핑이 마지막으로 온 시각(모르면 null). */
  ping: () => number | null = () => null;

  constructor(attachment: Held | null = null) {
    this.held = JSON.stringify(attachment);
  }
  get pingedAt(): number | null { return this.ping(); }
  get attachment(): unknown { return JSON.parse(this.held); }
  set attachment(held: Held | null) {
    this.writes++;
    this.held = JSON.stringify(held);
  }
  send(data: string | Uint8Array): void {
    if (this.dead) throw new Error('이미 죽은 소켓');
    expect(this.code).toBeNull(); // 닫은 소켓에는 보내지 않는다
    this.got.push(typeof data !== 'string' ? data.slice() : data.startsWith('{') ? (JSON.parse(data) as ServerMsg) : data);
  }
  close(code: number): void {
    expect(this.held).toBe('null'); // 닫기 전에 첨부를 비운다
    expect(this.code).toBeNull();
    this.code = code;
    if (this.dead) throw new Error('이미 죽은 소켓');
  }

  /** 받은 메시지의 종류(알림 · 거절은 까닭까지). */
  get kinds(): string[] {
    return this.got.map((m) => (typeof m === 'string' ? m : m instanceof Uint8Array ? 'poses' : m.t === 'no' ? `no ${m.why}` : m.t === 'notice' ? `${m.what} ${m.id}` : m.t));
  }
  /** 받은 자세: [순번, 틱]. */
  get poses(): (number | undefined)[][] {
    return this.got.filter((m) => m instanceof Uint8Array).map((m) => openRelay(m)!).map(({ runner, samples }) => [runner, samples[0]?.tick]);
  }
  /** 마지막으로 받은 그 종류의 메시지. */
  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> {
    return this.got.findLast((m) => typeof m === 'object' && 't' in m && m.t === t) as Extract<ServerMsg, { t: T }>;
  }
}

interface Setup {
  /** 저장소와 소켓 첨부에 이미 있는 방(사람 id의 소켓은 rig.sock(id)). */
  room?: Room;
  /** 사건마다 운전기를 버리고 새로 만든다(휴면). */
  evict?: boolean;
  /** 우리가 닫은 소켓이 상대의 답을 기다리며 목록에 남아 있다. */
  linger?: boolean;
}

/** 운전기 하나와 그 둘레(저장소 · 알람 · 소켓 · 시계). */
function rig({ room, evict = false, linger = false }: Setup = {}) {
  let now = T0, serial = 0;
  const box = { stored: room ? JSON.stringify(room.core) : null, alarm: room ? nextWake(room, T0) : null, budget: BUDGET.open as Budget, broken: false };
  /** 쉬지 못하게 켜고 끈 것(차례대로). */
  const ups: boolean[] = [];
  const count = { saves: 0, wipes: 0, wakes: 0, seeds: 0 };
  /** 알람과 저장소에 한 일(차례대로). */
  const log: string[] = [];
  const open = new Set<FakeSocket>();
  const people = new Map<number, FakeSocket>();
  /** 소켓 하나. 따로 정하지 않으면 핑이 끊이지 않는다. */
  const plug = (attachment: Held | null): FakeSocket => {
    const s = new FakeSocket(attachment);
    s.ping = () => now;
    open.add(s);
    return s;
  };
  for (const c of room?.conns ?? []) people.set(c.id, plug({ v: ROOM_PROTOCOL, ...c }));
  const port: RoomPort = {
    load: () => (box.stored === null ? null : (JSON.parse(box.stored) as RoomCore)),
    save(core) {
      if (box.broken) throw new Error('적다가 던졌다');
      count.saves++;
      box.stored = JSON.stringify(core);
      log.push('save');
    },
    wipe() {
      count.wipes++;
      box.stored = null;
      box.alarm = null;
      log.push('wipe');
    },
    wake(at) {
      count.wakes++;
      if (at !== box.alarm) log.push(`wake ${at}`); // 같은 시각으로 다시 맞춘 것은 가리지 않는다
      box.alarm = at;
    },
    // 되살아난 소켓의 차례는 들어온 차례와 다를 수 있다
    sockets: () => [...open].filter((s) => linger || s.code === null).reverse(),
    now: () => now,
    seed: () => 700 + ++count.seeds,
    budget: () => box.budget,
    stayUp: (on) => void ups.push(on),
  };
  let host = new RoomHost(port);
  const on = (): RoomHost => (evict ? (host = new RoomHost(port)) : host);
  const sock = (id: number): FakeSocket => people.get(id)!;
  const come = (id: number, arrival: Partial<Arrival>): FakeSocket => {
    const n = ++serial, s = plug(null);
    on().enter(s, { pass: undefined, hello: HELLO, resume: { token: `token-${n}`, hash: `hash:token-${n}` }, ...arrival });
    if (s.code === null) people.set(id, s);
    return s;
  };
  const ticket = (id: number, more: Partial<Ticket> = {}): Ticket =>
    ({ v: 1, aud: 'room', id, nick: `p${id}`, code: CODE, use: 'join', iat: T0 + serial, exp: T0 + serial + MIN, ...more });

  return {
    box, count, log, ups, sock, come, ticket,
    check: () => on().check(),
    open: () => on().open,
    /** 노트북이 꺼졌다: 이 순간부터 핑이 오지 않는데 끊긴 소식도 없다. */
    hush(id: number): void {
      const at = now;
      sock(id).ping = () => at;
    },
    /** 운전기를 버리고 같은 포트로 새로 만든다. */
    evict(): void { host = new RoomHost(port); },
    /** 입장권으로 들어온다. */
    enter: (id: number, more: Partial<Ticket> = {}, hello: Arrival['hello'] = HELLO) => come(id, { pass: ticket(id, more), hello }),
    /** 마지막으로 받은 토큰으로 다시 잇는다. */
    resume: (id: number) => come(id, { pass: { hash: (JSON.parse(box.stored!) as RoomCore).seats.find((s) => s.id === id)!.resumeHash! } }),
    say: (id: number, ...msgs: (ClientMsg | string)[]) => {
      for (const m of msgs) on().message(sock(id), typeof m === 'string' ? m : JSON.stringify(m));
    },
    poses: (id: number, ...ticks: number[]) => {
      for (const t of ticks) on().message(sock(id), posesAt(t));
    },
    bytes: (id: number, bytes: Uint8Array) => on().message(sock(id), bytes),
    /** 소켓이 닫혔다는 소식이 온다(상대가 끊었든 우리가 닫았든). */
    gone(s: FakeSocket): void {
      if (!linger) open.delete(s); // 쉬던 방이 이 소식으로 깨어날 때 목록에 이미 없는 쪽과 아직 있는 쪽을 모두 본다
      on().closed(s);
      open.delete(s);
    },
    drop(id: number): void { this.gone(sock(id)); },
    alarm: () => on().alarm(),
    /** 시각을 민다. 그사이의 알람은 제때 울린다. */
    pass(ms: number): void {
      const to = now + ms;
      while (box.alarm !== null && box.alarm <= to) {
        now = Math.max(now, box.alarm);
        box.alarm = null;
        on().alarm();
      }
      now = to;
    },
    get core(): RoomCore { return JSON.parse(box.stored!) as RoomCore; },
  };
}
type Rig = ReturnType<typeof rig>;

/** 저장소 · 알람에 아무것도 남지 않았다. */
const untouched = (r: Rig): void => expect([r.box.stored, r.box.alarm, r.log]).toStrictEqual([null, null, []]);
const times = <T>(n: number, v: T): T[] => Array.from({ length: n }, () => v);
/** 1부터 n까지의 틱. */
const ticks = (n: number): number[] => Array.from({ length: n }, (_, k) => k + 1);

describe('들어오기', () => {
  it('방이 없으면 첫 입장권이 첫인사의 설정으로 짓고, 다음 사람은 그 방에 앉는다', () => {
    const r = rig();
    const config = { ...CONFIG, trackId: 'city' };
    const a = r.enter(1, { use: 'create' }, { ...HELLO, config });
    const b = r.enter(2, {}, { ...HELLO, build: '3.2', car: { carId: 'car-b', paint: 5, carClass: 'A' } });
    expect(r.core).toMatchObject({ v: 1, code: CODE, hostId: 1, createdAt: T0, config });
    expect(b.last('welcome')).toMatchObject({ you: 2, resume: 'token-2', now: T0, room: { config, hostId: 1 } });
    expect(b.last('welcome').room.seats[1]).toMatchObject({ id: 2, nick: 'p2', carId: 'car-b', paint: 5, carClass: 'A', build: '3.2' });
    expect(a.kinds).toEqual(['welcome', 'room', 'joined 2']);
    expect(r.core.seats.map((s) => s.resumeHash)).toEqual(['hash:token-1', 'hash:token-2']);
  });

  it('재입장 토큰으로 같은 자리에 다시 잇는다. 이어져 있던 옛 소켓은 밀려난다', () => {
    const r = rig();
    const old = r.enter(1, { use: 'create' });
    const now = r.resume(1);
    expect(old.code).toBe(CLOSE.replaced);
    expect(now.last('welcome')).toMatchObject({ you: 1, resume: 'token-2' });
    expect(r.core.seats).toHaveLength(1);
    // 밀려난 소켓이 늦게 하는 말과 끊긴 소식은 아무 일도 아니다
    const before = { ...r.count };
    r.gone(old);
    expect([now.code, r.count]).toStrictEqual([null, before]);
  });

  it.each<[string, number, (r: Rig) => FakeSocket]>([
    ['전송 규칙의 버전이 다름', CLOSE.version, (r) => r.enter(9, {}, 'version')],
    ['버전이 다르면 틀린 입장권이라도 새로 고침부터', CLOSE.version, (r) => r.come(9, { hello: 'version' })],
    ['읽을 수 없는 첫인사', CLOSE.auth, (r) => r.come(9, { pass: r.ticket(9), hello: undefined })],
    ['믿을 수 없는 입장권', CLOSE.auth, (r) => r.come(9, { pass: undefined })],
    ['살아 있는지 묻는 입장권', CLOSE.auth, (r) => r.enter(9, { use: 'peek' })],
  ])('거절: %s', (_, code, knock) => {
    const empty = rig();
    expect(knock(empty).code).toBe(code);
    untouched(empty);
    const r = rig({ room: roomOf([1, 2]) });
    const { stored } = r.box;
    expect(knock(r).code).toBe(code);
    expect([r.box.stored, r.sock(1).got]).toStrictEqual([stored, []]);
  });

  it('거절: 다른 방의 입장권 · 틀린 토큰 · 이미 쓴 입장권(규칙)', () => {
    const r = rig({ room: roomOf([1, 2]) });
    expect(r.enter(9, { code: '000001' }).code).toBe(CLOSE.auth);
    expect(r.come(9, { pass: { hash: 'hash:none' } }).code).toBe(CLOSE.auth);
    expect(r.enter(2, { iat: 100 }).code).toBe(CLOSE.auth);
    expect(r.count.saves).toBe(0);
  });

  it('첫인사의 창 번호가 규칙까지 간다: 들어온 적 있는 옛 창은 새 창을 밀어내지 못한다', () => {
    const r = rig();
    r.enter(1, { use: 'create' }, { ...HELLO, win: 'A' });
    const fresh = r.enter(1, {}, { ...HELLO, win: 'B' });
    expect(r.enter(1, {}, { ...HELLO, win: 'A', again: true }).code).toBe(CLOSE.replaced);
    expect(fresh.code).toBeNull();
    expect(r.enter(1, {}, { ...HELLO, win: 'B', again: true }).kinds).toEqual(['welcome']);
  });

  it('없는 방에 들어오려 하면 닫고, 저장도 알람도 남기지 않는다', () => {
    const r = rig();
    expect(r.enter(1).code).toBe(CLOSE.missing);
    expect(r.come(1, { pass: { hash: 'hash:token-0' } }).code).toBe(CLOSE.missing);
    untouched(r);
    // 같은 객체에 만들 수 있는 사람이 오면 그때 짓는다
    expect(r.enter(2, { use: 'create' }).kinds).toEqual(['welcome']);
  });

  it('저장된 방의 꼴이 다르면(배포로 바뀜) 없는 방이다', () => {
    const r = rig({ room: { core: { ...roomOf([1]).core, v: 0 as 1 }, conns: [conn(1)] } });
    expect(r.sock(1).code).toBe(CLOSE.retry);
    expect(r.enter(2).code).toBe(CLOSE.missing);
    r.enter(3, { use: 'create' });
    expect(r.core).toMatchObject({ v: 1, hostId: 3 });
  });

  it('여덟이 한꺼번에 다시 이어도 「꽉 참」을 받지 않는다(닫히는 중인 옛 소켓은 1분 넘게 목록에 남는다)', () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8];
    const r = rig({ room: roomOf(ids), linger: true });
    for (let k = 0; k < 2; k++) expect(ids.map((id) => r.resume(id).code)).toEqual(times(8, null));
  });

  it('방이 실제로 있는지 답한다(open): 만들지 못한 방 · 꼴이 다른 방 · 끝난 방은 없는 방이다', () => {
    const r = rig();
    r.enter(1);
    expect(r.open()).toBe(false);
    r.enter(1, { use: 'create' });
    expect(r.open()).toBe(true);
    r.evict();
    expect(r.open()).toBe(true);
    r.drop(1);
    r.pass(EMPTY_MS);
    expect(r.open()).toBe(false);
    const old = { ...roomOf([1]).core, v: 0 as 1 };
    expect(rig({ room: { core: old, conns: [] } }).open()).toBe(false);
  });
});

describe('하루 예산', () => {
  const by = (budget: Budget, setup?: Setup): Rig => {
    const r = rig(setup);
    r.box.budget = budget;
    return r;
  };
  const ready = (): Room => roomOf([1, 2], {}, [conn(1), conn(2, { ready: true })]);

  it.each<[string, Budget, { create: number | null; join: number | null; resume: number | null; race: string }]>([
    ['보통', BUDGET.open, { create: null, join: null, resume: null, race: 'race' }],
    ['새 방 금지', BUDGET.noRooms, { create: CLOSE.budget, join: null, resume: null, race: 'race' }],
    ['새 레이스 금지', BUDGET.noRaces, { create: CLOSE.budget, join: null, resume: null, race: 'lobby' }],
    ['입장 금지', BUDGET.noEntry, { create: CLOSE.budget, join: CLOSE.budget, resume: null, race: 'lobby' }],
  ])('%s', (_, budget, want) => {
    const empty = by(budget);
    expect(empty.enter(1, { use: 'create' }).code).toBe(want.create);
    if (want.create !== null) untouched(empty);
    const r = by(budget, { room: ready() });
    r.say(1, start());
    expect(r.core.phase).toBe(want.race);
    expect(r.sock(1).kinds.includes('no budget')).toBe(want.race === 'lobby');
    expect(r.enter(3).code).toBe(want.join);
    expect(r.resume(2).code).toBe(want.resume);
  });

  it('「새 방 금지」여도 방이 있으면 만든 사람의 입장권(언제나 create)으로 들어온다. 없는 방에 온 손님에게는 없는 방이다', () => {
    expect(by(BUDGET.noRooms, { room: roomOf([1, 2]) }).enter(3, { use: 'create' }).code).toBeNull();
    expect(by(BUDGET.noRooms).enter(3).code).toBe(CLOSE.missing);
    // 꼴이 달라진 방은 없는 방이라, 그 코드로 새로 짓는 것도 새 방이다
    const old = { ...roomOf([1]).core, v: 0 as 1 };
    expect(by(BUDGET.noRooms, { room: { core: old, conns: [] } }).enter(3, { use: 'create' }).code).toBe(CLOSE.budget);
  });

  it('「입장 금지」여도 자리가 있는 사람은 새 입장권으로 돌아온다(새로 고친 사람)', () => {
    const r = by(BUDGET.noEntry, { room: roomOf([1, 2]) });
    r.drop(2);
    expect(r.enter(2).kinds).toEqual(['welcome']);
    expect(r.enter(3).code).toBe(CLOSE.budget);
  });
});

describe('글자 메시지', () => {
  it('검사를 지난 것만 규칙에 닿는다. 읽을 수 없는 글은 조용히 버린다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    r.say(2, GARBAGE, '{', '', '{"t":"chat","text":""}');
    expect([r.sock(1).got, r.sock(2).got]).toStrictEqual([[], []]);
    r.say(2, CHAT);
    expect(r.sock(1).got).toStrictEqual([{ t: 'chat', id: 2, nick: 'p2', text: '안녕' }]);
    expect(r.sock(2).got).toStrictEqual(r.sock(1).got);
  });

  it('출발에는 이 판의 시드를 붙인다(시드는 출발할 때만 뽑는다)', () => {
    const r = rig({ room: roomOf([1, 2], {}, [conn(1), conn(2, { ready: true })]) });
    r.say(1, TIME, CHAT);
    expect(r.count.seeds).toBe(0);
    r.say(1, start());
    expect(r.sock(2).last('go').race).toMatchObject({ seed: 701, goAt: T0 + 7000 });
  });

  it('핑 글자에는 답만 한다(개발용 서버 — 배포에서는 자동 응답이 한다). 통에서 빼지 않는다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    r.say(1, ...times(100, PING));
    expect(r.sock(1).got).toStrictEqual(times(100, PONG));
    expect([r.sock(1).code, r.count.saves, r.log]).toStrictEqual([null, 0, []]);
  });

  it('모두에게 같은 글은 JSON을 한 번만 만든다', () => {
    const r = rig({ room: roomOf([1, 2, 3, 4]) });
    const made = vi.spyOn(JSON, 'stringify');
    r.say(1, ADD_AI);
    r.enter(5);
    const rooms = made.mock.calls.filter(([v]) => (v as ServerMsg | null)?.t === 'room').length;
    made.mockRestore();
    expect([1, 2, 3, 4].map((id) => r.sock(id).kinds.filter((k) => k === 'room').length)).toEqual([2, 2, 2, 2]);
    expect(rooms).toBe(2);
  });
});

describe('자세', () => {
  it('규칙도 저장도 거치지 않고, 앞에 판의 순번을 붙여 보낸 사람을 뺀 나머지에게', () => {
    // 3번은 이번 판에 달리지 않고 대기실에서 기다린다
    const r = rig({ room: racing([1, 2, 3], [2, 1]) });
    r.bytes(1, posesAt(8));
    expect(r.sock(1).got).toStrictEqual([]);
    for (const id of [2, 3]) expect(r.sock(id).got).toStrictEqual([relayFrame(1, posesAt(8))]);
    r.poses(2, 16);
    expect(r.sock(1).poses).toEqual([[0, 16]]);
  });

  it('자세 100개에 저장 0번 · 첨부 쓰기 0번 · 알람 0번', () => {
    const r = rig({ room: racing([1, 2], [1, 2]) });
    for (let k = 1; k <= 100; k++) {
      r.poses(1, k);
      r.pass(100);
    }
    expect(r.sock(2).poses).toHaveLength(100);
    expect([r.log, r.sock(1).writes, r.sock(2).writes]).toStrictEqual([[], 0, 0]);
  });

  it('결승한 뒤의 자세는 넘긴다(차가 결승선에서 사라지지 않게). 멈춘 사람의 것은 버린다', () => {
    const r = rig({ room: racing([1, 2, 3], [1, 2, 3]) });
    r.pass(120_000);
    r.say(1, finish(120_000));
    r.say(2, { t: 'stop', distance: 900 });
    r.poses(1, 8);
    r.poses(2, 9);
    expect(r.sock(3).poses).toEqual([[0, 8]]);
  });

  it.each<[string, Room, Uint8Array]>([
    ['대기실', roomOf([1, 2]), posesAt(8)],
    ['결과 단계', showing([1, 2]), posesAt(8)],
    ['달리지 않는 사람', racing([1, 2, 3], [2, 3]), posesAt(8)],
    ['자세 묶음이 아닌 것', racing([1, 2], [1, 2]), new Uint8Array(200)],
    ['빈 묶음', racing([1, 2], [1, 2]), new Uint8Array(0)],
  ])('넘기지 않는다: %s', (_, room, bytes) => {
    const r = rig({ room });
    r.bytes(1, bytes);
    expect([r.sock(2).got, r.sock(1).code, r.log]).toStrictEqual([[], null, []]);
  });
});

describe('AI의 장부', () => {
  const hit = (tick: number, ai = 0): AiEntry => ({ tick, ai, x: 0.5, z: 0, yaw: 0, vx: 3, vz: 0, yawRate: 0 });
  const withAi = (ids: number[], runners = ids): Room => racing(ids, runners, { ai: [0, 4], race: raceOf(runners, { ai: [0, 4] }) });
  const lines = (s: FakeSocket) => s.got.filter((m) => m instanceof Uint8Array).map((m) => openLedger(m)).filter((l) => l !== undefined);
  const flat = (s: FakeSocket) => lines(s).map(({ at, lines: all }) => [at, all.map((l) => [l.runner, l.tick])]);

  it('적은 줄은 적은 사람까지 모두에게, 자세는 나머지에게만. 저장하지 않는다', () => {
    const r = rig({ room: withAi([1, 2, 3], [2, 1]) });
    r.pass(SEC);
    r.bytes(1, encodePoses([{ ...openRelay(relayFrame(0, posesAt(8)))!.samples[0]! }], [hit(100), hit(100, 1)]));
    for (const id of [1, 2, 3]) expect(flat(r.sock(id))).toEqual([[0, [[1, 100], [1, 100]]]]);
    expect([1, 2, 3].map((id) => r.sock(id).got.length)).toEqual([1, 2, 2]);
    r.bytes(2, encodePoses([], [hit(90)]));
    expect(flat(r.sock(3)).at(-1)).toEqual([2, [[0, 90]]]);
    expect([r.log, r.sock(1).writes]).toStrictEqual([[], 0]);
  });

  it('다시 이은 사람은 환영 바로 뒤에 처음부터 모두 받는다. 비었어도 받는다', () => {
    const r = rig({ room: withAi([1, 2]) });
    expect(r.resume(2).kinds).toEqual(['welcome', 'poses']);
    expect(flat(r.sock(2))).toEqual([[0, []]]);
    r.pass(SEC);
    for (const t of [100, 110]) r.bytes(1, encodePoses([], [hit(t)]));
    expect(flat(r.resume(2))).toEqual([[0, [[0, 100], [0, 110]]]]);
  });

  it('판이 닫히면 더 적지 않지만, 결과를 보러 다시 이은 사람에게는 준다', () => {
    const r = rig({ room: withAi([1, 2]) });
    r.pass(100 * SEC);
    r.bytes(1, encodePoses([], [hit(12_000)]));
    r.say(1, finish(100_000));
    r.say(2, finish(99_000));
    expect(r.core.phase).toBe('results');
    const before = r.sock(2).got.length;
    r.bytes(1, encodePoses([], [hit(12_001)]));
    expect(r.sock(2).got).toHaveLength(before);
    expect(flat(r.resume(2))).toEqual([[0, [[0, 12_000]]]]);
  });

  it('방 객체가 다시 시작해 장부를 잃으면: 달리는 판은 모두 빈 장부에서 다시 시작하고, 닫힌 판은 아무것도 주지 않는다(저마다 본 결과를 지킨다)', () => {
    const r = rig({ room: withAi([1, 2]) });
    r.pass(SEC);
    r.bytes(1, encodePoses([], [hit(100)]));
    r.evict();
    r.bytes(2, encodePoses([], [hit(110)]));
    for (const id of [1, 2]) expect(flat(r.sock(id)).at(-1)).toEqual([0, [[1, 110]]]);
    r.pass(99 * SEC);
    r.say(1, finish(100_000));
    r.say(2, finish(99_000));
    r.evict();
    expect(r.resume(2).kinds).toEqual(['welcome']);
  });

  it('다음 판의 장부는 비어 있다. AI가 없는 판과 대기실에는 장부가 없다', () => {
    const r = rig({ room: withAi([1, 2]) });
    r.pass(SEC);
    r.bytes(1, encodePoses([], [hit(100)]));
    for (const id of [1, 2]) r.say(id, { t: 'stop', distance: 5 });
    r.pass(90 * SEC);
    expect(r.core.phase).toBe('lobby');
    expect(r.resume(1).kinds).toEqual(['welcome']);
    r.say(2, ON);
    r.say(1, start());
    expect(r.core.phase).toBe('race');
    expect(flat(r.resume(1))).toEqual([[0, []]]);
    const none = rig({ room: racing([1, 2], [1, 2]) });
    none.bytes(1, encodePoses([], [hit(1)]));
    expect(none.sock(2).got).toEqual([]);
  });

  it('받지 않은 줄은 적은 사람에게만 바로 알린다: 늦은 줄 · 한도를 넘친 줄', () => {
    const r = rig({ room: withAi([1, 2]) });
    r.pass(10 * SEC);
    r.bytes(1, encodePoses([], [hit(1200), hit(100)]));
    const told = r.sock(1).got.map((m) => openLedger(m as Uint8Array)!);
    expect(told).toHaveLength(2);
    expect(told.reduce(follow, emptyLog())).toMatchObject({ lines: [{ runner: 0, tick: 1200 }], refused: [{ runner: 0, tick: 100, ai: 0 }] });
    expect(flat(r.sock(2))).toEqual([[0, [[0, 1200]]]]);
    for (let k = 0; k < 14; k++) r.bytes(1, encodePoses([], Array.from({ length: 12 }, (_, i) => hit(1100 + k, i % 2))));
    const log = r.sock(1).got.map((m) => openLedger(m as Uint8Array)!).reduce(follow, emptyLog());
    expect([log.lines.length, log.refused.length]).toEqual([149, 1 + 20]); // 늦은 줄도 한도를 하나 썼다
  });

  describe('AI가 달리는 판 동안은 쉬지 않는다(장부는 메모리에만 있다)', () => {
    const lobby = (ai: number[]): Rig => {
      const r = rig({ room: roomOf([1, 2], { ai }) });
      r.say(2, ON);
      r.say(1, start());
      expect(r.core.phase).toBe('race');
      return r;
    };

    it('출발할 때 켜고 판이 끝나면 끈다. AI가 없으면 켜지 않는다', () => {
      const r = lobby([0, 4]);
      expect(r.ups).toEqual([true]);
      r.pass(20 * SEC);
      for (const id of [1, 2]) r.bytes(id, encodePoses([], [hit(1300)]));
      r.say(1, { t: 'stop', distance: 5 });
      expect(r.ups).toEqual([true]);
      r.say(2, { t: 'stop', distance: 5 });
      expect([r.core.phase, r.ups]).toEqual(['results', [true, false]]);
      expect(lobby([]).ups).toEqual([]);
    });

    it('아무도 오지 않는 판이라도 마감이 지나면 끈다', () => {
      const r = lobby([0]);
      r.pass(30 * MIN);
      expect([r.core.phase, r.ups]).toEqual(['lobby', [true, false]]);
    });

    it.each<[string, (r: Rig, id: number) => void]>([
      ['나가면', (r, id) => r.say(id, { t: 'leave' })],
      ['끊기면', (r, id) => r.drop(id)],
    ])('모두 %s 바로 끄고, 한 사람이라도 남았으면 두고, 돌아오면 다시 켠다', (how, go) => {
      const r = lobby([0]);
      r.pass(10 * SEC);
      go(r, 1);
      expect(r.ups).toEqual([true]);
      go(r, 2);
      expect(r.ups).toEqual([true, false]);
      if (how === '끊기면') {
        r.resume(1);
        expect(r.ups).toEqual([true, false, true]);
      }
    });

    it('소식 없이 죽은 연결만 남아도, 때때로 살피는 것(check)이 2분 뒤에 치우고 끈다', () => {
      const r = lobby([0]);
      r.pass(10 * SEC);
      for (const id of [1, 2]) r.hush(id);
      r.pass(MIN);
      r.check();
      expect(r.ups).toEqual([true]);
      r.pass(MIN + SEC);
      r.check();
      expect([r.ups, r.sock(1).code, r.sock(2).code]).toEqual([[true, false], CLOSE.retry, CLOSE.retry]);
    });

    it('마지막 사람들이 끊기는 것을 다루다 던져도, 다음에 살필 때 끈다(그 뒤로는 아무 사건도 오지 않는다)', () => {
      const r = lobby([0]);
      r.box.broken = true;
      for (const id of [1, 2]) expect(() => r.drop(id)).toThrow();
      expect(r.ups).toEqual([true]);
      r.check();
      expect(r.ups).toEqual([true, false]);
      r.check();
      expect(r.ups).toEqual([true, false]);
    });

    it('판 도중에 새로 지어져도(배포 · 재시작) 이어진 사람이 있으면 켠다', () => {
      const r = rig({ room: withAi([1, 2]) });
      expect(r.ups).toEqual([true]);
      expect(rig({ room: { ...withAi([1, 2]), conns: [] } }).ups).toEqual([]);
      expect(rig({ room: racing([1, 2], [1, 2]) }).ups).toEqual([]);
    });
  });

  it('줄은 150개까지 몰아 적을 수 있고 초당 60개씩 찬다. 넘친 줄은 적지 않을 뿐 도배로 세지 않는다', () => {
    const r = rig({ room: withAi([1, 2]) });
    r.pass(2 * SEC);
    for (let k = 0; k < 20; k++) r.bytes(1, encodePoses([], Array.from({ length: 12 }, (_, i) => hit(100 + k, i % 2))));
    const count = (): number => lines(r.sock(2)).reduce((n, l) => n + l.lines.length, 0);
    expect(count()).toBe(150);
    r.pass(SEC);
    for (let k = 0; k < 10; k++) r.bytes(1, encodePoses([], Array.from({ length: 12 }, () => hit(200 + k))));
    expect([count(), r.sock(1).code]).toEqual([210, null]);
  });
});

describe('한도', () => {
  it('정상 사용자의 몰림은 하나도 버리지 않는다: 환영 뒤 다시 보내는 다섯 개 · 시각 묻기 다섯 개 · AI 더하기 연타', () => {
    const r = rig({ room: roomOf([1, 2]) });
    r.say(1, { ...CAR }, { t: 'away', what: 'loading', pct: 10 }, { t: 'visible', on: false }, ON, LAP);
    for (let k = 0; k < 5; k++) {
      r.say(1, TIME);
      r.pass(SEC);
    }
    r.say(1, ...times(7, ADD_AI));
    expect(r.sock(1).kinds.filter((k) => k === 'time')).toHaveLength(5);
    expect(r.core.ai).toEqual([0, 1, 2, 3, 4, 5]);
    expect(r.sock(1).code).toBeNull();
  });

  it('제어 메시지는 20개까지 몰아 보낼 수 있고 초당 1개씩 찬다. 넘친 것은 버린다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    const answers = (): number => r.sock(1).kinds.filter((k) => k === 'time').length;
    r.say(1, ...times(25, TIME));
    expect(answers()).toBe(20);
    r.pass(3 * SEC);
    r.say(1, ...times(5, TIME));
    expect(answers()).toBe(23);
    // 오래 쉬어도 20개까지만 찬다
    r.pass(10 * MIN);
    r.say(1, ...times(25, TIME));
    expect([answers(), r.sock(1).code]).toStrictEqual([43, null]);
  });

  it('서버 시계가 뒤로 맞춰져도 통이 줄지 않는다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    r.say(1, TIME);
    r.pass(-MIN);
    r.say(1, TIME);
    expect(r.sock(1).kinds).toEqual(['time', 'time']);
  });

  it('읽을 수 없는 글과 자세 묶음이 아닌 바이트도 통에서 뺀다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    r.say(1, ...times(10, GARBAGE));
    for (let k = 0; k < 9; k++) r.bytes(1, new Uint8Array(3));
    r.say(1, TIME, TIME);
    expect(r.sock(1).kinds).toEqual(['time']);
  });

  it('자세는 250개까지 몰아 보낼 수 있고 초당 12개씩 찬다', () => {
    const r = rig({ room: racing([1, 2], [1, 2]) });
    r.poses(1, ...ticks(255));
    expect(r.sock(2).poses).toHaveLength(250);
    r.pass(500);
    r.poses(1, ...ticks(15));
    expect([r.sock(2).poses.length, r.sock(1).code]).toStrictEqual([256, null]);
  });

  it('와이파이가 25초 멎었다 풀려 밀린 자세와 결승이 한꺼번에 닿아도, 모두 넘기고 기록이 남는다', () => {
    const r = rig({ room: racing([1, 2, 3], [1, 2, 3]) });
    r.pass(120_000);
    r.poses(1, ...ticks(250));
    r.say(1, finish(120_000));
    expect(r.sock(2).poses).toEqual(ticks(250).map((tick) => [0, tick]));
    expect([r.core.race!.runners[0]!.ms, r.sock(1).code]).toStrictEqual([120_000, null]);
  });

  it('멎은 사이에 판이 끝났어도, 뒤늦게 닿은 자세 때문에 닫히지 않는다', () => {
    const r = rig({ room: showing([1, 2]) });
    r.poses(1, ...ticks(250));
    r.say(1, ON, TIME, CHAT);
    expect(r.sock(1).kinds).toEqual(['time', 'chat']);
    expect([r.sock(2).poses, r.sock(1).code]).toStrictEqual([[], null]);
  });

  it('채팅은 10초에 5개. 넘으면 보낸 사람에게만 알린다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    r.say(2, ...times(6, CHAT));
    expect(r.sock(2).kinds).toEqual([...times(5, 'chat'), 'no chat']);
    expect(r.sock(1).kinds).toEqual(times(5, 'chat'));
    // 2초에 하나씩 찬다
    r.pass(4 * SEC);
    r.say(2, ...times(4, CHAT));
    expect(r.sock(1).kinds).toEqual(times(7, 'chat'));
    r.pass(10 * SEC);
    r.say(2, ...times(6, CHAT));
    expect(r.sock(1).kinds).toEqual(times(12, 'chat'));
    // 제어 메시지의 통이 비어 버린 채팅도 말없이 사라지지 않는다
    r.pass(MIN);
    r.say(2, ...times(20, TIME), CHAT);
    expect(r.sock(2).kinds.at(-1)).toBe('no chat');
  });

  it('판 보고는 자세나 채팅을 쏟아 낸 뒤에도 버리지 않는다', () => {
    const r = rig({ room: racing([1, 2, 3], [1, 2, 3]) });
    r.pass(120_000);
    r.say(1, ...times(25, CHAT));
    for (let k = 0; k < 10; k++) r.bytes(1, new Uint8Array(3));
    r.poses(1, ...ticks(255));
    r.say(1, TIME, LAP, finish(120_000));
    expect(r.sock(1).kinds).not.toContain('time');
    expect(r.core.race!.runners[0]).toMatchObject({ laps: 2, ms: 120_000 });
    expect(r.sock(1).code).toBeNull();
  });

  it('도배로 닫히는 바로 그 순간의 결승도 먼저 세고 닫는다', () => {
    const r = rig({ room: racing([1, 2], [1, 2]) });
    r.pass(120_000);
    r.say(1, ...times(60, TIME), finish(120_000));
    expect(r.core.race!.runners[0]!.ms).toBe(120_000);
    expect(r.sock(1).code).toBe(CLOSE.flood);
  });

  it('나가기는 통이 비어도 받는다(버리면 나간 사람이 30초 동안 「연결 끊김」으로 남는다)', () => {
    for (const before of [25, 60]) { // 넘치는 중 · 도배로 닫히기 바로 앞
      const r = rig({ room: roomOf([1, 2]) });
      r.say(2, ...times(before, TIME), { t: 'leave' });
      expect(r.core.seats.map((s) => s.id)).toEqual([1]);
      expect(r.sock(1).kinds).toEqual(['room', 'left 2']);
    }
  });

  it('통은 소켓이 아니라 사람의 것이다: 다시 잇기와 차 바꾸기를 되풀이해 하루 저장 한도를 태우지 못한다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    for (let round = 0; round < 100 && r.core.banned.length === 0; round++) {
      r.resume(1);
      for (let k = 0; k < 20; k++) r.say(1, { ...CAR, paint: round * 20 + k });
      r.pass(100);
    }
    expect(r.core.banned).toEqual([1]);
    expect(r.count.saves).toBeLessThan(100);
  });

  it('다시 잇기만 되풀이해도 도배다(이을 때마다 저장한다)', () => {
    const r = rig({ room: roomOf([1, 2]) });
    for (let k = 0; k < 60; k++) expect(r.resume(1).code).toBeNull();
    expect(r.resume(1).code).toBe(CLOSE.flood);
  });

  it('와이파이가 흔들려 15초에 세 번 이은 사람도 막히지 않는다: 이을 때마다 다시 보내는 다섯 개 · 시각 묻기 다섯 개', () => {
    const r = rig({ room: roomOf([1, 2]) });
    for (let k = 0; k < 3; k++) {
      const s = r.resume(1);
      r.say(1, { ...CAR, paint: k }, { t: 'away', what: 'loading', pct: k }, { t: 'visible', on: false }, ON, LAP);
      for (let n = 0; n < 5; n++) {
        r.say(1, TIME);
        r.pass(SEC);
      }
      expect(s.kinds.filter((kind) => kind === 'time')).toHaveLength(5);
      expect(r.core.seats[0]!.paint).toBe(k);
    }
  });

  it('버린 것도 초당 하나씩만 잊는다: 30초 쉬었다고 새 통이 되지 않는다', () => {
    const r = rig({ room: roomOf([1]) });
    r.say(1, ...times(60, TIME));
    r.pass(30 * SEC);
    const before = r.sock(1).kinds.filter((k) => k === 'time').length;
    r.say(1, ...times(20, TIME), ...times(31, GARBAGE)); // 버린 것도 30초치만 잊었다
    expect(r.sock(1).kinds.filter((k) => k === 'time').length - before).toBe(20);
    expect(r.sock(1).code).toBe(CLOSE.flood);
  });

  it('판이 끝나는 순간 날아오던 자세 몇 묶음은 아무도 닫지 않고, 다음 말도 막지 않는다', () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8];
    const r = rig({ room: racing(ids, ids) });
    r.pass(120_000);
    for (const id of ids) {
      r.poses(id, 1, 2, 3);
      r.say(id, finish(120_000 + id));
    }
    expect(r.core.phase).toBe('results');
    for (const id of ids) r.poses(id, 4, 5, 6, 7, 8);
    expect(ids.map((id) => r.sock(id).code)).toEqual(times(8, null));
    expect(r.sock(1).poses.every(([, tick]) => tick! <= 3)).toBe(true);
    r.say(2, ON);
    expect(r.sock(1).last('room').room.seats[1]!.ready).toBe(true);
  });

  it('버린 것이 40개를 넘기면 도배로 닫히고, 세 번째에는 그 방에서 차단된다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    for (const round of [1, 2, 3]) {
      r.say(2, ...times(round === 1 ? 60 : 59, GARBAGE)); // 다시 이은 것도 하나로 친다. 닫힌 뒤에는 새 통이다
      expect(r.sock(2).code).toBeNull();
      r.say(2, GARBAGE);
      expect(r.sock(2).code).toBe(CLOSE.flood);
      // 닫은 소켓에서 이미 날아오던 것
      r.say(2, ...times(5, CHAT));
      if (round < 3) expect(r.resume(2).code).toBeNull();
    }
    expect(r.core.banned).toEqual([2]);
    expect(r.enter(2).code).toBe(CLOSE.kicked);
    expect(r.sock(1).kinds).not.toContain('chat');
  });

  it.each([['글', (n: number) => 'x'.repeat(n)], ['바이트', (n: number) => new Uint8Array(n)]] as const)('64KB를 넘으면 한 번에 도배다: %s', (_, big) => {
    const r = rig({ room: roomOf([1, 2]) });
    const send = (n: number) => {
      const data = big(n);
      if (typeof data === 'string') r.say(2, data);
      else r.bytes(2, data);
      return r.sock(2).code;
    };
    expect(send(64 * 1024)).toBeNull();
    for (const round of [1, 2, 3]) {
      expect(send(64 * 1024 + 1)).toBe(CLOSE.flood);
      if (round < 3) expect(r.resume(2).code).toBeNull();
    }
    expect(r.core.banned).toEqual([2]);
    expect(r.sock(1).code).toBeNull();
  });

  it('버린 것도 초당 1개씩 잊는다: 긴 방에서 가끔 넘친 것이 쌓여 닫히지 않게', () => {
    const r = rig({ room: racing([1, 2], [1, 2]) });
    for (let k = 0; k < 10; k++) {
      r.say(1, ...times(30, TIME));
      r.pass(20 * SEC);
    }
    expect(r.sock(1).code).toBeNull();
  });
});

describe('할 일', () => {
  it('저장은 바뀌었을 때만 한 번, 첨부는 바뀐 소켓에만', () => {
    const r = rig({ room: roomOf([1, 2, 3]) });
    r.say(2, ON);
    expect([r.count.saves, ...[1, 2, 3].map((id) => r.sock(id).writes)]).toEqual([0, 0, 1, 0]);
    expect(r.sock(2).attachment).toStrictEqual({ v: ROOM_PROTOCOL, ...conn(2, { ready: true }) });
    r.say(2, CAR);
    expect([r.count.saves, ...[1, 2, 3].map((id) => r.sock(id).writes)]).toEqual([1, 0, 2, 0]);
    r.say(2, CAR, TIME, CHAT);
    expect([r.count.saves, r.sock(2).writes]).toEqual([1, 2]);
  });

  it('저장한 다음에 보낸다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    vi.spyOn(r.sock(1), 'send').mockImplementation(() => void r.log.push('send'));
    r.say(2, CAR);
    expect(r.log).toEqual(['save', 'send']);
  });

  it('이미 죽은 소켓이 던져도 나머지에게는 간다', () => {
    const r = rig({ room: racing([1, 2, 3], [1, 2, 3]) });
    r.sock(1).dead = true;
    r.say(2, CHAT);
    r.poses(2, 8);
    expect(r.sock(3).kinds).toEqual(['chat', 'poses']);
    const dead = r.sock(1);
    expect(r.resume(1).kinds).toEqual(['welcome']);
    expect(dead.code).toBe(CLOSE.replaced);
  });

  it('방이 끝나면 모두 닫고 지운다. 그 뒤로 저장하지 않고, 같은 객체에 새 입장이 오면 새 방이다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    r.pass(30 * MIN);
    expect([r.sock(1).code, r.sock(2).code]).toEqual([CLOSE.idle, CLOSE.idle]);
    expect([r.count.saves, r.count.wipes, r.box.stored, r.box.alarm]).toStrictEqual([0, 1, null, null]);
    r.say(1, CHAT, start());
    r.poses(2, 8);
    r.drop(1);
    r.drop(2);
    r.alarm();
    expect([r.count.saves, r.box.stored]).toStrictEqual([0, null]);
    expect(r.enter(2).code).toBe(CLOSE.missing);
    expect(r.enter(3, { use: 'create' }).last('welcome').room).toMatchObject({ hostId: 3, seats: [{ id: 3 }] });
    expect(r.core.createdAt).toBe(T0 + 30 * MIN);
  });
});

describe('끊김과 알람', () => {
  it('소켓이 닫히면 끊긴 줄로 알리고, 빈 방은 알람으로 끝난다', () => {
    const r = rig({ room: roomOf([1, 2]) });
    const gone = r.sock(2);
    r.drop(2);
    expect(r.sock(1).last('room').room.seats[1]).toMatchObject({ id: 2, lost: true });
    expect(gone.attachment).toBeNull();
    r.drop(1);
    r.pass(EMPTY_MS);
    expect([r.count.wipes, r.box.stored]).toStrictEqual([1, null]);
  });

  it('저장된 방이 없으면 알람은 아무 일도 하지 않는다', () => {
    const r = rig();
    r.alarm();
    untouched(r);
  });
});

describe('죽은 연결', () => {
  const dead = [CLOSE.retry, true], alive = [null, false];
  /** 닫힌 코드와, 다른 사람에게 끊긴 줄로 보이는지. */
  const fate = (r: Rig, id: number) => [r.sock(id).code, r.core.seats.find((s) => s.id === id)!.lostAt !== null];

  it('2분 넘게 핑도 말도 없으면, 다음 사건을 다루기 전에 끊긴 것으로 치고 닫는다', () => {
    const r = rig({ room: roomOf([1, 2, 3]) });
    r.hush(2);
    r.pass(2 * MIN);
    r.say(1, CHAT);
    expect(fate(r, 2)).toEqual(alive);
    r.pass(1);
    r.say(1, CHAT);
    expect([fate(r, 2), fate(r, 3)]).toEqual([dead, alive]);
    expect(r.sock(1).kinds).toEqual(['chat', 'room', 'chat']);
    expect(r.sock(2).kinds).toEqual(['chat']);
    // 살아 있었다면 다시 잇는다
    expect(r.resume(2).last('welcome').you).toBe(2);
  });

  it('노트북이 꺼진 방장이 방을 붙들지 않는다: 알아챈 지 30초 뒤에 자리를 넘긴다', () => {
    const r = rig({ room: roomOf([1, 2, 3]) });
    r.hush(1);
    r.pass(3 * MIN);
    r.say(2, TIME); // 시각 묻기도 사건이다(달리는 동안 가장 자주 오는 말)
    r.pass(30 * SEC);
    expect(r.core).toMatchObject({ hostId: 2, seats: [{ id: 2 }, { id: 3 }] });
  });

  it('죽은 사람은 출발 명단에 들지 않는다', () => {
    const r = rig({ room: roomOf([1, 2, 3], {}, [conn(1), conn(2, { ready: true }), conn(3, { ready: true })]) });
    r.hush(3);
    r.pass(3 * MIN);
    r.say(1, start());
    expect(r.core.race!.runners.map((v) => v.id).sort()).toEqual([1, 2]);
  });

  it.each<[string, (r: Rig) => void]>([
    ['누가 들어옴', (r) => void r.enter(9)],
    ['누가 끊김', (r) => r.drop(3)],
    ['알람', (r) => r.alarm()],
  ])('메시지가 아닌 사건에도 본다: %s', (_, happen) => {
    const r = rig({ room: roomOf([1, 2, 3]) });
    r.hush(2);
    r.pass(3 * MIN);
    happen(r);
    expect([fate(r, 2), fate(r, 1)]).toEqual([dead, alive]);
  });

  it('1분에 한 번만 핑하는 조용한 사람(가린 탭)은 30분 동안 끊기지 않는다', () => {
    for (const evict of [false, true]) {
      const r = rig({ room: roomOf([1, 2]), evict });
      let last = T0;
      r.sock(2).ping = () => last;
      for (let at = 0; at < 30 * MIN; at += SEC) {
        if (at % (61 * SEC) === 0) last = T0 + at; // 가린 탭의 타이머는 조금씩 늦는다
        if (at % (20 * SEC) === 0) r.say(1, CHAT);
        r.pass(SEC);
      }
      expect(fate(r, 2)).toEqual(alive);
    }
  });

  it('핑이 없어도 말이나 자세가 오면 산 것이다', () => {
    const r = rig({ room: racing([1, 2, 3], [1, 2, 3]) });
    for (const id of [1, 2]) r.sock(id).ping = () => null;
    for (let k = 1; k <= 5; k++) {
      r.pass(MIN);
      r.poses(1, k);
      r.say(2, TIME);
    }
    expect([fate(r, 1), fate(r, 2)]).toEqual([alive, alive]);
  });

  it('막 들어와 아직 핑이 없는 소켓은 들어온 때부터 센다', () => {
    const r = rig({ room: roomOf([1]) });
    r.enter(2).ping = () => null;
    r.pass(2 * MIN);
    r.say(1, CHAT);
    expect(fate(r, 2)).toEqual(alive);
    r.pass(1);
    r.say(1, CHAT);
    expect(fate(r, 2)).toEqual(dead);
  });

  it('쉬던 방이 깨면 마지막 핑으로 알아본다. 핑을 모르는 소켓은 깬 때부터 센다', () => {
    const r = rig({ room: roomOf([1, 2, 3]) });
    r.hush(2);
    r.sock(3).ping = () => null;
    r.pass(5 * MIN);
    r.evict();
    r.say(1, CHAT);
    expect([fate(r, 2), fate(r, 3)]).toEqual([dead, alive]);
    r.pass(3 * MIN);
    r.say(1, CHAT);
    expect(fate(r, 3)).toEqual(dead);
  });

  it('자세 길에서는 보지 않는다', () => {
    const r = rig({ room: racing([1, 2, 3], [1, 2, 3]) });
    const asked = vi.fn(() => T0);
    r.sock(3).ping = asked;
    r.pass(3 * MIN);
    r.poses(1, 8);
    expect(asked).not.toHaveBeenCalled();
    r.say(1, TIME);
    expect(fate(r, 3)).toEqual(dead);
  });

  it('판 보고는 죽은 연결을 치우기 전에 센다: 알람이 늦은 판이 방금 닿은 결승보다 먼저 닫히지 않게', () => {
    const r = rig({ room: racing([1, 2, 3], [1, 2, 3]) });
    r.hush(3);
    r.drop(2);
    r.resume(2); // 끊겼다 이은 사람의 이른 기록은 믿는다
    r.pass(119_000);
    r.say(1, finish(119_000));
    r.box.alarm = null; // 마감의 알람이 늦는다
    r.pass(40_000);
    r.say(2, finish(140_000));
    expect(r.core).toMatchObject({ phase: 'results', results: [{ id: 1, ms: 119_000 }, { id: 2, ms: 140_000 }, { id: 3, ms: null }] });
    expect(r.sock(3).code).toBe(CLOSE.retry);
  });
});

describe('휴면', () => {
  it('첨부는 가장 길어도 넉넉히 작다(Cloudflare 한도는 16,384바이트)', () => {
    const r = rig();
    const s = r.enter(Number.MAX_SAFE_INTEGER, { use: 'create' }, { ...HELLO, build: '가'.repeat(24) });
    r.say(Number.MAX_SAFE_INTEGER, { t: 'away', what: 'loading', pct: 100 });
    expect(serialize(s.attachment).length).toBeLessThan(2048);
  });

  it.each<[string, Setup, string | null]>([
    ['목록에 그대로 있다', { linger: true }, null],
    ['목록에 없다', {}, null],
    ['목록에는 있는데 첨부를 잃었다', { linger: true }, 'null'],
  ])('쉬던 방이 끊긴 소식으로 깨어나도 남은 사람에게 알린다. 그 소켓은 %s', (_, setup, held) => {
    const r = rig({ room: roomOf([1, 2]), evict: true, ...setup });
    r.sock(2).held = held ?? r.sock(2).held;
    r.drop(2);
    expect(r.sock(1).kinds).toEqual(['room']);
    expect(r.sock(1).last('room').room.seats[1]).toMatchObject({ id: 2, lost: true });
  });

  it('닫은 소켓이 목록에 남아 있어도 되살아나지 않는다(한 사람에 연결이 둘이 되지 않게)', () => {
    const r = rig({ room: roomOf([1, 2]), linger: true });
    const old = r.sock(2);
    r.resume(2);
    r.evict();
    r.say(1, CHAT);
    expect([old.code, old.kinds]).toStrictEqual([CLOSE.replaced, []]);
    expect(r.sock(2).kinds).toEqual(['welcome', 'chat']);
  });

  it.each([
    ['꼴이 틀린 첨부', { away: '낚시' }],
    ['전송 규칙의 버전이 다른 첨부', { v: ROOM_PROTOCOL - 1 }],
    ['버전이 없는 첨부', { v: undefined }],
  ])('배포를 넘겨 살아남은 소켓도 옛 꼴이면 없는 것으로 보고, 다시 잇게 닫는다(그때 새로 고침을 안내한다): %s', (_, old_) => {
    const r = rig({ room: roomOf([1, 2]) });
    const old = r.sock(2);
    old.held = JSON.stringify({ v: ROOM_PROTOCOL, ...conn(2), ...old_ });
    r.evict();
    expect(old.code).toBe(CLOSE.retry);
    r.say(1, CHAT);
    expect(r.sock(1).last('room').room.seats[1]).toMatchObject({ id: 2, lost: true });
    expect(r.resume(2).last('welcome').you).toBe(2);
  });

  /** 두 판을 달리고, 내보내고 나가고, 방이 끝난 뒤 다시 짓기까지. 한도에 걸리는 일은 없다(계수는 메모리에만 있다). */
  function story(setup: Setup) {
    const r = rig(setup);
    const seen: FakeSocket[] = [];
    const meet = (s: FakeSocket): void => void seen.push(s);
    const drive = (ids: number[], from: number): void => {
      for (let k = 0; k < 6; k++) {
        for (const id of ids) r.poses(id, from + k);
        r.pass(200);
      }
    };
    meet(r.enter(1, { use: 'create' }));
    for (const id of [2, 3, 4]) meet(r.enter(id));
    r.say(1, { t: 'config', config: { ...CONFIG, laps: 1 } }, ADD_AI, ADD_AI);
    r.say(2, CAR, { t: 'away', what: 'garage' }, { t: 'away', what: null }, CHAT, ON, TIME);
    r.say(3, ON);
    r.say(1, start(), start([4]));
    r.pass(8 * SEC);
    drive([1, 2, 3], 10);
    r.drop(3);
    r.pass(4 * SEC);
    meet(r.resume(3));
    drive([1, 2, 3], 30);
    r.pass(60 * SEC);
    r.say(2, finish(70_000));
    drive([1, 2], 50);
    r.say(4, CHAT, ON);
    r.say(1, finish(75_000));
    r.pass(MIN); // 마감 → 결과 → 대기실
    r.say(3, ON);
    r.say(1, start([2]));
    r.pass(20 * SEC);
    r.say(3, { t: 'stop', distance: 300 });
    r.say(1, { t: 'kick', id: 4 });
    drive([1], 70);
    r.say(1, finish(12_000));
    r.pass(20 * SEC);
    meet(r.enter(2)); // 다른 창
    r.say(1, { t: 'leave' });
    r.drop(2);
    r.pass(IDLE_MS + MIN); // 남은 사람이 조용하면 방이 끝난다
    meet(r.enter(4, { use: 'create' }));
    return { heard: seen.map((s) => [s.code, s.attachment, s.got]), kinds: new Set(seen.flatMap((s) => s.kinds)), log: r.log, box: r.box };
  }

  it('사건마다 운전기를 버리고 새로 만들어도 모두가 같은 것을 받고, 저장과 알람도 같다', () => {
    const plain = story({});
    // 이야기가 헛돌지 않았는지
    for (const kind of ['go', 'finish', 'poses', 'time', 'chat', 'no unready', 'kicked 4', 'left 1', 'host 3']) expect(plain.kinds).toContain(kind);
    expect(plain.heard.map(([code]) => code)).toEqual([1000, CLOSE.replaced, null, CLOSE.kicked, CLOSE.idle, null, null]);
    expect(plain.log.filter((l) => l === 'wipe')).toHaveLength(1);
    expect(story({ evict: true })).toStrictEqual(plain);
    expect(story({ evict: true, linger: true })).toStrictEqual(plain);
  });
});

describe('저장 횟수', () => {
  it('8명 2랩 한 판(출발부터 대기실까지)에 30번 미만', () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8];
    const r = rig({ room: roomOf(ids, {}, ids.map((id) => conn(id, { ready: id > 1 }))) });
    r.say(1, start());
    r.pass(7 * SEC);
    for (let k = 1; k <= 600; k++) {
      r.pass(200);
      for (const id of ids) r.poses(id, k);
      if (k === 300) for (const id of ids) r.say(id, LAP, TIME, CHAT);
    }
    for (const id of ids) {
      r.pass(700);
      r.say(id, finish(120_000 + id * 700));
    }
    r.pass(8 * SEC);
    expect(r.core).toMatchObject({ phase: 'lobby', raceNo: 1, lastOrder: ids });
    expect(r.sock(1).poses).toHaveLength(7 * 600);
    expect(r.count.saves).toBeLessThan(30);
  });
});
