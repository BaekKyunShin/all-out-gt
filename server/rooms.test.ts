import { describe, expect, it, vi } from 'vitest';
import { openTicket, signTicket, type Ticket } from '../src/online/room/ticket';
import type { RoomEntry } from '../src/online/types';
import type { Player } from './accounts';
import { LIMITS } from './limits';
import { enterRoom, findRoom, peekRoom, ROOM_SECRET_MIN, type RoomServer } from './rooms';
import { useMemoryDb } from './testKit';

/** 방 등록부(코드 뽑기 · 찾기)와 입장권 발급(설계 4-2). PGlite 하나를 파일 전체가 같이 쓰고 시험마다 표를 비운다. */

const { db, fill, count } = useMemoryDb();
const NOW = Date.UTC(2026, 11, 22, 12);
const SECRET = 'room-secret-for-tests-0123456789'; // 딱 32자
const IP = 'ip-값';

const peek = vi.fn<RoomServer['peek']>();
/** 방 서버: 살아 있는지 물으면 alive로 답한다. */
function server(alive: boolean | undefined = undefined): RoomServer {
  peek.mockReset().mockResolvedValue(alive);
  return { url: 'wss://room.example', secret: SECRET, peek };
}

async function player(nickname: string): Promise<Player> {
  const [p] = await db.query<{ id: number }>(`INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ($1, $1, 'x') RETURNING id`, [nickname]);
  return { playerId: p!.id, nickname };
}

/** 정한 수를 차례로 뽑는다(다 쓰면 마지막 수를 되풀이). */
const picks = (...list: number[]) => vi.fn(() => (list.length > 1 ? list.shift()! : list[0]!));
/** 방을 만들고 입장권 답을 돌려준다. */
async function make(host: Player, ...codes: number[]): Promise<RoomEntry> {
  const r = await enterRoom(db, server(), host, { create: true }, IP, { now: () => NOW, pick: picks(...codes) });
  if (!r.ok || r.value.ticket === undefined) throw new Error('방을 만들지 못했다');
  return r.value;
}
const enter = (who: Player, code: string, ip = IP) => enterRoom(db, server(), who, { code }, ip, { now: () => NOW });
const read = (ticket: string): Promise<Ticket | undefined> => openTicket(ticket, [SECRET], NOW);
const age = (code: string, interval: string) => db.query(`UPDATE rooms SET created_at = now() - $2::interval WHERE code = $1`, [code, interval]);
const limitRows = () => count(`SELECT count(*)::int AS n FROM limits`);

describe('방 만들기', () => {
  it('코드는 앞의 0을 살린 여섯 자리이고, 답은 코드 · 방 주소 · 만드는 입장권(60초)', async () => {
    const kim = await player('김선수');
    const made = await make(kim, 7);
    expect(made).toStrictEqual({ code: '000007', url: 'wss://room.example', ticket: expect.any(String) });
    expect(await read(made.ticket)).toStrictEqual({ v: 1, aud: 'room', id: kim.playerId, nick: '김선수', code: '000007', use: 'create', iat: NOW, exp: NOW + 60_000 });
    expect(await db.query(`SELECT code, host_id FROM rooms`)).toEqual([{ code: '000007', host_id: kim.playerId }]);
  });

  it('난수를 끼우지 않으면 무작위 여섯 자리', async () => {
    const kim = await player('kim');
    const codes = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const r = await enterRoom(db, server(), kim, { create: true }, IP);
      if (r.ok && r.value.ticket !== undefined) codes.add(r.value.code);
    }
    expect(codes.size).toBe(5);
    for (const code of codes) expect(code).toMatch(/^[0-9]{6}$/);
  });

  it('겹치면 다시 뽑는다 — 이미 있는 방은 그대로', async () => {
    const [kim, lee] = [await player('kim'), await player('lee')];
    await make(kim, 1);
    expect((await make(lee, 1, 1, 999_999)).code).toBe('999999');
    expect(await db.query(`SELECT code, host_id FROM rooms ORDER BY code`)).toEqual([
      { code: '000001', host_id: kim.playerId },
      { code: '999999', host_id: lee.playerId },
    ]);
  });

  it('48시간이 지난 코드는 다시 쓴다(방장 · 만든 시각을 새로) — 그 전에는 쓰지 않는다', async () => {
    const [kim, lee] = [await player('kim'), await player('lee')];
    await make(kim, 1);
    await age('000001', '47 hours 59 minutes');
    expect((await make(lee, 1, 2)).code).toBe('000002');
    await age('000001', '48 hours 1 minute');
    expect((await make(lee, 1)).code).toBe('000001');
    expect(await db.query(`SELECT host_id, created_at > now() - interval '1 minute' AS fresh FROM rooms WHERE code = '000001'`)).toEqual([{ host_id: lee.playerId, fresh: true }]);
  });

  it('여덟 번 모두 겹치면 오류(남의 방에 들어가는 입장권을 주지 않는다)', async () => {
    const [kim, lee] = [await player('kim'), await player('lee')];
    await make(kim, 1);
    const pick = picks(1);
    await expect(enterRoom(db, server(), lee, { create: true }, IP, { pick })).rejects.toThrow('방 코드');
    expect(pick).toHaveBeenCalledTimes(8);
    expect(await db.query(`SELECT host_id FROM rooms`)).toEqual([{ host_id: kim.playerId }]);
  });
});

