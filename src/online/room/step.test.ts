import { describe, expect, it } from 'vitest';
import { CLOSE, ROOM_MAX } from './protocol';
import type { ClientMsg, RoomConfig, RoomView, ServerMsg } from './protocol';
import { EMPTY_MS, gridOrder, IDLE_MS, LIFE_MS, LOST_MS, newRoom, nextWake, viewOf } from './state';
import type { Conn, Effect, Race, Room, RoomCore, RoomEvent, Seat } from './state';
import { step } from './step';

/** 친구 방 규칙: 입장 · 자리 · 준비 · 방장(출발부터 결과까지는 Task 1.4). */

const CONFIG: RoomConfig = { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', carClass: null };
const T0 = 1_800_000_000_000;
const SEC = 1000, MIN = 60 * SEC;

/** 자리에 앉은 사람 id(소켓은 `c<id>`). 들어온 순서는 번호 순. */
const seat = (id: number, more: Partial<Seat> = {}): Seat =>
  ({ id, nick: `p${id}`, carId: 'car-a', paint: null, carClass: 'S', wins: 0, joined: id, lostAt: null, lastIat: 100, resumeHash: `hash-${id}`, floods: 0, ...more });
const conn = (id: number, more: Partial<Conn> = {}): Conn =>
  ({ cid: `c${id}`, id, build: '3.1', ready: false, away: null, pct: null, visible: true, ...more });
/** 손으로 지은 방: 첫 사람이 방장이고 모두 이어져 있다. */
function roomOf(ids: number[], core: Partial<RoomCore> = {}, conns: Conn[] = ids.map((id) => conn(id))): Room {
  const base = newRoom('482913', CONFIG, T0).core;
  return { core: { ...base, hostId: ids[0] ?? 1, joins: Math.max(1, ...ids), seats: ids.map((id) => seat(id)), ...core }, conns };
}
/** 달리는 판(출발 자리는 넘긴 차례). */
const raceOf = (ids: number[], more: Partial<Race> = {}): Race => ({
  goAt: T0, seed: 9, poseHz: 10, ai: [], aiClass: 'S', deadlineMs: null,
  runners: ids.map((id) => ({ id, nick: `p${id}`, carId: 'car-a', paint: null, laps: 0, ms: null, bestLapMs: null, out: false })), ...more,
});
const racing = (ids: number[], runners: number[], core: Partial<RoomCore> = {}, conns?: Conn[]): Room =>
  roomOf(ids, { phase: 'race', raceNo: 1, race: raceOf(runners), ...core }, conns);

const revive = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
function freeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null) { Object.freeze(v); Object.values(v).forEach(freeze); }
  return v;
}

/**
 * 방 하나에 사건을 차례로 넣어 보는 시험대. 사건마다 함께 본다: 입력을 바꾸지 않는다(얼려 둔다) ·
 * 결과가 JSON으로 왕복해도 같다 · 저장소에서 되살린 방으로 해도 효과까지 같다 · 이어진 소켓에만 보낸다 · room은 한 번만 ·
 * 맞춰 둔 알람이 늘 다음에 깨울 시각이다.
 */
function bench(start: Room, at = T0) {
  let room = freeze(start), now = at, alarm = nextWake(start, at);
  const fire = (ev: RoomEvent): Effect[] => {
    const got = step(room, freeze(ev), now);
    expect(revive(got.room)).toStrictEqual(got.room);
    expect(step(revive(room), ev, now)).toStrictEqual(got);
    const open = got.room.conns.map((c) => c.cid);
    const sent = got.effects.filter((x) => x.x === 'send');
    for (const { to } of sent) expect(to === 'all' ? open.length > 0 : open.includes(to)).toBe(true);
    expect(sent.filter((x) => x.to === 'all' && x.msg.t === 'room').length).toBeLessThanOrEqual(1);
    if (ev.e === 'wake') alarm = null;
    for (const x of got.effects) if (x.x === 'wake') alarm = x.at;
    if (!got.effects.some((x) => x.x === 'end')) expect(alarm && Math.max(alarm, now)).toBe(nextWake(got.room, now));
    room = freeze(got.room);
    return got.effects;
  };
  return {
    fire,
    say: (id: number, msg: ClientMsg) => fire({ e: 'msg', cid: `c${id}`, msg }),
    drop: (id: number) => fire({ e: 'drop', cid: `c${id}` }),
    flood: (id: number, cid = `c${id}`) => fire({ e: 'flood', cid }),
    wake: () => fire({ e: 'wake' }),
    /** 시각을 민다(그사이 알람은 울리지 않는다). */
    pass(ms: number) { now += ms; },
    get room() { return room; },
    get core() { return room.core; },
    get now() { return now; },
    view: () => viewOf(room),
    seat: (id: number) => viewOf(room).seats.find((s) => s.id === id),
  };
}

const joinOf = (id: number, more: Partial<Extract<RoomEvent, { e: 'join' }>> = {}): RoomEvent => ({
  e: 'join', cid: `c${id}`, id, nick: `p${id}`, iat: 1000, build: '3.1', create: false,
  car: { carId: 'car-a', paint: null, carClass: 'S' }, resume: { token: `token-${id}`, hash: `hash-${id}` }, ...more,
});
const closes = (fx: Effect[]) => fx.filter((x) => x.x === 'close').map((x) => [x.cid, x.code]);
const sends = (fx: Effect[]) => fx.filter((x) => x.x === 'send').map((x) => [x.to, x.msg] as [string, ServerMsg]);
/** 보낸 것을 `받는 곳:종류`로(알림은 종류까지). */
const heard = (fx: Effect[]) => sends(fx).map(([to, m]) => `${to}:${m.t}${m.t === 'notice' ? `-${m.what}-${m.id}` : ''}`);
const wakes = (fx: Effect[]) => fx.filter((x) => x.x === 'wake').map((x) => x.at);

