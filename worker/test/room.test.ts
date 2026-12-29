import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeHello } from '../../src/online/room/hello';
import { CLOSE, PING, PONG, ROOM_PROTOCOL } from '../../src/online/room/protocol';
import { BUDGET } from '../../src/online/room/roomHost';
import { CONFIG, MIN, SEC } from '../../src/online/room/roomTestKit';
import { LINE, type Book, type News } from '../../src/online/room/sheet';
import { encodeBatch } from '../../src/online/room/sheetCodec';
import { newResumeToken } from '../../src/online/room/ticket';
import { Budget, ROOM_LIMIT } from '../src/budget';
import { ask, Guest, HELLO, hello, keysAt, knock, newCode, pass, Player, roomAt, SECRET, setClock, startClock, startRace, ticket, until } from './kit';

/**
 * 배포용 방 서버: 앞단과 방 객체를 배포와 같은 런타임에서, 게임의 클라이언트를 그대로 붙여 본다. 방의 규칙은 step · race 시험의 일이고
 * 여기서는 런타임과 맞닿은 곳(휴면 · 알람 · 저장 · 닫기 · 예산)을 본다.
 */

let code: string;
beforeEach(async () => {
  await startClock();
  code = newCode();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** 방 객체 안을 들여다본다. */
const inRoom = <T>(look: (state: DurableObjectState) => T | Promise<T>): Promise<T> => runInDurableObject(roomAt(code), (_, state) => look(state));
const alarmAt = () => inRoom((state) => state.storage.getAlarm());
/** 알람의 시각까지 시계를 밀고 울린다. */
async function ring(): Promise<void> {
  await pass((await alarmAt())! - Date.now());
  expect(await runDurableObjectAlarm(roomAt(code))).toBe(true);
}
const sleep = () => evictDurableObject(roomAt(code));
/** 달리는 판의 방이 메모리를 잃고 다시 선다. 그동안은 스스로 쉬지 않으니(타이머) 먼저 치운다. */
async function restart(): Promise<void> {
  await runInDurableObject(roomAt(code), (room) => (room as unknown as { rest(): void }).rest());
  await sleep();
}
const peek = async () => (await ask('/peek', { ticket: await ticket(1, code, 'peek') })).status;
/** 저장이 모두 던지게 한다(하루 줄 한도를 다 쓴 것처럼). 부르면 되돌린다. */
const breakStorage = () => inRoom((state) => {
  const full = () => { throw new Error('Exceeded allowed rows written in Durable Objects free tier.'); };
  const spies = [vi.spyOn(state.storage.kv, 'put').mockImplementation(full), vi.spyOn(state.storage, 'setAlarm').mockImplementation(async () => full())];
  return () => spies.forEach((s) => s.mockRestore());
});

describe('들어오기와 중계', () => {
  it('두 사람이 들어와 서로를 보고, 말과 조작이 오간다', async () => {
    const [host, guest] = (await startRace(code)) as [Player, Player];
    expect([host.room.code, host.room.hostId, host.room.config]).toEqual([code, 1, CONFIG]);
    expect(guest.room.seats.map((s) => s.nick)).toEqual(['p1', 'p2']);
    guest.client.send({ t: 'chat', text: '안녕' });
    await until(() => host.news.some((n) => n.t === 'chat' && n.text === '안녕'));
    await pass(100);
    expect(host.client.sendKeys(keysAt(0, 12))).toBe(true);
    await until(() => [host, guest].every((p) => p.sheets.length > 0)); // 보낸 사람도 돌려받는다
    for (const p of [host, guest]) {
      const news = p.sheets[0] as News;
      expect([p.room.race!.runners[news.runner]!.id, news.from, news.cov, news.late, news.lines]).toEqual([1, 0, 12, false, [{ tick: 0, kind: LINE.keys, value: 1 }]]);
    }
  });

  it('다시 이은 사람은 장부를 처음부터 받고, 방이 다시 시작하면 달리던 사람의 장부로 되찾는다', async () => {
    const [host, guest] = (await startRace(code)) as [Player, Player];
    const bookOf = (p: Player): Book | undefined => p.sheets.findLast((s) => 'sheets' in s) as Book | undefined;
    await pass(100);
    host.client.sendKeys(keysAt(0, 12));
    await until(() => guest.sheets.length > 0);
    guest.vanish();
    await host.see((r) => r.seats[1]!.lost);
    await pass(2 * SEC);
    await until(() => bookOf(guest) !== undefined);
    const book = structuredClone(bookOf(guest)!), runner = host.room.race!.runners.findIndex((r) => r.id === 1);
    expect(book).toMatchObject({ seq: 1, gathering: false });
    expect(book.sheets[runner]).toEqual({ cov: 12, assists: 0, lines: [{ tick: 0, kind: LINE.keys, value: 1 }], spans: [] });

    await restart();
    host.client.sendKeys(keysAt(12, 240)); // 방을 깨운다
    await until(() => bookOf(host) !== undefined);
    expect(bookOf(host)).toMatchObject({ seq: 0, gathering: true });
    guest.client.sendBook(book);
    await until(() => [host, guest].every((p) => bookOf(p)!.seq === 1));
    for (const p of [host, guest]) expect(bookOf(p)!.sheets).toEqual(book.sheets);
  });

  it('끊긴 사람은 재입장 토큰으로 제자리에 돌아온다', async () => {
    const host = await Player.sit(1, code, 'create'), guest = await Player.sit(2, code);
    guest.vanish();
    await host.see((r) => r.seats[1]!.lost);
    expect(guest.link).toBe('again');
    await pass(2 * SEC);
    await host.see((r) => !r.seats[1]!.lost);
    await until(() => guest.link === 'on');
    expect(guest.room.seats.map((s) => s.id)).toEqual([1, 2]);
  });

  it('같은 사람이 다른 창에서 들어오면 먼저 창은 까닭을 듣고 닫힌다', async () => {
    const old = await Player.sit(1, code, 'create');
    await Guest.enter(1, code, 'join', { win: 'other' });
    await until(() => old.link === 'replaced');
  });

  it('핑의 답은 방을 깨우지 않고 온다', async () => {
    const guest = await Guest.enter(1, code, 'create');
    await sleep();
    guest.ws.send(PING);
    await until(() => guest.got.includes(PONG));
    await expect(sleep()).rejects.toThrow(); // 아직 자고 있다
  });

  it('핑만 하는 조용한 사람은 남고, 2분 넘게 소식이 없는 사람은 다시 잇게 닫힌다', async () => {
    const host = await Guest.enter(1, code, 'create'), quiet = await Guest.enter(2, code), dead = await Guest.enter(3, code);
    await pass(3 * MIN);
    quiet.ws.send(PING);
    await until(() => quiet.got.includes(PONG));
    host.say({ t: 'chat', text: '다들 있어?' });
    expect(await dead.gone()).toBe(CLOSE.retry);
    expect((await quiet.hear('chat')).text).toBe('다들 있어?');
  });
});

describe('휴면', () => {
  it('자고 일어나도 같은 자리와 단계다', async () => {
    const [host, guest] = (await startRace(code)) as [Player, Player];
    const before = host.room.race;
    await pass(SEC);
    await restart();
    expect(host.client.sendKeys(keysAt(0, 12))).toBe(true); // 다시 시작한 방은 장부를 잃었다: 되찾기를 먼저 청한다
    await until(() => guest.sheets.length > 0);
    expect(guest.sheets[0]).toMatchObject({ seq: 0, gathering: true });
    guest.client.send({ t: 'chat', text: '아직 달린다' });
    await until(() => host.news.some((n) => n.t === 'chat'));
    expect(host.room).toMatchObject({ phase: 'race', raceNo: 1, race: before });
    expect([host.link, guest.link]).toEqual(['on', 'on']);
  });

  it('달리는 판 동안은 쉬지 못하게 타이머를 두고, 판이 끝나면 치운다(조작 장부는 메모리에만 있다)', async () => {
    const on = vi.spyOn(globalThis, 'setInterval'), off = vi.spyOn(globalThis, 'clearInterval');
    await Player.sit(1, code, 'create');
    expect(on).not.toHaveBeenCalled();
    code = newCode();
    const [host, guest] = (await startRace(code)) as [Player, Player];
    expect(on).toHaveBeenCalledOnce();
    const [[tick], { value: timer }] = [on.mock.calls[0]!, on.mock.results[0]!];
    await runInDurableObject(roomAt(code), (room) => {
      const check = vi.spyOn(room.host, 'check');
      (tick as () => void)(); // 때가 되면 죽은 연결을 살핀다
      expect(check).toHaveBeenCalledOnce();
    });
    await pass(20 * SEC);
    host.client.send({ t: 'stop', distance: 5 });
    await guest.see((r) => r.race!.runners.some((x) => x.out));
    expect(off).not.toHaveBeenCalledWith(timer);
    guest.client.send({ t: 'stop', distance: 5 });
    await host.see((r) => r.phase === 'results');
    expect([on.mock.calls.length, off.mock.calls.some(([t]) => t === timer)]).toEqual([1, true]);
  });

  it('준비한 것도 남는다', async () => {
    const host = await Player.sit(1, code, 'create'), guest = await Player.sit(2, code);
    guest.client.send({ t: 'ready', on: true });
    await host.see((r) => r.seats[1]!.ready);
    await sleep();
    host.client.send({ t: 'ai', add: true });
    await host.see((r) => r.ai.length === 1);
    expect(host.room.seats.map((s) => [s.id, s.ready, s.lost])).toEqual([[1, false, false], [2, true, false]]);
  });

  it('쉬는 중에 한 명이 닫히면 남은 사람이 바로 안다', async () => {
    const host = await Player.sit(1, code, 'create'), guest = await Player.sit(2, code);
    await sleep();
    guest.vanish();
    await host.see((r) => r.seats[1]!.lost);
    await sleep(); // 닫힌 소켓이 목록에 남아 되살아나지 않는다
    host.client.send({ t: 'ai', add: true });
    await host.see((r) => r.ai.length === 1);
    expect(host.room.seats.map((s) => s.lost)).toEqual([false, true]);
  });

  it('손님이 닫으면 닫는 악수가 끝난다', async () => {
    const guest = await Guest.enter(1, code, 'create');
    await sleep();
    guest.ws.close();
    expect(await guest.gone()).toBe(1005);
  });

  it('소켓이 오류로 죽어도 끊긴 것을 안다', async () => {
    const host = await Player.sit(1, code, 'create');
    await Player.sit(2, code);
    await runInDurableObject(roomAt(code), (room, state) => {
      const second = state.getWebSockets().find((ws) => (ws.deserializeAttachment() as { id: number }).id === 2)!;
      room.webSocketError(second, new Error('망이 사라졌다'));
    });
    await host.see((r) => r.seats[1]!.lost);
  });
});

describe('알람', () => {
  it('마감이 지나면 판을 닫고, 결과를 보인 뒤 대기실로 돌아온다', async () => {
    const [host, guest] = (await startRace(code)) as [Player, Player];
    await pass(80 * SEC);
    host.client.send({ t: 'finish', ms: 80_000, bestLapMs: 39_000 });
    await until(() => guest.room.race!.deadlineMs !== null);
    await restart(); // 알람이 방을 깨운다
    await ring();
    await guest.see((r) => r.phase === 'results');
    expect(guest.room.results!.map((r) => [r.id, r.rank, r.ms])).toEqual([[1, 1, 80_000], [2, 2, null]]);
    await ring();
    await until(() => host.phase === 'lobby' && guest.phase === 'lobby');
    expect(host.room.seats.map((s) => s.wins)).toEqual([1, 0]);
  });

  it('알람에서 던지면 모두 다시 잇게 닫고, 되풀이해 울리지 않는다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const guest = await Guest.enter(1, code, 'create');
    await runInDurableObject(roomAt(code), (room) => {
      vi.spyOn(room.host, 'alarm').mockImplementationOnce(() => { throw new Error('버그'); });
    });
    await ring();
    expect(await guest.gone()).toBe(CLOSE.retry);
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('끝난 방', () => {
  it('/peek은 방이 실제로 있는지 답하고, 묻는 것으로 방이 생기지 않는다', async () => {
    expect(await peek()).toBe(410);
    expect(await inRoom((state) => [...state.storage.kv.list()])).toEqual([]);
    const host = await Guest.enter(1, code, 'create');
    expect(await peek()).toBe(200);
    host.say({ t: 'leave' });
    await pass(11 * MIN);
    if (await alarmAt()) await ring();
    expect(await peek()).toBe(410);
    expect(await inRoom((state) => [...state.storage.kv.list()])).toEqual([]);
    expect(await alarmAt()).toBeNull();
    await sleep();
    expect(await peek()).toBe(410);
    expect(await (await Guest.dial({ ticket: await ticket(2, code) })).gone()).toBe(CLOSE.missing);
    expect(await peek()).toBe(410);
  });
});

describe('거절', () => {
  it('까닭을 알려야 하는 것은 소켓을 받은 뒤 코드로 닫는다', async () => {
    const why = async (query: Record<string, string>) => (await Guest.dial(query)).gone();
    const forged = await ticket(1, code, 'create', {}, 'x'.repeat(32));
    const old = writeHello({ ...HELLO, v: ROOM_PROTOCOL + 1 });
    const now = Date.now();
    const token = (secret = SECRET, room = code) => newResumeToken(room, secret).then((made) => made.token);
    expect(await why({ ticket: forged })).toBe(CLOSE.auth);
    expect(await why({ ticket: forged, hello: old })).toBe(CLOSE.version);
    expect(await why({ ticket: await ticket(1, code, 'create', { iat: now - 2 * MIN, exp: now - MIN }) })).toBe(CLOSE.auth);
    expect(await why({ ticket: await ticket(1, code, 'create'), hello: old })).toBe(CLOSE.version);
    expect(await why({ ticket: await ticket(1, code, 'create'), hello: '{}' })).toBe(CLOSE.auth);
    expect(await why({ ticket: await ticket(1, code, 'peek') })).toBe(CLOSE.auth);
    for (const resume of ['A'.repeat(43), await token('x'.repeat(32)), await token(SECRET, newCode())]) expect(await why({ code, resume })).toBe(CLOSE.auth);
    await expect(sleep()).rejects.toThrow(); // 여기까지는 방 객체를 깨우지 않았다
    expect(await why({ ticket: await ticket(1, code) })).toBe(CLOSE.missing);
    expect(await why({ code, resume: await token() })).toBe(CLOSE.missing);
    expect(await peek()).toBe(410);
    await Guest.enter(1, code, 'create');
    expect(await why({ code, resume: await token() })).toBe(CLOSE.auth); // 우리가 만들었지만 이 방이 모르는 토큰: 지어낸 것과 같은 답이다
  });

  it('방이 거절한 소켓은 방 객체가 받지 않고 앞단이 닫는다(받자마자 닫은 휴면 소켓은 10초 뒤에야 끊긴다)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const taken = await inRoom((state) => vi.spyOn(Object.getPrototypeOf(state) as DurableObjectState, 'acceptWebSocket'));
    const why = async (query: Record<string, string>) => (await Guest.dial(query)).gone();
    expect(await why({ ticket: await ticket(1, code) })).toBe(CLOSE.missing);
    expect(taken).not.toHaveBeenCalled();
    for (let id = 1; id <= 8; id++) await Guest.enter(id, code, id === 1 ? 'create' : 'join');
    expect(taken).toHaveBeenCalledTimes(8);
    expect(await why({ ticket: await ticket(9, code) })).toBe(CLOSE.full);
    await runInDurableObject(roomAt(code), (room) => {
      vi.spyOn(room.host, 'enter').mockImplementationOnce(() => { throw new Error('버그'); });
    });
    expect(await why({ ticket: await ticket(8, code) })).toBe(CLOSE.retry);
    expect(taken).toHaveBeenCalledTimes(8);
    expect(log).toHaveBeenCalledOnce();
  });

  it('꼴이 아닌 주소는 업그레이드 전에 400', async () => {
    expect((await knock({ code, resume: 'x', hello })).status).toBe(400);
    expect((await knock({ hello })).status).toBe(400);
    expect((await ask('/ws', { hello }, { Origin: 'https://game.example' })).status).toBe(426);
  });

  it('허용한 출처만 받는다 — 다른 출처와 출처 없음은 403', async () => {
    const query = { ticket: await ticket(1, code, 'create'), hello };
    for (const origin of ['https://evil.example', 'http://game.example', 'https://game.example:444', 'https://game.example.evil.example', 'null', '', null]) {
      expect((await knock(query, origin)).status, String(origin)).toBe(403);
    }
    const res = await knock(query, 'http://localhost:5173');
    expect(res.status).toBe(101);
    res.webSocket!.accept();
  });

  it('/peek은 peek 입장권만 받는다(출처는 보지 않는다 — 게임 서버가 부른다)', async () => {
    for (const bad of ['', 'x', await ticket(1, code, 'peek', {}, 'x'.repeat(32)), await ticket(1, code), await ticket(1, code, 'create')]) {
      expect((await ask('/peek', { ticket: bad })).status, bad).toBe(401);
    }
    expect((await ask('/peek')).status).toBe(401);
    expect(await peek()).toBe(410);
  });

  it('그 밖의 길은 404', async () => {
    for (const path of ['/', '/ws/', '/where', '/robots.txt']) expect((await ask(path)).status, path).toBe(404);
  });
});

describe('규약을 어긴 소켓', () => {
  it('못 읽는 글과 바이트는 버리고, 되풀이하면 도배로 닫는다', async () => {
    const host = await Guest.enter(1, code, 'create'), guest = await Guest.enter(2, code);
    for (const junk of ['', '{', 'null', '{"t":"모름"}', 'x'.repeat(5000)]) guest.ws.send(junk);
    guest.ws.send(new Uint8Array([9, 9, 9]));
    guest.say({ t: 'chat', text: '그래도 있다' });
    expect((await host.hear('chat')).text).toBe('그래도 있다');
    for (let k = 0; k < 80; k++) guest.ws.send('{');
    expect(await guest.gone()).toBe(CLOSE.flood);
  });

  it('아주 큰 글은 한 번에 도배로 닫는다', async () => {
    const host = await Guest.enter(1, code, 'create'), guest = await Guest.enter(2, code);
    guest.ws.send('x'.repeat(1024 * 1024));
    expect(await guest.gone()).toBe(CLOSE.flood);
    await host.hear('room', ({ room }) => room.seats[1]!.lost);
  });

  it('방이 던져도 그 사람만 다시 잇게 닫힌다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const host = await Guest.enter(1, code, 'create'), guest = await Guest.enter(2, code);
    await runInDurableObject(roomAt(code), (room) => {
      vi.spyOn(room.host, 'message').mockImplementationOnce(() => { throw new Error('버그'); });
    });
    guest.say({ t: 'chat', text: '?' });
    expect(await guest.gone()).toBe(CLOSE.retry);
    await host.hear('room', ({ room }) => room.seats[1]!.lost);
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('저장이 던질 때', () => {
  it('달리던 판은 메모리로 끝까지 가고, 새로 들어오지는 못한다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const [host, guest] = (await startRace(code)) as [Player, Player];
    const mend = await breakStorage();
    await pass(80 * SEC);
    host.client.send({ t: 'finish', ms: 80_000, bestLapMs: 39_000 });
    await until(() => guest.news.some((n) => n.t === 'finish'));
    expect(await (await Guest.dial({ ticket: await ticket(3, code) })).gone()).toBe(CLOSE.budget);
    // 알람도 맞추지 못한다 → 클라이언트가 판이 있는 동안 30초마다 묻는 시각이 밀린 판을 닫고, 대기실로 넘긴다
    await pass(55 * SEC); // 마감(1등 + 두 바퀴라 50초) + 늦은 보고를 기다리는 5초
    let late = 0;
    for (; host.phase === 'race' && late < 60; late += 5) await pass(5 * SEC);
    expect([host.phase, late <= 30]).toEqual(['results', true]);
    expect(host.room.results!.map((r) => [r.id, r.ms])).toEqual([[1, 80_000], [2, null]]);
    await pass(31 * SEC);
    await until(() => host.phase === 'lobby');
    expect([host.link, guest.link]).toEqual(['on', 'on']);
    expect(log).toHaveBeenCalledOnce();
    mend(); // 한도가 풀렸다 → 다시 저장되고 다시 들어온다
    host.client.send({ t: 'ai', add: true });
    await host.see((r) => r.ai.length === 1);
    await Player.sit(3, code);
  });
});

describe('예산', () => {
  const setStage = (stage: number) => vi.spyOn(env.BUDGET, 'getByName').mockReturnValue({ report: async () => stage, stage: async () => stage } as never);

  it('새 방 금지: 없는 방은 만들지 못하고, 있는 방에는 들어간다', async () => {
    const host = await Player.sit(1, code, 'create');
    setStage(BUDGET.noRooms);
    await Player.sit(2, code);
    const open = code;
    code = newCode();
    expect(await (await Guest.dial({ ticket: await ticket(3, code, 'create') })).gone()).toBe(CLOSE.budget);
    expect(await peek()).toBe(410);
    code = open;
    await host.see((r) => r.seats.length === 2);
  });

  it('새 레이스 금지: 들어올 수는 있어도 출발하지 못한다', async () => {
    const host = await Player.sit(1, code, 'create');
    setStage(BUDGET.noRaces);
    await pass(MIN); // 들은 지 1분이 지나야 다음 입장 때 다시 묻는다
    const guest = await Player.sit(2, code);
    guest.client.send({ t: 'ready', on: true });
    await host.see((r) => r.seats[1]!.ready);
    host.client.send({ t: 'start', without: [] });
    await until(() => host.news.some((n) => n.t === 'no' && n.why === 'budget'));
    expect(host.phase).toBe('lobby');
  });

  it('입장 금지: 새 사람은 못 들어오고, 있던 사람은 새로 고쳐도 돌아온다', async () => {
    const host = await Player.sit(1, code, 'create');
    setStage(BUDGET.noEntry);
    await pass(MIN);
    await Player.sit(2, code); // 단계를 아는 방은 기다리지 않는다 — 이 사람의 입장을 알리고 들은 답이 다음 사람부터 듣는다
    expect(await (await Guest.dial({ ticket: await ticket(3, code) })).gone()).toBe(CLOSE.budget);
    await Guest.enter(1, code, 'join', { win: 'reloaded' });
    await until(() => host.link === 'replaced');
  });

  it('예산이 답하지 않아도 방은 돈다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const never = new Promise<never>(() => {});
    vi.spyOn(env.BUDGET, 'getByName').mockReturnValue({ report: () => never } as never);
    await Player.sit(1, code, 'create'); // 조금 기다려 보고 앉힌다
    code = newCode();
    vi.spyOn(env.BUDGET, 'getByName').mockReturnValue({ report: async () => { throw new Error('예산이 죽었다'); } } as never);
    const [host] = (await startRace(code)) as [Player];
    expect(host.phase).toBe('race');
    expect(log).toHaveBeenCalled();
  });

  it('없는 방에 다시 이으려 하거나 초대로 온 손님 때문에는 묻지도 기다리지도 않는다', async () => {
    const budget = vi.spyOn(env.BUDGET, 'getByName');
    expect(await (await Guest.dial({ ticket: await ticket(1, code) })).gone()).toBe(CLOSE.missing);
    expect(await (await Guest.dial({ code, resume: (await newResumeToken(code, SECRET)).token })).gone()).toBe(CLOSE.missing);
    expect(budget).not.toHaveBeenCalled();
    await Guest.enter(1, code, 'create');
    expect(budget).toHaveBeenCalledOnce();
  });

  it('방 하나가 하루치를 다 쓰면 그 방만 새 레이스와 입장을 막고, 자정이 지나면 풀린다', async () => {
    const host = await Player.sit(1, code, 'create');
    await runInDurableObject(roomAt(code), (room) => room.tally.spend(ROOM_LIMIT, 0));
    host.client.send({ t: 'ai', add: true });
    await host.see((r) => r.ai.length === 1);
    await sleep(); // 센 것은 방과 함께 저장돼 휴면을 넘긴다
    expect(await (await Guest.dial({ ticket: await ticket(2, code) })).gone()).toBe(CLOSE.budget);
    const other = newCode();
    await Player.sit(3, other, 'create');
    setClock(Date.UTC(2027, 0, 16)); // 시험의 시계는 1월 15일에서 시작한다
    await Guest.enter(2, code);
  });

  it('내보낸 사람이 문을 두드리고 게임 서버가 /peek을 되풀이해도 방의 몫은 줄지 않는다 — 하루 전체에만 센다', async () => {
    const host = await Guest.enter(1, code, 'create'), bad = await Guest.enter(2, code);
    const tally = () => runInDurableObject(roomAt(code), (room) => structuredClone(room.tally.state));
    const { requests: seated } = await tally();
    host.say({ t: 'kick', id: 2 });
    await bad.gone();
    // 내보낸 사람의 닫는 인사는 그 사람이 닫힌 것을 안 뒤에야 방에 닿는다: 말 하나와 인사 하나(1/20씩)를 다 셀 때까지 기다린다. 느린 기계에서는 아래 셈에 끼어든다
    await until(async () => (await tally()).requests > seated + 0.099);
    await runInDurableObject(roomAt(code), (room) => { room.tally.state.requests = 14_995; });
    const { unsaid } = await tally(), again = await ticket(2, code);
    for (let k = 0; k < 10; k++) {
      expect(await (await Guest.dial({ ticket: again })).gone()).toBe(CLOSE.kicked);
      expect(await peek()).toBe(200);
    }
    const after = await tally();
    expect([after.requests, after.unsaid.requests - unsaid.requests]).toEqual([14_995, 20]);
    await Guest.enter(3, code);
    expect((await tally()).requests).toBe(14_996); // 앉은 사람은 방의 몫이다
  });
});

describe('예산에 알리는 때', () => {
  const spend = (requests: number) => runInDurableObject(roomAt(code), (room) => room.tally.spend(requests, 0));
  const reports = () => vi.spyOn(Budget.prototype, 'report');

  it('출발 직후와 결과 직후에 알리고, 재운 뒤 같은 몫을 또 알리지 않는다', async () => {
    const report = reports();
    const puts = await inRoom((state) => vi.spyOn(Object.getPrototypeOf(state.storage.kv) as SyncKvStorage, 'put'));
    const saves = () => puts.mock.calls.filter(([key]) => key === 'room').length;
    const all = await startRace(code);
    await until(() => report.mock.calls.length === 2); // 첫 입장과 출발
    expect(report.mock.calls.reduce((n, [used]) => n + used.rows, 0)).toBe(2 * saves());
    puts.mockClear();
    await restart();
    await pass(80 * SEC);
    for (const p of all) p.client.send({ t: 'finish', ms: 80_000, bestLapMs: 39_000 });
    await until(() => all.every((p) => p.phase === 'results') && report.mock.calls.length === 3);
    expect(report.mock.lastCall![0].rows).toBe(2 * saves()); // 출발 뒤에 쓴 것만
  });

  it('500개가 쌓이면 판 중간에도 알리고, 재운 뒤 같은 몫을 또 알리지 않는다', async () => {
    const host = await Guest.enter(1, code, 'create');
    const report = reports();
    await spend(499);
    host.say({ t: 'ai', add: true });
    await host.hear('room', ({ room }) => room.ai.length === 1);
    expect(report).not.toHaveBeenCalled();
    await spend(1);
    host.say({ t: 'ai', add: true });
    await host.hear('room', ({ room }) => room.ai.length === 2);
    await until(() => report.mock.calls.length > 0);
    expect(report.mock.calls[0]![0].requests).toBeGreaterThan(500);
    await sleep();
    expect(await runInDurableObject(roomAt(code), (room) => room.tally.due)).toBe(false);
  });

  it('저장하지 않는 것(조작)만 쌓여도, 거절된 연결만 되풀이돼도 알린다', async () => {
    const guest = await Guest.enter(1, code, 'create');
    const report = reports();
    await spend(500);
    guest.ws.send(encodeBatch(keysAt(0, 12)));
    await until(() => report.mock.calls.length === 1);
    const knockWrong = async () => (await Guest.dial({ code, resume: (await newResumeToken(code, SECRET)).token })).gone();
    expect(await knockWrong()).toBe(CLOSE.auth);
    expect(report).toHaveBeenCalledOnce();
    await spend(499);
    expect(await knockWrong()).toBe(CLOSE.auth);
    await until(() => report.mock.calls.length === 2);
    code = newCode(); // 없는 방도 마찬가지다
    await spend(499);
    expect(await knockWrong()).toBe(CLOSE.missing);
    await until(() => report.mock.calls.length === 3);
  });
});