describe('코드로 들어가기', () => {
  it('들어가는 사람의 번호 · 닉네임으로 서명한 join 입장권(60초)', async () => {
    const [kim, lee] = [await player('kim'), await player('이선수')];
    await make(kim, 482_913);
    const r = await enter(lee, '482913');
    expect(r).toStrictEqual({ ok: true, value: { code: '482913', url: 'wss://room.example', ticket: expect.any(String) } });
    expect(await read((r as { value: RoomEntry }).value.ticket)).toStrictEqual({
      v: 1, aud: 'room', id: lee.playerId, nick: '이선수', code: '482913', use: 'join', iat: NOW, exp: NOW + 60_000,
    });
    expect(peek).not.toHaveBeenCalled(); // 살아 있는지는 방이 소켓에서 바로 답한다
  });

  it('방을 만든 사람은 다시 들어와도 create — 만들고 방에 닿지 못했어도 같은 코드로 방이 열린다', async () => {
    const kim = await player('kim');
    await make(kim, 5);
    const r = await enter(kim, '000005');
    expect(await read((r as { value: RoomEntry }).value.ticket)).toMatchObject({ id: kim.playerId, code: '000005', use: 'create' });
  });

  it('없는 코드 · 만든 지 6시간이 넘은 코드 → 빈 답(만든 사람도)', async () => {
    const [kim, lee] = [await player('kim'), await player('lee')];
    await make(kim, 5);
    expect(await enter(lee, '000006')).toStrictEqual({ ok: true, value: {} });
    await age('000005', '5 hours 59 minutes');
    expect(await enter(lee, '000005')).toMatchObject({ ok: true, value: { code: '000005' } });
    await age('000005', '6 hours 1 minute');
    for (const who of [kim, lee]) expect(await enter(who, '000005')).toStrictEqual({ ok: true, value: {} });
  });

  it.each([null, [], 'create', {}, { create: false }, { create: 1 }, { code: 482_913 }, { code: '48291' }, { code: '4829130' }, { code: '48291a' }, { code: '482913\n' }, { code: '４８２９１３' }, { create: true, code: '482913' }])(
    '몸통이 틀리면 body — 한도를 쓰지 않는다: %j',
    async (body) => {
      expect(await enterRoom(db, server(), await player('kim'), body, IP)).toStrictEqual({ ok: false, error: 'body' });
      expect(await limitRows()).toBe(0);
    },
  );
});