describe('모두에게 보이는 방', () => {
  it('자리마다 연결의 값(준비 · 자리 비움 · 버전)을 붙인다', () => {
    const room = roomOf([1, 2], {}, [conn(1), conn(2, { ready: true, away: 'loading', pct: 62, build: '3.2' })]);
    expect(viewOf(room)).toStrictEqual({
      code: '482913', hostId: 1, phase: 'lobby', config: CONFIG, grid: [1, 2], ai: [], race: null, results: null,
      seats: [
        { id: 1, nick: 'p1', carId: 'car-a', paint: null, carClass: 'S', wins: 0, ready: false, away: null, pct: null, lost: false, build: '3.1' },
        { id: 2, nick: 'p2', carId: 'car-a', paint: null, carClass: 'S', wins: 0, ready: true, away: 'loading', pct: 62, lost: false, build: '3.2' },
      ],
    } satisfies RoomView);
  });

  it('이어진 소켓이 없는 자리는 끊긴 줄이고 버전은 비운다', () => {
    const [, gone] = viewOf(roomOf([1, 2], {}, [conn(1)])).seats;
    expect(gone).toMatchObject({ id: 2, lost: true, ready: false, away: null, pct: null, build: '' });
  });

  it('비밀은 새지 않는다: 토큰 해시 · 입장권 시각 · 내보낸 명단 · 떠난 사람', () => {
    const room = racing([1, 2], [1, 2], {
      seats: [seat(1, { lastIat: 777_001 }), seat(2, { lastIat: 777_002 })], banned: [888_001], left: [{ id: 888_002, iat: 777_003, at: T0 }],
    });
    const text = JSON.stringify(viewOf(room));
    for (const secret of ['hash-', '777', '888', 'banned', 'left', 'iat', 'Iat', 'cid', 'floods']) expect(text).not.toContain(secret);
  });

  it('달리는 판과 결과를 싣는다', () => {
    const race = raceOf([2, 1], { deadlineMs: 151_000 });
    const results = [{ id: 2, nick: 'p2', carId: 'car-a', rank: 1, ms: 121_000, bestLapMs: 60_000 }];
    expect(viewOf(roomOf([1, 2], { phase: 'race', race })).race).toStrictEqual(race);
    expect(viewOf(roomOf([1, 2], { phase: 'results', race, results })).results).toStrictEqual(results);
  });
});

describe('다음 판의 출발 자리', () => {
  it('첫 판은 들어온 순서', () => {
    expect(gridOrder(roomOf([3, 5, 9]).core)).toEqual([3, 5, 9]);
  });

  it('지난 판 순위의 역순이고, 그 판에 없던 사람은 맨 앞에 들어온 순서로', () => {
    expect(gridOrder(roomOf([1, 2, 3, 4, 5], { lastOrder: [3, 1, 2] }).core)).toEqual([4, 5, 2, 1, 3]);
  });

  it('자리에 없는 사람은 빼고, 끊겼어도 줄이 남은 사람은 둔다(차가 앞뒤로 튀지 않게)', () => {
    const core = roomOf([1, 3], { lastOrder: [3, 2, 1], seats: [seat(1), seat(3, { lostAt: T0 })] }).core;
    expect(gridOrder(core)).toEqual([1, 3]);
  });
});

describe('깨울 시각', () => {
  it('아무도 들어온 적 없는 방은 깨우지 않는다', () => {
    expect(nextWake(newRoom('482913', CONFIG, T0), T0)).toBeNull();
  });

  it('대기실은 유휴 30분과 수명 6시간 가운데 가까운 쪽', () => {
    expect(nextWake(roomOf([1]), T0)).toBe(T0 + IDLE_MS);
    const late = T0 + LIFE_MS - MIN;
    expect(nextWake(roomOf([1], { idleSince: late }), late)).toBe(T0 + LIFE_MS);
  });

  it('끊긴 자리는 30초, 빈 방은 10분', () => {
    expect(nextWake(roomOf([1, 2], { seats: [seat(1), seat(2, { lostAt: T0 + SEC })] }, [conn(1)]), T0)).toBe(T0 + SEC + LOST_MS);
    expect(nextWake(roomOf([], {}, []), T0)).toBe(T0 + EMPTY_MS);
  });

  it('달리던 사람의 줄은 판이 끝날 때까지 시각이 없고, 기다리던 사람은 30초', () => {
    const lost = (id: number): Room => racing([1, 2, 3], [1, 2], { seats: [1, 2, 3].map((n) => seat(n, { lostAt: n === id ? T0 : null })) }, [1, 2, 3].filter((n) => n !== id).map((n) => conn(n)));
    expect(nextWake(lost(2), T0)).toBeNull();
    expect(nextWake(lost(3), T0)).toBe(T0 + LOST_MS);
  });

  it('달리다 포기한 사람은 끊기면 30초', () => {
    const race = raceOf([1, 2]);
    race.runners[1]!.out = true;
    expect(nextWake(racing([1, 2], [1, 2], { race, seats: [seat(1), seat(2, { lostAt: T0 })] }, [conn(1)]), T0)).toBe(T0 + LOST_MS);
  });

  it('이미 지난 시각이면 지금', () => {
    expect(nextWake(roomOf([1]), T0 + IDLE_MS + 5)).toBe(T0 + IDLE_MS + 5);
  });
});

