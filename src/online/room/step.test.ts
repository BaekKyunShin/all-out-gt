import { describe, expect, it } from 'vitest';
import { CLOSE, ROOM_MAX } from './protocol';
import type { RoomView, ServerMsg } from './protocol';
import { bench, CAR, closes, CONFIG, conn, heard, ignored, joinOf, LEAVE, MIN, ON, raceOf, racing, roomOf, SEC, seat, sends, setTo, showing, T0, wakes } from './roomTestKit';
import { EMPTY_MS, gridOrder, IDLE_MS, LIFE_MS, LOST_MS, newRoom, nextWake, raceCapMs, RESULTS_MS, viewOf } from './state';
import type { Conn, Effect, Room, RoomEvent } from './state';

/** 친구 방 규칙: 입장 · 자리 · 준비 · 방장(출발부터 결과까지는 race.test.ts). */

type Bench = ReturnType<typeof bench>;

describe('모두에게 보이는 방', () => {
  it('자리마다 연결의 값(준비 · 자리 비움 · 버전)을 붙인다', () => {
    const room = roomOf([1, 2], {}, [conn(1), conn(2, { ready: true, away: 'loading', pct: 62, build: '3.2' })]);
    expect(viewOf(room)).toStrictEqual({
      code: '482913', hostId: 1, phase: 'lobby', raceNo: 0, config: CONFIG, grid: [1, 2], ai: [], race: null, results: null, resultsUntil: null,
      seats: [
        { id: 1, nick: 'p1', slot: 0, carId: 'car-a', paint: null, carClass: 'S', wins: 0, ready: false, away: null, pct: null, lost: false, build: '3.1' },
        { id: 2, nick: 'p2', slot: 1, carId: 'car-a', paint: null, carClass: 'S', wins: 0, ready: true, away: 'loading', pct: 62, lost: false, build: '3.2' },
      ],
    } satisfies RoomView);
  });

  it('이어진 소켓이 없는 자리는 끊긴 줄이고 버전은 비운다', () => {
    const [, gone] = viewOf(roomOf([1, 2], {}, [conn(1)])).seats;
    expect(gone).toMatchObject({ id: 2, lost: true, ready: false, away: null, pct: null, build: '' });
  });

  it('비밀은 새지 않는다: 토큰 해시 · 입장권 시각 · 내보낸 명단 · 떠난 사람', () => {
    const room = racing([1, 2], [1, 2], {
      seats: [seat(1, { lastIat: 777_001 }), seat(2, { lastIat: 777_002 })], banned: [888_001], left: [{ id: 888_002, iat: 777_003, at: T0, floods: 1 }],
    });
    const text = JSON.stringify(viewOf(room));
    for (const secret of ['hash-', 'win-', '777', '888', 'banned', 'left', 'iat', 'Iat', 'cid', 'floods']) expect(text).not.toContain(secret);
  });

  it('달리는 판과 결과를 싣는다(셈에만 쓰는 거리 · 끊긴 적은 빼고)', () => {
    const race = raceOf([2, 1], { deadlineMs: 151_000 });
    const results = [{ id: 2, nick: 'p2', rank: 1, ms: 121_000, bestLapMs: 60_000 }];
    const runner = (id: number) => ({ id, nick: `p${id}`, carId: 'car-a', paint: null, laps: 0, ms: null, bestLapMs: null, out: false });
    expect(viewOf(roomOf([1, 2], { phase: 'race', raceNo: 3, race }))).toMatchObject({ raceNo: 3 });
    expect(viewOf(roomOf([1, 2], { phase: 'race', race })).race).toStrictEqual({ ...race, runners: [runner(2), runner(1)] });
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

  it('달리던 사람의 줄은 판이 끝날 때까지 남기고(판의 상한에 깬다), 기다리던 사람은 30초', () => {
    const lost = (id: number): Room => racing([1, 2, 3], [1, 2], { seats: [1, 2, 3].map((n) => seat(n, { lostAt: n === id ? T0 : null })) }, [1, 2, 3].filter((n) => n !== id).map((n) => conn(n)));
    expect(nextWake(lost(2), T0)).toBe(T0 + raceCapMs(CONFIG.laps));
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

describe('자리 번호', () => {
  const slots = (b: ReturnType<typeof bench>) => b.view().seats.map((s) => [s.id, s.slot]);

  it('들어온 순서대로 0부터 여덟 자리', () => {
    const b = bench(newRoom('482913', CONFIG, T0));
    for (let id = 11; id <= 18; id++) b.fire(joinOf(id, { create: id === 11 }));
    expect(slots(b)).toEqual([11, 12, 13, 14, 15, 16, 17, 18].map((id, i) => [id, i]));
  });

  it('누가 나가도 남은 사람은 그대로이고, 다음 사람이 비어 있는 가장 작은 번호를 받는다', () => {
    const b = bench(roomOf([1, 2, 3, 4]));
    for (const id of [3, 2]) b.say(id, LEAVE);
    expect(slots(b)).toEqual([[1, 0], [4, 3]]);
    for (const id of [5, 6, 7]) b.fire(joinOf(id));
    expect(slots(b)).toEqual([[1, 0], [4, 3], [5, 1], [6, 2], [7, 4]]);
  });

  it('끊겼다 이어도(입장권 · 토큰) 다른 창이 이어받아도 그대로다. 끊긴 동안 남이 그 번호를 받지 않는다', () => {
    const b = bench(roomOf([1, 2, 3]));
    b.drop(2);
    b.fire(joinOf(4));
    expect(slots(b)).toEqual([[1, 0], [2, 1], [3, 2], [4, 3]]);
    b.fire(joinOf(2));
    b.drop(3);
    b.fire({ e: 'resume', cid: 'again3', hash: 'hash-3', build: '3.1', resume: { token: 'token-3b', hash: 'hash-3b' } });
    b.fire(joinOf(4, { cid: 'new4', iat: 1001, win: 'other' }));
    expect(slots(b)).toEqual([[1, 0], [2, 1], [3, 2], [4, 3]]);
  });

  it('30초가 지나 치워진 번호는 그 순간 들어오는 사람이 받는다', () => {
    const b = bench(roomOf([1, 2, 3]));
    b.drop(2);
    b.pass(LOST_MS);
    b.fire(joinOf(4));
    expect(slots(b)).toEqual([[1, 0], [3, 2], [4, 1]]);
  });

  it('한 판을 달리고 대기실로 돌아와도 그대로다', () => {
    const b = bench(showing([1, 2, 3], { seats: [seat(1, { slot: 5 }), seat(2, { slot: 0 }), seat(3)] }));
    b.pass(RESULTS_MS);
    b.wake();
    expect(b.view().phase).toBe('lobby');
    expect(slots(b)).toEqual([[1, 5], [2, 0], [3, 2]]);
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

describe('한 사람의 창 여럿: 어느 창이 자리를 쥐나', () => {
  /** 창 A로 들어왔다가 끊긴 사이 창 B로 들어온 사람 2. */
  function taken(): Bench {
    const b = bench(roomOf([1]));
    b.fire(joinOf(2, { cid: 'a', iat: 1000, win: 'A' }));
    b.fire({ e: 'drop', cid: 'a' });
    b.fire(joinOf(2, { cid: 'b', iat: 2000, win: 'B' }));
    return b;
  }

  it('처음 들어오는 창은 언제나 넘겨받는다', () => {
    const b = taken();
    expect(closes(b.fire(joinOf(2, { cid: 'c', iat: 3000, win: 'C' })))).toEqual([['b', CLOSE.replaced]]);
    expect(b.core.seats[1]).toMatchObject({ id: 2, win: 'C' });
  });

  it('들어온 적 있는 옛 창이 새 입장권으로 돌아와도 새 창의 자리는 가져가지 못한다(새 창이 잠깐 끊겼어도)', () => {
    const b = taken();
    const old = joinOf(2, { cid: 'a2', iat: 3000, win: 'A', again: true });
    const { room } = b;
    expect(b.fire(old)).toStrictEqual([{ x: 'close', cid: 'a2', code: CLOSE.replaced }]);
    expect(b.room).toBe(room);
    b.fire({ e: 'drop', cid: 'b' });
    b.pass(LOST_MS - 1);
    expect(closes(b.fire(old))).toEqual([['a2', CLOSE.replaced]]);
    // 새 창의 자리가 치워졌으면(30초) 옛 창이 앉는다
    b.pass(1);
    b.wake();
    expect(closes(b.fire(old))).toEqual([]);
    expect(b.core.seats[1]).toMatchObject({ id: 2, win: 'A', lostAt: null });
  });

  it('자리를 쥔 창은 새 입장권으로 와도 제 자리에 앉는다(환영을 놓쳐 새 토큰을 모르는 창)', () => {
    const b = taken();
    expect(closes(b.fire(joinOf(2, { cid: 'b2', iat: 3000, win: 'B', again: true })))).toEqual([['b', CLOSE.replaced]]);
    expect(b.room.conns.map((c) => c.cid)).toEqual(['c1', 'b2']);
  });

  it('까닭은 화면이 할 일에 맞는 것부터: 내보냄 → 다른 창이 이어받음 → 이미 쓴 입장권', () => {
    const b = taken();
    expect(closes(b.fire(joinOf(2, { cid: 'x', iat: 1500, win: 'A', again: true })))).toEqual([['x', CLOSE.replaced]]);
    expect(closes(b.fire(joinOf(2, { cid: 'x', iat: 1500, win: 'B', again: true })))).toEqual([['x', CLOSE.auth]]);
    b.say(1, { t: 'kick', id: 2 });
    expect(closes(b.fire(joinOf(2, { cid: 'x', iat: 3000, win: 'A', again: true })))).toEqual([['x', CLOSE.kicked]]);
  });

  it('토큰으로 이어도 자리를 쥔 창은 그대로이고, 창 번호는 아무에게도 보이지 않는다', () => {
    const b = bench(roomOf([1]));
    b.fire(joinOf(2, { win: 'secret-win' }));
    const fx = b.fire({ e: 'resume', cid: 'new2', hash: 'hash-2', build: '3.1', resume: { token: 't', hash: 'h' } });
    expect(b.core.seats[1]!.win).toBe('secret-win');
    expect(JSON.stringify(fx)).not.toContain('secret-win');
  });
});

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

  it('등급 제한에 걸리는 차면 준비할 수 없다(no class — 그 소켓에만). 목록에 있는 등급이면 어느 것이든 된다', () => {
    const b = bench(roomOf([1, 2], { config: { ...CONFIG, classes: ['A', 'B'] } })), { room } = b;
    expect(sends(b.say(2, ON))).toStrictEqual([['c2', { t: 'no', why: 'class' }]]);
    ignored(b, 2, { t: 'ready', on: false }); // 푸는 것은 거절할 일이 아니다
    expect(b.room).toBe(room);
    for (const carClass of ['A', 'B']) {
      b.say(2, { ...CAR, carClass });
      b.say(2, ON);
      expect(b.seat(2), carClass).toMatchObject({ carClass, ready: true });
    }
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

  it('등급 제한을 걸거나 바꾸거나 없애도 모두의 준비가 풀린다(그대로 걸리지 않는 사람도)', () => {
    const b = bench(roomOf([1, 2], { seats: [seat(1), seat(2, { carClass: 'B' })] }));
    for (const classes of [['A', 'B'], ['B'], null]) {
      b.say(2, ON);
      expect(b.seat(2)!.ready).toBe(true);
      b.say(1, setTo({ classes }));
      expect(b.view().config.classes).toEqual(classes);
      expect(b.seat(2)!.ready).toBe(false);
    }
  });

  it('부딪히기만 바꿔도 모두의 준비가 풀린다', () => {
    const b = bench(roomOf([1, 2]));
    b.say(2, ON);
    b.say(1, setTo({ bump: false }));
    expect([b.view().config.bump, b.seat(2)!.ready]).toEqual([false, false]);
  });

  it('같은 값으로 다시 보내면 아무 일도 없다(등급 목록은 올 때마다 새 목록이다)', () => {
    for (const classes of [null, ['A', 'B']]) {
      const b = bench(roomOf([1, 2], { config: { ...CONFIG, classes }, seats: [seat(1), seat(2, { carClass: 'A' })] }));
      b.say(2, ON);
      ignored(b, 1, setTo({ classes: classes && [...classes] }));
      expect(b.seat(2)!.ready).toBe(true);
    }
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

  it('끊긴 지 30초가 지난 줄은 알람이 늦어도 AI 자리를 막지 않는다', () => {
    const b = bench(roomOf([1, 2, 3, 4, 5, 6, 7, 8]));
    b.drop(8);
    b.pass(LOST_MS - 1);
    b.say(1, { t: 'ai', add: true });
    expect(b.view().ai).toEqual([]);
    b.pass(1);
    b.say(1, { t: 'ai', add: true });
    expect(b.view()).toMatchObject({ ai: [0], seats: { length: 7 } });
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
});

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
    expect(b.core.race).toStrictEqual(race);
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

  it('알아챈 순간 남은 사람에게 끊긴 줄을 알린다(화면은 아직 이어진 줄 안다)', () => {
    for (const ev of [{ e: 'msg', cid: 'c1', msg: { t: 'chat', text: '가자' } }, { e: 'wake' }] satisfies RoomEvent[]) {
      const b = bench(roomOf([1, 2], {}, [conn(1)]));
      const room = sends(b.fire(ev)).find(([to, m]) => to === 'all' && m.t === 'room')?.[1];
      expect(room).toMatchObject({ room: { seats: [{ lost: false }, { lost: true }] } });
      expect(heard(b.say(1, { t: 'chat', text: '어디 갔어?' }))).toEqual(['all:chat']); // 한 번만
    }
    // 방장의 화면이 옛 줄에 머물면, 출발을 눌러도 없는 사람을 넣거나 빼며 계속 거절당한다
    const b = bench(roomOf([1, 2, 3], {}, [conn(1), conn(3, { ready: true })]));
    expect(heard(b.start(1, [2]))).toEqual(['all:room', 'c1:no']);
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

  it('도배로 내보낼 때도 사라진 소켓을 알아챈다: 빈 방은 이때부터 10분이다', () => {
    const b = bench(roomOf([1, 2], { seats: [seat(1), seat(2, { floods: 2 })] }, [conn(2)]), T0 + MIN);
    b.flood(2);
    expect(b.core.seats.map((s) => [s.id, s.lostAt])).toEqual([[1, b.now]]);
    b.pass(LOST_MS);
    b.wake();
    b.pass(EMPTY_MS - LOST_MS);
    expect(b.wake()).toStrictEqual([{ x: 'end' }]);
  });

  it('나갔다 들어와도 이어 센다 — 얼마를 쉬든, 끊긴 줄로 있다 치워졌든', () => {
    const b = bench(roomOf([1, 2, 3], { seats: [seat(1), seat(2, { floods: 1 }), seat(3)] }));
    b.say(2, LEAVE);
    b.pass(20 * MIN);
    b.say(3, LEAVE); // 떠난 사람의 기억은 다음 사람이 떠날 때 치운다
    b.fire(joinOf(2));
    b.flood(2);
    b.pass(LOST_MS);
    b.wake();
    expect(b.seat(2)).toBeUndefined();
    b.fire(joinOf(2, { iat: 2000 }));
    expect(b.core.seats[1]!.floods).toBe(2);
    b.flood(2);
    expect(b.core.banned).toEqual([2]);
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

  it('30초가 지났으면 알람이 늦어도 어떤 사건에든 넘긴다(아무도 출발할 수 없는 방이 되지 않게)', () => {
    const time = (b: Bench): Effect[] => b.say(2, { t: 'time', c: 1 });
    const comes = [time, (b: Bench) => b.say(3, { t: 'chat', text: '방장 어디 갔어?' }), (b: Bench) => b.drop(9)];
    for (const come of comes) {
      const b = bench(roomOf([1, 2, 3]));
      b.drop(1);
      b.pass(LOST_MS - 1);
      come(b);
      expect(b.view()).toMatchObject({ hostId: 1, seats: [{ id: 1, lost: true }, { id: 2 }, { id: 3 }] });
      b.pass(1);
      expect(heard(come(b)).filter((s) => s.startsWith('all:notice'))).toEqual(['all:notice-left-1', 'all:notice-host-2']);
      expect(b.view()).toMatchObject({ hostId: 2, seats: [{ id: 2 }, { id: 3 }] });
      const { room } = b;
      expect(heard(time(b))).toEqual(['c2:time']); // 한 번 정리했으면 더 할 일이 없다
      expect(b.room).toBe(room);
    }
  });

  it('그때 새 방장이 될 사람이 누른 것은 한 번에 먹는다', () => {
    const late = (): Bench => {
      const b = bench(roomOf([1, 2, 3], {}, [conn(1), conn(2), conn(3, { ready: true })]));
      b.drop(1);
      b.pass(90 * SEC);
      return b;
    };
    const go = late();
    expect(heard(go.start(2))).toEqual(['all:room', 'all:notice-left-1', 'all:notice-host-2', 'all:go']);
    expect(go.view().race!.runners.map((r) => r.id)).toEqual([2, 3]);
    const set = late();
    set.say(2, setTo({ laps: 3 }));
    expect(set.view()).toMatchObject({ hostId: 2, config: { laps: 3 } });
  });

  it('그때 돌아온 방장은 그대로 방장이고, 나가는 사람에게는 넘기지 않는다', () => {
    const late = (): Bench => {
      const b = bench(roomOf([1, 2, 3], { seats: [seat(1, { wins: 2 }), seat(2), seat(3)] }));
      b.drop(1);
      b.pass(90 * SEC);
      return b;
    };
    const comes: RoomEvent[] = [joinOf(1, { cid: 'new1' }), { e: 'resume', cid: 'new1', hash: 'hash-1', build: '3.1', resume: { token: 't', hash: 'h' } }];
    for (const ev of comes) {
      const b = late();
      expect(heard(b.fire(ev))).toEqual(['new1:welcome', 'c2:room', 'c3:room']);
      expect(b.view()).toMatchObject({ hostId: 1, seats: [{ id: 1, wins: 2, lost: false }, { id: 2 }, { id: 3 }] });
    }
    expect(heard(late().say(2, LEAVE))).toEqual(['all:room', 'all:notice-left-2', 'all:notice-left-1', 'all:notice-host-3']);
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
  const ended = (cids: string[], code: number = CLOSE.idle): Effect[] => [...cids.map((cid): Effect => ({ x: 'close', cid, code })), { x: 'end' }];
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
    const quiet = { idleSince: T0 - 5 * MIN };
    for (const room of [racing([1, 2], [1, 2], quiet), showing([1, 2], quiet)]) {
      const b = bench(room);
      b.pass(5 * SEC);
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

  it('닫을 시각이 지났어도 닫는 것은 알람이다: 그 전에 누가 말하면 이어 쓴다', () => {
    const b = bench(roomOf([1, 2]));
    b.pass(IDLE_MS);
    expect(heard(b.say(1, { t: 'time', c: 1 }))).toEqual(['c1:time']);
    expect(heard(b.say(2, { t: 'chat', text: '한 판 더?' }))).toEqual(['all:chat']);
    expect(b.wake()).toStrictEqual([{ x: 'wake', at: b.now + IDLE_MS }]);
  });

  it('레이스와 결과 중에는 유휴도 수명도 보지 않는다', () => {
    const old = { createdAt: T0 - LIFE_MS, idleSince: T0 - IDLE_MS };
    for (const room of [racing([1, 2], [1, 2], old), showing([1, 2], old)]) {
      const b = bench(room);
      b.wake();
      expect(b.room).toBe(room);
    }
  });

  it('수명 6시간이 다하면 떠들고 있어도 닫고, 오래 쉰 것과 다른 까닭을 댄다', () => {
    const b = bench(roomOf([1], { idleSince: T0 + LIFE_MS - MIN }), T0 + LIFE_MS - 1);
    expect(b.wake()).toStrictEqual([{ x: 'wake', at: T0 + LIFE_MS }]);
    b.pass(1);
    expect(b.wake()).toStrictEqual(ended(['c1'], CLOSE.expired));
  });

  it('알람이 늦어 둘 다 지났으면 먼저 온 때의 까닭이다', () => {
    for (const [idleSince, code] of [[T0 + LIFE_MS - IDLE_MS - 1, CLOSE.idle], [T0 + LIFE_MS - IDLE_MS + 1, CLOSE.expired]] as const)
      expect(bench(roomOf([1], { idleSince }), T0 + LIFE_MS + MIN).wake()).toStrictEqual(ended(['c1'], code));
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