describe('한도 — 주소 → 선수 → 만들기, 앞에서 막히면 뒤는 세지 않는다', () => {
  const kinds = async () => (await db.query<{ kind: string }>(`SELECT DISTINCT kind FROM limits ORDER BY kind`)).map((r) => r.kind);
  const create = (who: Player) => enterRoom(db, server(), who, { create: true }, IP);

  it('들어가기는 만들기 몫을 쓰지 않는다', async () => {
    const kim = await player('kim');
    await enter(kim, '000001');
    expect(await kinds()).toEqual(['room', 'roomIp']);
    await create(kim);
    expect(await kinds()).toEqual(['room', 'roomCreate', 'roomIp']);
  });

  it('주소가 막히면 선수 몫을, 선수가 막히면 만들기 몫을 쓰지 않는다', async () => {
    const [kim, lee] = [await player('kim'), await player('lee')];
    await fill('room', String(kim.playerId), LIMITS.room.max);
    expect(await create(kim)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.room.windowSec });
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind = 'roomCreate'`)).toBe(0);
    await fill('roomIp', IP, LIMITS.roomIp.max);
    expect(await create(lee)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.roomIp.windowSec });
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind = 'room' AND subject = $1`, [String(lee.playerId)])).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM rooms`)).toBe(0);
  });

  it('만들기가 막혀도 코드로는 들어간다', async () => {
    const kim = await player('kim');
    await make(kim, 5);
    await fill('roomCreate', String(kim.playerId), LIMITS.roomCreate.max);
    expect(await create(kim)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.roomCreate.windowSec });
    expect(await enter(kim, '000005')).toMatchObject({ ok: true, value: { code: '000005' } });
  });

  it('찾기는 주소마다 따로 센다(들어가기 몫과 상관없이)', async () => {
    await fill('roomFind', IP, LIMITS.roomFind.max);
    expect(await findRoom(db, server(), '000005', IP)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.roomFind.windowSec });
    expect(await enter(await player('kim'), '000005')).toMatchObject({ ok: true });
  });
});

describe('방 찾기(로그인 전 확인)', () => {
  const find = (code: string, alive?: boolean) => findRoom(db, server(alive), code, IP, () => NOW);

  it('방장의 닉네임 — 살아 있는지는 방장의 번호와 닉네임으로 서명한 peek 입장권으로 묻는다', async () => {
    const kim = await player('김선수');
    await make(kim, 482_913);
    expect(await find('482913', true)).toStrictEqual({ ok: true, value: { room: { host: '김선수' } } });
    expect(peek).toHaveBeenCalledTimes(1);
    expect(await read(peek.mock.calls[0]![0])).toStrictEqual({
      v: 1, aud: 'room', id: kim.playerId, nick: '김선수', code: '482913', use: 'peek', iat: NOW, exp: NOW + 60_000,
    });
  });

  it('방 서버가 없다고 하면 없는 방, 알 수 없으면 표만으로 있음', async () => {
    await make(await player('kim'), 5);
    expect(await find('000005', false)).toStrictEqual({ ok: true, value: {} });
    expect(await find('000005', undefined)).toStrictEqual({ ok: true, value: { room: { host: 'kim' } } });
  });

  it('표에 없거나 6시간이 넘은 코드는 방 서버에 묻지 않고 없는 방', async () => {
    await make(await player('kim'), 5);
    await age('000005', '6 hours 1 minute');
    for (const code of ['000005', '000006']) expect(await find(code, true), code).toStrictEqual({ ok: true, value: {} });
    expect(peek).not.toHaveBeenCalled();
  });

  it('여섯 자리 숫자가 아니면 DB · 한도 없이 없는 방', async () => {
    for (const code of ['', '48291', '4829130', '48291a', ' 482913', '482913\n', 'ki\u0000m']) {
      expect(await find(code, true), JSON.stringify(code)).toStrictEqual({ ok: true, value: {} });
    }
    expect(await limitRows()).toBe(0);
  });

  it('방장이 계정을 지우면 없는 방', async () => {
    const kim = await player('kim');
    await make(kim, 5);
    await db.query(`DELETE FROM players WHERE id = $1`, [kim.playerId]);
    expect(await find('000005', true)).toStrictEqual({ ok: true, value: {} });
  });
});

describe('방 서버에 묻기(peekRoom)', () => {
  const answering = (status: number) => vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('{}', { status }));

  it.each([
    ['wss://room.example', 'https://room.example/peek?ticket=a.b-_'],
    ['ws://localhost:5173/room-ws', 'http://localhost:5173/room-ws/peek?ticket=a.b-_'],
  ])('%s → GET %s', async (url, want) => {
    const f = answering(200);
    expect(await peekRoom(url, f as typeof fetch)('a.b-_')).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0]![0])).toBe(want);
    expect(f.mock.calls[0]![1]?.method ?? 'GET').toBe('GET');
  });

  it.each([
    [200, true],
    [404, false],
    [401, undefined],
    [429, undefined],
    [500, undefined],
    [503, undefined],
  ])('%i → %s', async (status, want) => {
    expect(await peekRoom('wss://room.example', answering(status) as typeof fetch)('t')).toBe(want);
  });

  it('닿지 못하거나 제한 시간을 넘기면 모름 — 던지지도, 입장권이 든 주소를 로그에 찍지도 않는다', async () => {
    const logs = (['error', 'warn', 'log'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const broken = vi.fn(async (url: unknown) => Promise.reject(new TypeError(`fetch failed: ${String(url)}`)));
    expect(await peekRoom('wss://room.example', broken as unknown as typeof fetch)('t')).toBeUndefined();
    const silent = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_, no) => init?.signal?.addEventListener('abort', () => no(init.signal!.reason as Error))));
    expect(await peekRoom('wss://room.example', silent as typeof fetch, 20)('t')).toBeUndefined();
    for (const log of logs) {
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    }
  });
});

it('비밀값의 최소 길이는 서명하는 쪽(ticket.ts)과 같다', async () => {
  const t: Ticket = { v: 1, aud: 'room', id: 1, nick: 'kim', code: '000001', use: 'join', iat: NOW, exp: NOW + 60_000 };
  await expect(signTicket(t, 'x'.repeat(ROOM_SECRET_MIN))).resolves.toBeTypeOf('string');
  await expect(signTicket(t, 'x'.repeat(ROOM_SECRET_MIN - 1))).rejects.toThrow();
});