describe('입장', () => {
  const empty = () => bench(newRoom('482913', CONFIG, T0));

  it('첫 입장이 방을 만들고 방장이 된다', () => {
    const b = empty();
    const fx = b.fire(joinOf(7, { create: true }));
    expect(b.view()).toMatchObject({ hostId: 7, phase: 'lobby', seats: [{ id: 7, nick: 'p7', ready: false, lost: false, wins: 0, build: '3.1' }] });
    expect(sends(fx)).toStrictEqual([['c7', { t: 'welcome', you: 7, resume: 'token-7', now: T0, room: b.view() }]]);
    expect(wakes(fx)).toEqual([T0 + IDLE_MS]);
  });

  it('만든 적 없는 방에 들어오면 missing이고 아무것도 남기지 않는다', () => {
    const b = empty(), { room } = b;
    expect(b.fire(joinOf(7))).toStrictEqual([{ x: 'close', cid: 'c7', code: CLOSE.missing }]);
    expect(b.room).toBe(room);
  });

  it('손님이 들어오면 그 소켓에는 welcome, 나머지에게는 바뀐 방과 알림', () => {
    const b = bench(roomOf([1, 2]));
    const fx = b.fire(joinOf(3));
    expect(sends(fx)).toStrictEqual([
      ['c3', { t: 'welcome', you: 3, resume: 'token-3', now: T0, room: b.view() }],
      ['c1', { t: 'room', room: b.view() }], ['c2', { t: 'room', room: b.view() }],
      ['c1', { t: 'notice', what: 'joined', id: 3, nick: 'p3' }], ['c2', { t: 'notice', what: 'joined', id: 3, nick: 'p3' }],
    ]);
    expect(b.view().hostId).toBe(1);
    expect(b.view().seats.map((s) => s.id)).toEqual([1, 2, 3]);
  });

  it('이미 있는 방에 create로 오면 그냥 입장이다', () => {
    const b = bench(roomOf([1]));
    b.fire(joinOf(2, { create: true }));
    expect(b.view()).toMatchObject({ hostId: 1, seats: [{ id: 1 }, { id: 2 }] });
  });

  it('재입장 토큰은 해시만 저장한다', () => {
    const b = bench(roomOf([1]));
    b.fire(joinOf(2, { resume: { token: 'raw-token', hash: 'h2' } }));
    expect(JSON.stringify(b.room)).not.toContain('raw-token');
    expect(b.core.seats[1]!.resumeHash).toBe('h2');
  });

  it('아홉째 사람은 full(끊긴 줄도 자리를 차지한다)', () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8];
    const b = bench(roomOf(ids, { seats: ids.map((id) => seat(id, { lostAt: id === 8 ? T0 : null })) }, ids.slice(0, 7).map((id) => conn(id))));
    const { room } = b;
    expect(b.fire(joinOf(9))).toStrictEqual([{ x: 'close', cid: 'c9', code: CLOSE.full }]);
    expect(b.room).toBe(room);
    // 끊긴 사람은 자기 줄로 돌아온다
    expect(closes(b.fire(joinOf(8)))).toEqual([]);
  });

  it('30초 지난 자리는 알람이 늦어도 새 사람을 막지 않는다', () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8];
    const b = bench(roomOf(ids));
    b.drop(8);
    b.pass(LOST_MS);
    expect(heard(b.fire(joinOf(9))).slice(0, 2)).toEqual(['c9:welcome', 'c1:room']);
    expect(b.view().seats.map((s) => s.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 9]);
  });

  it('늦게 돌아온 본인의 자리는 치우지 않는다(우승 횟수가 남게)', () => {
    const b = bench(roomOf([1, 2, 3], { seats: [seat(1), seat(2, { wins: 2, lostAt: T0 }), seat(3, { lostAt: T0 })] }, [conn(1)]), T0 + LOST_MS + SEC);
    b.fire(joinOf(2));
    expect(b.view().seats.map((s) => [s.id, s.wins, s.lost])).toEqual([[1, 0, false], [2, 2, false]]);
  });

  it('거절된 입장이 지난 방장 자리를 치웠으면 새 방장을 정한다', () => {
    const b = bench(roomOf([1, 2], { banned: [3] }));
    b.drop(1);
    b.pass(LOST_MS);
    expect(closes(b.fire(joinOf(3)))).toEqual([['c3', CLOSE.kicked]]);
    expect(b.view()).toMatchObject({ hostId: 2, seats: [{ id: 2 }] });
  });

  it('내보낸 사람은 kicked', () => {
    const b = bench(roomOf([1], { banned: [2] }));
    expect(b.fire(joinOf(2))).toStrictEqual([{ x: 'close', cid: 'c2', code: CLOSE.kicked }]);
  });

  it('사람 + AI가 8을 넘으면 번호가 가장 큰 AI가 빠진다', () => {
    const b = bench(roomOf([1, 2, 3], { ai: [0, 1, 3, 4, 6] }));
    b.fire(joinOf(4));
    expect(b.view().ai).toEqual([0, 1, 3, 4]);
  });

  it('레이스 중에도 들어온다: 기다리는 사람이 되고 달리는 판은 그대로', () => {
    const b = bench(racing([1, 2], [1, 2], { ai: [0, 1, 2, 3, 4, 5], race: raceOf([1, 2], { ai: [0, 1, 2, 3, 4, 5] }) }));
    const { race } = b.core;
    b.fire(joinOf(3));
    expect(b.seat(3)).toBeDefined();
    expect(b.core.race).toBe(race);
    expect(b.view().ai).toEqual([0, 1, 2, 3, 4]);
  });

  it('저장할 수 없는 -0은 0으로 둔다', () => {
    const b = bench(roomOf([1]));
    b.fire(joinOf(2, { car: { carId: 'car-a', paint: -0, carClass: 'S' } }));
    expect(b.seat(2)!.paint).toBe(0);
  });
});

describe('같은 선수가 또 들어옴', () => {
  const won = () => bench(roomOf([1, 2, 3], { seats: [seat(1), seat(2, { wins: 2 }), seat(3)] }, [conn(1), conn(2, { ready: true }), conn(3)]));

  it('옛 소켓은 replaced로 닫히고 자리 · 우승 횟수 · 들어온 순서는 이어진다', () => {
    const b = won();
    const fx = b.fire(joinOf(2, { cid: 'new2', iat: 101, build: '3.2', car: { carId: 'car-b', paint: 5, carClass: 'A' } }));
    expect(closes(fx)).toEqual([['c2', CLOSE.replaced]]);
    expect(heard(fx)).toEqual(['new2:welcome', 'c1:room', 'c3:room']);
    expect(b.view().seats.map((s) => s.id)).toEqual([1, 2, 3]);
    expect(b.seat(2)).toMatchObject({ wins: 2, ready: false, lost: false, build: '3.2', carId: 'car-b', paint: 5, carClass: 'A' });
    expect(b.core.seats[1]).toMatchObject({ joined: 2, lastIat: 101 });
  });

  it('닉네임은 새 입장권의 것으로 바꾼다', () => {
    const b = won();
    b.fire(joinOf(2, { cid: 'new2', nick: '새이름' }));
    expect(b.seat(2)!.nick).toBe('새이름');
  });

  it('옛 소켓의 뒤늦은 끊김은 아무것도 바꾸지 않는다', () => {
    const b = won();
    b.fire(joinOf(2, { cid: 'new2' }));
    const { room } = b;
    expect(b.drop(2)).toStrictEqual([]);
    expect(b.room).toBe(room);
    expect(b.seat(2)!.lost).toBe(false);
  });

  it('보이는 것이 그대로면 나머지에게 보내지 않는다', () => {
    const b = bench(roomOf([1, 2]));
    expect(heard(b.fire(joinOf(2, { cid: 'new2' })))).toEqual(['new2:welcome']);
  });

  it('마지막 입장권보다 새것만 받는다(같거나 옛것은 auth)', () => {
    const b = bench(roomOf([1, 2]));
    const { room } = b;
    for (const iat of [99, 100]) expect(b.fire(joinOf(2, { cid: 'new2', iat }))).toStrictEqual([{ x: 'close', cid: 'new2', code: CLOSE.auth }]);
    expect(b.room).toBe(room);
  });
});

describe('재입장 토큰', () => {
  const back = (hash: string, cid = 'new2'): RoomEvent => ({ e: 'resume', cid, hash, build: '3.1', resume: { token: 'token-next', hash: 'hash-next' } });

  it('맞는 자리를 이어받고 새 토큰으로 바꾼다', () => {
    const b = bench(roomOf([1, 2], { seats: [seat(1), seat(2, { lostAt: T0 - SEC, wins: 1 })] }, [conn(1)]));
    const fx = b.fire(back('hash-2'));
    expect(sends(fx)).toStrictEqual([
      ['new2', { t: 'welcome', you: 2, resume: 'token-next', now: T0, room: b.view() }], ['c1', { t: 'room', room: b.view() }],
    ]);
    expect(b.seat(2)).toMatchObject({ lost: false, wins: 1 });
    expect(b.core.seats[1]).toMatchObject({ lostAt: null, resumeHash: 'hash-next', lastIat: 100 });
    // 쓴 토큰은 다시 쓸 수 없다
    expect(closes(b.fire(back('hash-2', 'new3')))).toEqual([['new3', CLOSE.auth]]);
  });

  it('끊긴 줄 모르는 옛 소켓이 남아 있으면 그것을 닫는다', () => {
    const b = bench(roomOf([1, 2]));
    expect(closes(b.fire(back('hash-2')))).toEqual([['c2', CLOSE.replaced]]);
    expect(b.room.conns.map((c) => c.cid)).toEqual(['c1', 'new2']);
  });

  it('보고 있음은 처음 값(true)부터다', () => {
    const b = bench(roomOf([1, 2]));
    b.say(2, { t: 'visible', on: false });
    b.fire(back('hash-2'));
    expect(b.room.conns[1]).toStrictEqual(conn(2, { cid: 'new2' }));
  });

  it('맞는 자리가 없으면 auth', () => {
    const b = bench(roomOf([1, 2], { seats: [seat(1), seat(2, { resumeHash: null })] }));
    const { room } = b;
    expect(b.fire(back('nope'))).toStrictEqual([{ x: 'close', cid: 'new2', code: CLOSE.auth }]);
    expect(b.room).toBe(room);
  });
});

const ON: ClientMsg = { t: 'ready', on: true };
const CAR: ClientMsg = { t: 'car', carId: 'car-b', paint: 0x2366c4, carClass: 'A' };
const setTo = (more: Partial<RoomConfig>): ClientMsg => ({ t: 'config', config: { ...CONFIG, ...more } });
/** 아무 일도 없어야 하는 메시지. */
function ignored(b: ReturnType<typeof bench>, id: number, msg: ClientMsg): void {
  const { room } = b;
  expect(b.say(id, msg)).toStrictEqual([]);
  expect(b.room).toBe(room);
}

describe('준비', () => {
  it('손님이 준비하고 취소한다: 바뀐 때마다 방을 한 번, 저장은 없다', () => {
    const b = bench(roomOf([1, 2])), { core } = b;
    expect(sends(b.say(2, ON))).toStrictEqual([['all', { t: 'room', room: b.view() }]]);
    expect(b.seat(2)!.ready).toBe(true);
    ignored(b, 2, ON);
    b.say(2, { t: 'ready', on: false });
    expect(b.seat(2)!.ready).toBe(false);
    expect(b.core).toBe(core);
  });

  it('방장이 보내면 무시한다', () => {
    ignored(bench(roomOf([1, 2])), 1, ON);
  });

  it('차가 바뀌면 풀리고, 같은 차로 다시 보내면 그대로', () => {
    const b = bench(roomOf([1, 2]));
    b.say(2, ON);
    ignored(b, 2, { t: 'car', carId: 'car-a', paint: null, carClass: 'S' });
    expect(heard(b.say(2, CAR))).toEqual(['all:room']);
    expect(b.seat(2)).toMatchObject({ ready: false, carId: 'car-b', paint: 0x2366c4, carClass: 'A' });
    b.say(2, ON);
    b.say(2, { ...CAR, paint: null });
    expect(b.seat(2)).toMatchObject({ ready: false, paint: null });
  });

  it('차고로 가면 풀리고, 차고에 있는 동안은 준비할 수 없다', () => {
    const b = bench(roomOf([1, 2]));
    b.say(2, ON);
    b.say(2, { t: 'away', what: 'garage' });
    expect(b.seat(2)).toMatchObject({ ready: false, away: 'garage' });
    ignored(b, 2, ON);
    b.say(2, { t: 'away', what: null });
    b.say(2, ON);
    expect(b.seat(2)).toMatchObject({ ready: true, away: null });
  });

  it('불러오는 중에도 준비할 수 있고, 준비한 뒤에 불러오기 시작해도 풀리지 않는다', () => {
    const b = bench(roomOf([1, 2]));
    b.say(2, { t: 'away', what: 'loading', pct: 62 });
    b.say(2, ON);
    expect(b.seat(2)).toMatchObject({ ready: true, away: 'loading', pct: 62 });
    b.say(2, { t: 'away', what: 'loading' });
    expect(b.seat(2)).toMatchObject({ ready: true, away: 'loading', pct: null });
    b.say(2, { t: 'away', what: 'loading', pct: -0 });
    expect(b.seat(2)!.pct).toBe(0);
    b.say(2, { t: 'away', what: null });
    expect(b.seat(2)).toMatchObject({ ready: true, away: null, pct: null });
  });

  it('등급이 정해졌는데 다른 등급 차면 준비할 수 없다(no class — 그 소켓에만)', () => {
    const b = bench(roomOf([1, 2], { config: { ...CONFIG, carClass: 'A' } })), { room } = b;
    expect(sends(b.say(2, ON))).toStrictEqual([['c2', { t: 'no', why: 'class' }]]);
    expect(b.room).toBe(room);
    b.say(2, CAR);
    b.say(2, ON);
    expect(b.seat(2)!.ready).toBe(true);
  });

  it('레이스 중에 들어온 사람은 미리 준비할 수 있다', () => {
    const b = bench(racing([1, 2, 3], [1, 2]));
    b.say(3, ON);
    expect(b.seat(3)!.ready).toBe(true);
  });

  it('레이스 중에 차를 바꿔도 달리는 판은 그대로다', () => {
    const b = bench(racing([1, 2, 3], [1, 2])), { race } = b.core;
    for (const id of [2, 3]) b.say(id, CAR);
    expect([b.seat(2)!.carId, b.seat(3)!.carId]).toEqual(['car-b', 'car-b']);
    expect(b.core.race).toBe(race);
  });

  it('보고 있는지는 보이지 않는 값이라 알리지 않는다', () => {
    const b = bench(roomOf([1, 2])), { core } = b;
    expect(b.say(2, { t: 'visible', on: false })).toStrictEqual([]);
    expect(b.room.conns[1]!.visible).toBe(false);
    expect(b.core).toBe(core);
  });
});

describe('레이스 설정', () => {
  it('방장이 바꾸면 모두의 준비가 풀린다', () => {
    const b = bench(roomOf([1, 2, 3]));
    b.say(2, ON);
    b.say(3, ON);
    expect(heard(b.say(1, setTo({ laps: 3 })))).toEqual(['all:room']);
    expect(b.view().config).toEqual({ ...CONFIG, laps: 3 });
    expect(b.view().seats.map((s) => s.ready)).toEqual([false, false, false]);
  });

  it('같은 값으로 다시 보내면 아무 일도 없다', () => {
    const b = bench(roomOf([1, 2]));
    b.say(2, ON);
    ignored(b, 1, setTo({}));
    expect(b.seat(2)!.ready).toBe(true);
  });

  it('방장만, 대기실에서만', () => {
    ignored(bench(roomOf([1, 2])), 2, setTo({ laps: 3 }));
    ignored(bench(racing([1, 2], [1, 2])), 1, setTo({ laps: 3 }));
    ignored(bench(roomOf([1, 2], { phase: 'results', results: [] })), 1, setTo({ laps: 3 }));
  });
});

describe('AI', () => {
  it('더하면 가장 작은 빈 번호, 빼면 그 번호만', () => {
    const b = bench(roomOf([1, 2]));
    for (let i = 0; i < 4; i++) b.say(1, { t: 'ai', add: true });
    expect(b.view().ai).toEqual([0, 1, 2, 3]);
    b.say(1, { t: 'ai', remove: 1 });
    expect(b.view().ai).toEqual([0, 2, 3]);
    b.say(1, { t: 'ai', add: true });
    expect(b.view().ai).toEqual([0, 1, 2, 3]);
    ignored(b, 1, { t: 'ai', remove: 7 });
  });

  it('사람 + AI 8까지(끊긴 줄도 센다)', () => {
    const b = bench(roomOf([1, 2], { seats: [seat(1), seat(2, { lostAt: T0 })] }, [conn(1)]));
    for (let i = 0; i < ROOM_MAX - 2; i++) b.say(1, { t: 'ai', add: true });
    expect(b.view().ai).toEqual([0, 1, 2, 3, 4, 5]);
    ignored(b, 1, { t: 'ai', add: true });
  });

  it('방장만, 대기실에서만', () => {
    ignored(bench(roomOf([1, 2])), 2, { t: 'ai', add: true });
    ignored(bench(roomOf([1, 2], { ai: [0] })), 2, { t: 'ai', remove: 0 });
    ignored(bench(racing([1, 2], [1, 2])), 1, { t: 'ai', add: true });
  });
});

describe('채팅과 시각', () => {
  it('채팅은 보낸 사람까지 모두에게, 어느 단계든', () => {
    for (const room of [roomOf([1, 2]), racing([1, 2], [1, 2]), roomOf([1, 2], { phase: 'results', results: [] })]) {
      const b = bench(room);
      expect(b.say(2, { t: 'chat', text: 'ㄱㄱ?' })).toStrictEqual([{ x: 'send', to: 'all', msg: { t: 'chat', id: 2, nick: 'p2', text: 'ㄱㄱ?' } }]);
      expect(b.room.core).toBe(room.core);
    }
  });

  it('채팅의 욕설은 가려서 보낸다', () => {
    const [[, said]] = sends(bench(roomOf([1, 2])).say(2, { t: 'chat', text: '야 시발' })) as [[string, ServerMsg]];
    expect(said).toStrictEqual({ t: 'chat', id: 2, nick: 'p2', text: '야 ***' });
  });

  it('time은 그 소켓에만 답하고 방은 그대로다', () => {
    const b = bench(roomOf([1, 2])), { room } = b;
    b.pass(5 * MIN);
    expect(b.say(2, { t: 'time', c: 12.5 })).toStrictEqual([{ x: 'send', to: 'c2', msg: { t: 'time', c: 12.5, s: T0 + 5 * MIN } }]);
    expect(b.room).toBe(room);
  });

  it('모르는 소켓의 메시지와 끊김은 아무 일도 없다(소켓이 사라진 채 되살아난 방에서도)', () => {
    for (const b of [bench(roomOf([1, 2])), bench(roomOf([1, 2], {}, [conn(1)]))]) {
      ignored(b, 9, { t: 'chat', text: '안녕' });
      ignored(b, 9, { t: 'leave' });
      const { room } = b;
      expect(b.drop(9)).toStrictEqual([]);
      expect(b.room).toBe(room);
    }
  });

  it('출발 · 랩 · 결승 · 멈춤은 아직 아무 일도 하지 않는다(1.4)', () => {
    const b = bench(racing([1, 2], [1, 2]));
    ignored(bench(roomOf([1, 2])), 1, { t: 'start', without: [2] });
    ignored(b, 1, { t: 'lap', laps: 1, distance: 3300 });
    ignored(b, 1, { t: 'finish', ms: 121_000, bestLapMs: 60_000 });
    ignored(b, 2, { t: 'stop', distance: 5000 });
  });
});

const LEAVE: ClientMsg = { t: 'leave' };
/** 결과 단계의 방. */
const showing = (ids: number[], core: Partial<RoomCore> = {}, conns?: Conn[]): Room => roomOf(ids, { phase: 'results', raceNo: 1, race: raceOf(ids), results: [], ...core }, conns);

describe('끊김', () => {
  it('줄은 끊긴 채 남고 준비는 풀린다, 30초 뒤에 빠진다', () => {
    const b = bench(roomOf([1, 2, 3]));
    b.say(2, ON);
    const fx = b.drop(2);
    expect(heard(fx)).toEqual(['all:room']);
    expect(wakes(fx)).toEqual([T0 + LOST_MS]);
    expect(b.seat(2)).toMatchObject({ lost: true, ready: false });
    b.pass(LOST_MS - 1);
    expect(b.wake()).toStrictEqual([{ x: 'wake', at: T0 + LOST_MS }]); // 일찍 깨면 다시 맞춘다
    b.pass(1);
    expect(heard(b.wake())).toEqual(['all:room', 'all:notice-left-2']);
    expect(b.view().seats.map((s) => s.id)).toEqual([1, 3]);
  });

  it('30초 안에 돌아오면 줄이 이어지고 준비는 다시 해야 한다', () => {
    const b = bench(roomOf([1, 2]));
    b.say(2, ON);
    b.drop(2);
    b.pass(10 * SEC);
    const fx = b.fire(joinOf(2, { cid: 'new2' }));
    expect(heard(fx)).toEqual(['new2:welcome', 'c1:room']);
    expect(wakes(fx)).toEqual([T0 + IDLE_MS]);
    expect(b.seat(2)).toMatchObject({ lost: false, ready: false });
  });

  it('결과 화면에서도 30초', () => {
    const b = bench(showing([1, 2]));
    b.drop(2);
    b.pass(LOST_MS);
    b.wake();
    expect(b.seat(2)).toBeUndefined();
  });

  it('레이스 중에 달리던 사람은 판이 끝날 때까지 남고, 기다리던 사람은 30초 뒤에 빠진다', () => {
    const b = bench(racing([1, 2, 3], [1, 2]));
    b.drop(2);
    b.drop(3);
    b.pass(5 * MIN);
    b.wake();
    expect(b.view().seats.map((s) => [s.id, s.lost])).toEqual([[1, false], [2, true]]);
    expect(b.core.race!.runners.map((r) => r.out)).toEqual([false, false]); // 다시 이어 달릴 수 있다
  });

  it('레이스 중이라도 포기한 사람은 30초 뒤에 빠진다. 그 판의 줄은 그대로다', () => {
    const race = raceOf([1, 2]);
    race.runners[1]!.out = true;
    const b = bench(racing([1, 2], [1, 2], { race }));
    b.drop(2);
    b.pass(LOST_MS);
    b.wake();
    expect(b.seat(2)).toBeUndefined();
    expect(b.view().race).toStrictEqual(race);
  });

  it('소켓이 모두 사라진 채 되살아난 방: 끊긴 줄 모르던 자리도 누가 돌아온 때부터 30초를 센다', () => {
    const comes: RoomEvent[] = [joinOf(3, { cid: 'new3' }), { e: 'resume', cid: 'new3', hash: 'hash-3', build: '3.1', resume: { token: 't', hash: 'h' } }];
    for (const ev of comes) {
      const b = bench(roomOf([1, 2, 3], {}, []), T0 + 5 * MIN);
      const fx = b.fire(ev);
      expect(b.core.seats.map((s) => s.lostAt)).toEqual([b.now, b.now, null]);
      expect(wakes(fx)).toEqual([b.now + LOST_MS]);
      b.pass(LOST_MS);
      b.wake();
      expect(b.view()).toMatchObject({ hostId: 3, seats: [{ id: 3 }] });
    }
  });
});

describe('끊김 사건 없이 사라진 소켓', () => {
  it('하나만 사라져도 다른 사람의 메시지에 알아채, 채팅이 이어져도 30초 뒤에 치우고 방장을 넘긴다', () => {
    const b = bench(roomOf([1, 2], {}, [conn(2)]));
    b.say(2, { t: 'time', c: 1 });
    expect(b.core.seats[0]!.lostAt).toBeNull(); // 시각 재기는 아무것도 바꾸지 않는다
    expect(wakes(b.say(2, { t: 'chat', text: '어디 갔어?' }))).toEqual([T0 + LOST_MS]);
    b.pass(LOST_MS);
    b.wake();
    expect(b.view()).toMatchObject({ hostId: 2, seats: [{ id: 2 }] });
  });

  it('모두 사라진 방에서 알람이 울리면 닫지 않고 그때부터 끊긴 것으로 센다', () => {
    const b = bench(roomOf([1, 2], {}, []), T0 + IDLE_MS);
    expect(b.wake()).toStrictEqual([{ x: 'wake', at: b.now + LOST_MS }]);
    expect(b.core.seats.map((s) => s.lostAt)).toEqual([b.now, b.now]);
    expect(b.core.idleSince).toBe(b.now);
  });
});

describe('도배', () => {
  it('두 번까지는 닫기만 한다: 자리는 끊긴 줄로 남고 다시 이을 수 있다', () => {
    const b = bench(roomOf([1, 2]));
    b.say(2, ON);
    for (const n of [1, 2]) {
      const fx = b.flood(2);
      expect(closes(fx)).toEqual([['c2', CLOSE.flood]]);
      expect(heard(fx)).toEqual(['all:room']);
      expect(b.seat(2)).toMatchObject({ lost: true, ready: false });
      expect(b.core.seats[1]).toMatchObject({ floods: n, lostAt: T0 });
      expect(closes(b.fire(joinOf(2, { iat: 1000 + n })))).toEqual([]);
      expect(b.core.seats[1]!.floods).toBe(n);
    }
  });

  it('세 번째면 자리를 없애고 다시 들어오지 못한다', () => {
    const b = bench(roomOf([1, 2], { seats: [seat(1), seat(2, { floods: 2 })] }));
    const fx = b.flood(2);
    expect(closes(fx)).toEqual([['c2', CLOSE.flood]]);
    expect(heard(fx)).toEqual(['all:room', 'all:notice-kicked-2']);
    expect(closes(b.fire(joinOf(2)))).toEqual([['c2', CLOSE.kicked]]);
  });

  it('방장도 같다: 대기실이면 바로 넘기고, 레이스 중이면 멈춘 사람으로 남는다', () => {
    const seats = [seat(1, { floods: 2 }), seat(2)];
    const b = bench(roomOf([1, 2], { seats }));
    expect(heard(b.flood(1))).toEqual(['all:room', 'all:notice-kicked-1', 'all:notice-host-2']);
    const r = bench(racing([1, 2], [1, 2], { seats }));
    r.flood(1);
    expect(r.view()).toMatchObject({ hostId: 1, seats: [{ id: 2 }], race: { runners: [{ id: 1, out: true }, { id: 2, out: false }] } });
  });

  it('나갔다 들어오면 다시 센다', () => {
    const b = bench(roomOf([1, 2], { seats: [seat(1), seat(2, { floods: 2 })] }));
    b.say(2, LEAVE);
    b.fire(joinOf(2));
    expect(b.core.seats[1]!.floods).toBe(0);
  });

  it('모르는 소켓이면 아무 일도 없다', () => {
    const b = bench(roomOf([1, 2], {}, [conn(1)])), { room } = b;
    expect(b.flood(9)).toStrictEqual([]);
    expect(b.room).toBe(room);
  });
});

describe('나가기', () => {
  it('스스로 나가면 바로 빠지고 소켓은 1000으로 닫힌다', () => {
    const b = bench(roomOf([1, 2, 3]));
    const fx = b.say(2, LEAVE);
    expect(closes(fx)).toEqual([['c2', 1000]]);
    expect(heard(fx)).toEqual(['all:room', 'all:notice-left-2']);
    expect(b.view().seats.map((s) => s.id)).toEqual([1, 3]);
    // 닫힌 소켓의 뒤늦은 끊김
    expect(b.drop(2)).toStrictEqual([]);
  });

  it('달리다 나가면 그 판에는 멈춘 사람으로 남는다(이미 결승했으면 기록 그대로)', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3]));
    b.say(2, LEAVE);
    expect(b.seat(2)).toBeUndefined();
    expect(b.view().race!.runners.map((r) => [r.id, r.out])).toEqual([[1, false], [2, true], [3, false]]);
    const race = raceOf([1, 2]);
    race.runners[1]!.ms = 121_000;
    const done = bench(racing([1, 2], [1, 2], { race }));
    done.say(2, LEAVE);
    expect(done.view().race!.runners[1]).toMatchObject({ ms: 121_000, out: false });
  });

  it('자리가 없어진 뒤 옛 입장권으로는 다시 앉지 못한다', () => {
    const b = bench(roomOf([1]));
    b.fire(joinOf(2, { iat: 500 }));
    b.say(2, LEAVE);
    b.pass(30 * SEC);
    for (const iat of [499, 500]) expect(b.fire(joinOf(2, { iat }))).toStrictEqual([{ x: 'close', cid: 'c2', code: CLOSE.auth }]);
    expect(heard(b.fire(joinOf(2, { iat: 501 })))).toContain('c1:notice-joined-2');
  });

  it('그사이 다른 사람이 나가도 옛 입장권은 막힌다', () => {
    const b = bench(roomOf([1]));
    b.fire(joinOf(2, { iat: 500 }));
    b.fire(joinOf(3));
    b.say(2, LEAVE);
    b.pass(10 * SEC);
    b.say(3, LEAVE);
    b.pass(40 * SEC);
    expect(closes(b.fire(joinOf(2, { iat: 500 })))).toEqual([['c2', CLOSE.auth]]);
  });

  it('떠난 사람의 기억은 쌓이지 않는다(입장권은 60초짜리다)', () => {
    const b = bench(roomOf([1]));
    for (let id = 2; id < 40; id++) {
      b.fire(joinOf(id));
      b.say(id, LEAVE);
      b.pass(MIN);
    }
    expect(b.core.left.length).toBeLessThanOrEqual(3);
  });
});

describe('내보내기', () => {
  it('소켓을 kicked로 닫고 알리고, 다시 들어오지 못한다', () => {
    const b = bench(roomOf([1, 2, 3]));
    const fx = b.say(1, { t: 'kick', id: 2 });
    expect(closes(fx)).toEqual([['c2', CLOSE.kicked]]);
    expect(heard(fx)).toEqual(['all:room', 'all:notice-kicked-2']);
    expect(closes(b.fire(joinOf(2, { cid: 'new2' })))).toEqual([['new2', CLOSE.kicked]]);
    expect(closes(b.fire({ e: 'resume', cid: 'new2', hash: 'hash-2', build: '3.1', resume: { token: 't', hash: 'h' } }))).toEqual([['new2', CLOSE.auth]]);
  });

  it('끊긴 줄도 내보낸다', () => {
    const b = bench(roomOf([1, 2], { seats: [seat(1), seat(2, { lostAt: T0 })] }, [conn(1)]));
    expect(closes(b.say(1, { t: 'kick', id: 2 }))).toEqual([]);
    expect(b.seat(2)).toBeUndefined();
    expect(b.core.banned).toEqual([2]);
  });

  it('방장만, 자기 자신과 없는 사람은 안 된다', () => {
    ignored(bench(roomOf([1, 2, 3])), 2, { t: 'kick', id: 3 });
    ignored(bench(roomOf([1, 2])), 1, { t: 'kick', id: 1 });
    ignored(bench(roomOf([1, 2])), 1, { t: 'kick', id: 9 });
  });

  it('레이스 중에도 된다: 달리던 사람은 멈춘 사람으로 남는다', () => {
    const b = bench(racing([1, 2], [1, 2]));
    b.say(1, { t: 'kick', id: 2 });
    expect(b.view().seats.map((s) => s.id)).toEqual([1]);
    expect(b.view().race!.runners[1]).toMatchObject({ id: 2, out: true });
  });
});

describe('방장 승계', () => {
  it('방장이 나가면 바로, 준비했거나 화면을 보고 있는 사람 먼저 — 그다음 들어온 순서', () => {
    const next = (...conns: Partial<Conn>[]): number => {
      const b = bench(roomOf([1, 2, 3, 4], {}, [conn(1), ...conns.map((c, i) => conn(i + 2, c))]));
      expect(heard(b.say(1, LEAVE)).slice(1)).toEqual(['all:notice-left-1', `all:notice-host-${b.view().hostId}`]);
      return b.view().hostId;
    };
    expect(next({}, {}, {})).toBe(2);
    expect(next({ visible: false }, {}, {})).toBe(3);
    expect(next({ visible: false }, { visible: false }, { visible: false, ready: true })).toBe(4);
    expect(next({ visible: false }, { visible: false }, { visible: false })).toBe(2);
  });

  it('새 방장의 준비는 풀린다', () => {
    const b = bench(roomOf([1, 2, 3]));
    b.say(2, ON);
    b.say(3, ON);
    b.say(1, LEAVE);
    expect(b.view().seats.map((s) => [s.id, s.ready])).toEqual([[2, false], [3, true]]);
  });

  it('끊긴 방장은 30초를 기다린다', () => {
    const b = bench(roomOf([1, 2]));
    b.drop(1);
    b.pass(LOST_MS - 1);
    b.wake();
    expect(b.view().hostId).toBe(1);
    b.pass(1);
    expect(heard(b.wake())).toEqual(['all:room', 'all:notice-left-1', 'all:notice-host-2']);
    expect(b.view().hostId).toBe(2);
  });

  it('30초가 되는 순간 알람보다 먼저 누가 들어오거나 다시 이어도 넘긴다', () => {
    const comes: RoomEvent[] = [joinOf(3, { cid: 'new3' }), { e: 'resume', cid: 'new3', hash: 'hash-3', build: '3.1', resume: { token: 't', hash: 'h' } }];
    for (const ev of comes) {
      const b = bench(roomOf([1, 2, 3]));
      b.drop(1);
      b.pass(20 * SEC);
      b.drop(3);
      b.pass(10 * SEC);
      expect(heard(b.fire(ev))).toContain('all:notice-host-2');
      expect(b.view().hostId).toBe(2);
    }
  });

  it('끊긴 사람에게는 넘기지 않는다', () => {
    const b = bench(roomOf([1, 2, 3], { seats: [seat(1), seat(2, { lostAt: T0 }), seat(3)] }, [conn(1), conn(3)]));
    b.say(1, LEAVE);
    expect(b.view().hostId).toBe(3);
  });

  it('레이스와 결과 중에는 바뀌지 않고, 대기실로 돌아온 순간 정한다', () => {
    for (const room of [racing([1, 2], [1, 2]), showing([1, 2])]) {
      const b = bench(room);
      b.say(1, LEAVE);
      expect(b.view().hostId).toBe(1);
      const back = bench({ core: { ...b.core, phase: 'lobby', race: null, results: null }, conns: b.room.conns });
      back.wake();
      expect(back.view().hostId).toBe(2);
    }
  });

  it('이어진 사람이 없으면 그대로 두고, 누가 돌아오면 그 순간 정한다', () => {
    const b = bench(roomOf([1, 2]));
    b.drop(1);
    b.drop(2);
    b.pass(LOST_MS);
    b.wake();
    expect(b.view()).toMatchObject({ hostId: 1, seats: [] });
    const fx = b.fire(joinOf(2));
    expect(heard(fx)).toEqual(['c2:welcome', 'all:notice-host-2']);
    expect(sends(fx)[0]![1]).toMatchObject({ t: 'welcome', room: { hostId: 2 } });
  });

  it('빈 방에 방장이 먼저 돌아오면 그대로 방장이다', () => {
    const b = bench(roomOf([1]));
    b.say(1, LEAVE);
    b.pass(MIN);
    expect(heard(b.fire(joinOf(1)))).toEqual(['c1:welcome']);
    expect(b.view()).toMatchObject({ hostId: 1, seats: [{ id: 1, lost: false }] });
  });
});

describe('방 닫기', () => {
  const ended = (cids: string[]): Effect[] => [...cids.map((cid): Effect => ({ x: 'close', cid, code: CLOSE.ended })), { x: 'end' }];
  /** 다음에 깨울 시각까지 밀고 깨우기를 방이 끝날 때까지(몇 번 · 걸린 시간 · 마지막 할 일). */
  function sleepOut(b: ReturnType<typeof bench>): { ms: number; fx: Effect[] } {
    const from = b.now;
    for (let i = 0; i < 50; i++) {
      b.pass(nextWake(b.room, b.now)! - b.now);
      const fx = b.wake();
      if (fx.some((x) => x.x === 'end')) return { ms: b.now - from, fx };
    }
    throw new Error('끝나지 않는 방');
  }

  it('빈 방은 10분 뒤에 지운다: 마지막 사람이 끊기거나 나간 때부터', () => {
    for (const go of [(b: ReturnType<typeof bench>) => b.drop(1), (b: ReturnType<typeof bench>) => b.say(1, LEAVE)]) {
      const b = bench(roomOf([1]));
      b.pass(7 * MIN);
      go(b);
      expect(sleepOut(b)).toStrictEqual({ ms: EMPTY_MS, fx: ended([]) });
    }
  });

  it('레이스나 결과 중에 비어도 10분 뒤에 지운다', () => {
    for (const room of [racing([1], [1]), showing([1])]) {
      const b = bench(room);
      b.pass(MIN);
      b.drop(1);
      expect(sleepOut(b)).toStrictEqual({ ms: EMPTY_MS, fx: ended([]) });
    }
  });

  it('빈 방에 누가 돌아오면 다시 센다', () => {
    const b = bench(roomOf([1]));
    b.drop(1);
    b.pass(EMPTY_MS - 1);
    expect(wakes(b.fire(joinOf(1, { cid: 'c1' })))).toEqual([b.now + IDLE_MS]);
  });

  it('대기실에서 30분 동안 아무 메시지도 없으면 모두 닫고 지운다. 그때 core는 저장할 것이 없다', () => {
    const b = bench(roomOf([1, 2])), { core } = b;
    expect(sleepOut(b)).toStrictEqual({ ms: IDLE_MS, fx: ended(['c1', 'c2']) });
    expect(b.room.conns).toEqual([]);
    expect(b.core).toBe(core);
  });

  it('메시지가 오면 유휴를 다시 세되 1분에 한 번만 적는다', () => {
    const b = bench(roomOf([1, 2]));
    let saves = 0;
    for (let i = 0; i < 40 * 60; i++) { // 40분 동안 1초마다 채팅
      const { core } = b;
      b.say(2, { t: 'chat', text: 'ㅋ' });
      if (b.core !== core) saves++;
      b.pass(SEC);
    }
    expect(saves).toBe(39);
    const { ms } = sleepOut(b);
    expect(ms).toBeGreaterThan(IDLE_MS - MIN - 2 * SEC);
    expect(ms).toBeLessThanOrEqual(IDLE_MS);
  });

  it('레이스와 결과 중의 메시지는 유휴 시각을 적지 않는다(저장이 늘지 않게)', () => {
    for (const room of [racing([1, 2], [1, 2]), showing([1, 2])]) {
      const b = bench(room);
      b.pass(5 * MIN);
      b.say(2, { t: 'chat', text: 'ㅋ' });
      expect(b.core).toBe(room.core);
    }
  });

  it('시각 재기(time)는 유휴를 미루지 않는다(열어 두기만 한 탭도 30초마다 보낸다)', () => {
    const b = bench(roomOf([1]));
    b.pass(IDLE_MS - 1);
    b.say(1, { t: 'time', c: 1 });
    b.pass(1);
    expect(b.wake()).toStrictEqual(ended(['c1']));
  });

  it('레이스와 결과 중에는 유휴도 수명도 보지 않는다', () => {
    for (const room of [racing([1, 2], [1, 2]), showing([1, 2])]) {
      const b = bench(room);
      b.pass(LIFE_MS);
      expect(b.wake()).toStrictEqual([]);
    }
  });

  it('수명 6시간이 다하면 떠들고 있어도 닫는다', () => {
    const b = bench(roomOf([1], { idleSince: T0 + LIFE_MS - MIN }), T0 + LIFE_MS - 1);
    expect(b.wake()).toStrictEqual([{ x: 'wake', at: T0 + LIFE_MS }]);
    b.pass(1);
    expect(b.wake()).toStrictEqual(ended(['c1']));
  });
});

describe('알람', () => {
  it('깨울 시각이 바뀐 때만 알람을 다시 맞춘다', () => {
    const b = bench(roomOf([1, 2, 3]));
    expect(wakes(b.say(2, ON))).toEqual([]);
    expect(wakes(b.drop(2))).toEqual([T0 + LOST_MS]);
    b.pass(SEC);
    expect(wakes(b.drop(3))).toEqual([]);
    b.pass(LOST_MS - SEC);
    expect(wakes(b.wake())).toEqual([T0 + SEC + LOST_MS]);
  });

  it('울린 알람은 없어졌으니, 할 일이 없었어도 다음 것을 맞춘다', () => {
    expect(bench(roomOf([1])).wake()).toStrictEqual([{ x: 'wake', at: T0 + IDLE_MS }]);
  });
});
