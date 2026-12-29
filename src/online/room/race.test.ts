import { describe, expect, it } from 'vitest';
import { CLOSE } from './protocol';
import type { RaceView } from './protocol';
import { bench, CAR, conn, CONFIG, heard, ignored, joinOf, LEAVE, MIN, ON, raceOf, racing, roomOf, seat, SEC, sends, setTo, showing, T0, wakes } from './roomTestKit';
import { EMPTY_MS, GONE_MS, IDLE_MS, LIFE_MS, LOST_MS, newRoom, nextWake, raceCapMs, RESULTS_MS } from './state';
import type { Conn, Effect, Room, RoomCore, RoomEvent, RoomMsg, Runner } from './state';

/** 친구 방 규칙: 출발 · 달리는 중 · 결승 · 결과 · 다시 대기실로. */

type Bench = ReturnType<typeof bench>;
/** 시각을 GO에서 ms 뒤로 옮긴다(racing이 지은 판의 GO는 T0). */
const to = (b: Bench, ms: number): void => b.pass(T0 + ms - b.now);
const LAP = { t: 'lap', laps: 1, distance: 3300 } as const;
const stop = (distance: number) => ({ t: 'stop', distance }) as const;
const finish = (ms: number, bestLapMs = 60_000) => ({ t: 'finish', ms, bestLapMs }) as const;
/** 아무 일도 없어야 하는 출발. */
const ignoredStart = (b: Bench, id = 1, without: number[] = []): void => {
  const { room } = b;
  expect(b.start(id, without)).toStrictEqual([]);
  expect(b.room).toBe(room);
};
const ids = (b: Bench) => b.view().seats.map((s) => s.id);
/** 그 판의 사람(셈에만 쓰는 칸까지). */
const runner = (b: Bench, id: number) => b.core.race!.runners.find((r) => r.id === id)!;

/** 대기실: 첫 사람이 방장이고 손님은 모두 준비했다. */
const lined = (ids: number[], core: Partial<RoomCore> = {}, conns: Conn[] = ids.map((id, i) => conn(id, { ready: i > 0 }))): Room => roomOf(ids, core, conns);

describe('출발', () => {
  it('판을 굳히고 모두에게 바뀐 방과 go를 보낸다', () => {
    const b = bench(lined([1, 2], { ai: [0, 2], seats: [seat(1), seat(2, { carId: 'car-b', paint: 5, carClass: 'A' })] }));
    const fx = b.start(1);
    const race: RaceView = {
      goAt: T0 + 7000, seed: 77, ai: [0, 2], aiClass: 'S', deadlineMs: null,
      runners: [
        { id: 1, nick: 'p1', carId: 'car-a', paint: null, laps: 0, ms: null, bestLapMs: null, out: false },
        { id: 2, nick: 'p2', carId: 'car-b', paint: 5, laps: 0, ms: null, bestLapMs: null, out: false },
      ],
    };
    expect(b.view()).toMatchObject({ phase: 'race', results: null });
    expect(sends(fx)).toStrictEqual([['all', { t: 'room', room: b.view() }], ['all', { t: 'go', race, now: T0 }]]);
    expect(b.view().race).toStrictEqual(race);
    expect(b.core.raceNo).toBe(1);
  });

  it('차와 색은 출발 때의 것이다: 그 뒤에 색이나 차를 바꾸거나 나가도 이 판에는 그대로이고, 바꾼 것은 다음 판에 쓴다', () => {
    const b = bench(lined([1, 2, 3], { seats: [seat(1, { paint: 0x111111 }), seat(2, { paint: 0x222222 }), seat(3)] }));
    b.start(1);
    const looks = () => b.view().race!.runners.map((r) => [r.id, r.carId, r.paint]);
    const start = [[1, 'car-a', 0x111111], [2, 'car-a', 0x222222], [3, 'car-a', null]];
    expect(looks()).toEqual(start);
    b.say(1, { t: 'car', carId: 'car-a', paint: 0xabcdef, carClass: 'S' });
    b.say(3, CAR);
    b.say(2, LEAVE);
    b.fire(joinOf(4, { car: { carId: 'car-c', paint: 7, carClass: 'S' } }));
    expect(looks()).toEqual(start);
    // 모두 끝나 결과가 뜬 동안에도
    b.say(1, { t: 'stop', distance: 10 });
    b.say(3, { t: 'stop', distance: 5 });
    expect(b.view().phase).toBe('results');
    expect(looks()).toEqual(start);
    expect([b.seat(1)!.paint, b.seat(3)!.carId]).toEqual([0xabcdef, 'car-b']);
    b.pass(RESULTS_MS);
    b.wake();
    for (const id of [3, 4]) b.say(id, ON);
    b.start(1);
    expect(looks()).toEqual(expect.arrayContaining([[1, 'car-a', 0xabcdef], [3, 'car-b', CAR.paint], [4, 'car-c', 7]]));
  });

  it('방장이, 대기실에서만(그 밖은 조용히 무시)', () => {
    for (const [room, id] of [[lined([1, 2]), 2], [racing([1, 2], [1, 2]), 1], [showing([1, 2]), 1], [lined([1, 2]), 9]] as const) {
      const b = bench(room);
      expect(b.start(id)).toStrictEqual([]);
      expect(b.room).toBe(room);
    }
  });

  it('준비하지 않은 사람과 끊긴 사람은 빼고 달린다. 아직인 사람은 이어진 사람만 센다', () => {
    const seats = [1, 2, 3, 4].map((id) => seat(id, { lostAt: id === 4 ? T0 : null }));
    const b = bench(lined([1, 2, 3, 4], { seats }, [conn(1), conn(2, { ready: true }), conn(3)]));
    expect(heard(b.start(1, [3]))).toEqual(['all:room', 'all:go']);
    expect(b.view().race!.runners.map((r) => r.id)).toEqual([1, 2]);
  });

  it('끊김 사건 없이 소켓이 사라진 자리도 이때 끊긴 것으로 적는다(30초 뒤에 치워지게)', () => {
    const b = bench(lined([1, 2, 3], {}, [conn(1), conn(2, { ready: true })]));
    expect(wakes(b.start(1))).toEqual([T0 + LOST_MS]);
    expect(b.view().race!.runners.map((r) => r.id)).toEqual([1, 2]);
  });

  it('출발 자리는 다음 판의 차례에서 달릴 사람만', () => {
    const b = bench(lined([1, 2, 3, 4], { lastOrder: [3, 1, 2] }, [conn(1), conn(2), conn(3, { ready: true }), conn(4, { ready: true })]));
    expect(b.view().grid).toEqual([4, 2, 1, 3]);
    b.start(1, [2]);
    expect(b.view().race!.runners.map((r) => r.id)).toEqual([4, 1, 3]);
  });

  it('AI 등급은 방장 차의 것이다(제한이 있어도 — 더 높은 등급을 고를 수 있는 방이라도)', () => {
    const seats = [seat(1, { carClass: 'B' }), seat(2, { carClass: 'A' })];
    for (const classes of [null, ['A', 'B']]) {
      const b = bench(lined([1, 2], { seats, config: { ...CONFIG, classes } }));
      b.start(1);
      expect(b.view().race!.aiClass).toBe('B');
    }
  });

  it('모두의 준비를 풀고, 유휴를 다시 센다', () => {
    const b = bench(lined([1, 2, 3]));
    b.pass(5 * MIN);
    b.start(1);
    expect(b.view().seats.map((s) => s.ready)).toEqual([false, false, false]);
    expect(b.core.idleSince).toBe(b.now);
  });

  it('굳힌 뒤에 차를 바꾸거나 누가 들어와 AI가 줄어도 그 판은 그대로다', () => {
    const b = bench(lined([1, 2], { ai: [0, 1, 2, 3, 4, 5] }));
    b.start(1);
    const { race } = b.view();
    b.say(2, CAR);
    b.fire(joinOf(3));
    expect(b.view().ai).toEqual([0, 1, 2, 3, 4]);
    expect(b.view().race).toStrictEqual(race);
    expect(race).toMatchObject({ ai: [0, 1, 2, 3, 4, 5], runners: [{ id: 1 }, { id: 2, carId: 'car-a' }] });
  });
});

describe('출발을 거절함', () => {
  const no = (b: Bench, ...args: Parameters<Bench['start']>) => {
    const { room } = b, fx = b.start(...args);
    expect(b.room).toBe(room);
    expect(wakes(fx)).toEqual([]);
    return sends(fx);
  };
  const says = (why: string) => [['c1', { t: 'no', why }]];
  const UP_TO_A = { ...CONFIG, classes: ['A', 'B'] };

  it('unready: 방장이 본 아직인 사람과 지금이 다르면(차례는 상관없다)', () => {
    const some = () => bench(lined([1, 2, 3, 4], {}, [conn(1), conn(2, { ready: true }), conn(3), conn(4)]));
    for (const without of [[], [3], [3, 4, 2], [3, 2], [3, 3]]) expect(no(some(), 1, without)).toStrictEqual(says('unready'));
    expect(heard(some().start(1, [4, 3]))).toContain('all:go');
  });

  it('출발과 같은 순간에 누가 들어오거나 준비를 풀거나 끊기면 다시 묻는다', () => {
    const came = bench(lined([1, 2]));
    came.fire(joinOf(3));
    expect(no(came, 1)).toStrictEqual(says('unready'));
    const undone = bench(lined([1, 2, 3]));
    undone.say(3, { t: 'ready', on: false });
    expect(no(undone, 1)).toStrictEqual(says('unready'));
    const gone = bench(lined([1, 2, 3], {}, [conn(1), conn(2, { ready: true }), conn(3)]));
    gone.drop(3);
    expect(no(gone, 1, [3])).toStrictEqual(says('unready'));
  });

  it('출발이 먼저 닿으면 들어온 사람은 기다리는 사람이다', () => {
    const b = bench(lined([1, 2]));
    b.start(1);
    b.fire(joinOf(3));
    expect(b.view().race!.runners.map((r) => r.id)).toEqual([1, 2]);
    expect(b.seat(3)).toMatchObject({ ready: false, lost: false });
  });

  it('alone: 달릴 사람이 둘이 안 되면(AI가 있어도)', () => {
    expect(no(bench(lined([1])), 1)).toStrictEqual(says('alone'));
    expect(no(bench(lined([1, 2], { ai: [0, 1] }, [conn(1), conn(2)])), 1, [2])).toStrictEqual(says('alone'));
  });

  it('class: 제한에 걸리는 차가 있으면(방장 차도 본다). 달리지 않는 사람의 차는 보지 않는다', () => {
    const room = (...classes: string[]) =>
      bench(lined([1, 2, 3], { config: UP_TO_A, seats: classes.map((carClass, i) => seat(i + 1, { carClass })) }, [conn(1), conn(2, { ready: true }), conn(3)]));
    expect(no(room('S', 'A', 'B'), 1, [3])).toStrictEqual(says('class'));
    expect(no(room('A', 'S', 'B'), 1, [3])).toStrictEqual(says('class'));
    expect(heard(room('A', 'B', 'S').start(1, [3]))).toContain('all:go');
  });

  it('build: 달릴 사람의 버전이 섞이면. 달리지 않는 사람의 버전은 보지 않는다', () => {
    expect(no(bench(lined([1, 2], {}, [conn(1), conn(2, { ready: true, build: '3.2' })])), 1)).toStrictEqual(says('build'));
    const b = bench(lined([1, 2, 3], {}, [conn(1), conn(2, { ready: true }), conn(3, { build: '3.2' })]));
    expect(heard(b.start(1, [3]))).toContain('all:go');
  });

  it('budget: 하루 예산이 다했으면', () => {
    expect(no(bench(lined([1, 2])), 1, [], { barred: true })).toStrictEqual(says('budget'));
  });

  it('여럿이 겹치면 방장이 바로 풀 수 있는 것부터: unready → alone → class → build → budget', () => {
    const wrong = { config: UP_TO_A, seats: [seat(1), seat(2)] };
    const barred = { barred: true };
    expect(no(bench(lined([1, 2], wrong, [conn(1), conn(2, { build: '3.2' })])), 1, [], barred)).toStrictEqual(says('unready'));
    expect(no(bench(lined([1, 2], wrong, [conn(1), conn(2, { build: '3.2' })])), 1, [2], barred)).toStrictEqual(says('alone'));
    expect(no(bench(lined([1, 2], wrong, [conn(1), conn(2, { ready: true, build: '3.2' })])), 1, [], barred)).toStrictEqual(says('class'));
    expect(no(bench(lined([1, 2], {}, [conn(1), conn(2, { ready: true, build: '3.2' })])), 1, [], barred)).toStrictEqual(says('build'));
  });

  it('거절당한 출발도 방에 사람이 있다는 뜻이라 유휴를 다시 센다', () => {
    const b = bench(lined([1]));
    b.pass(5 * MIN);
    b.start(1);
    expect(b.core.idleSince).toBe(b.now);
  });
});

describe('랩', () => {
  it('마친 랩을 모두에게 알리고 거리를 적는다. 같은 것을 다시 보내면 아무 일도 없다', () => {
    const b = bench(racing([1, 2], [1, 2]));
    to(b, 60_000);
    expect(heard(b.say(2, LAP))).toEqual(['all:room']);
    expect(runner(b, 2)).toMatchObject({ laps: 1, distance: 3300 });
    ignored(b, 2, LAP);
  });

  it('랩 수가 늘 때만 적는다: 거리만 조금씩 늘려 보내도 저장하지 않는다', () => {
    const b = bench(racing([1, 2], [1, 2]));
    to(b, 60_000);
    ignored(b, 2, { t: 'lap', laps: 0, distance: 1000 });
    b.say(2, LAP);
    for (let i = 1; i <= 3; i++) ignored(b, 2, { ...LAP, distance: 3300 + i });
    b.say(2, { t: 'lap', laps: 2, distance: 6600 });
    ignored(b, 2, { t: 'lap', laps: 5, distance: 9000 }); // 방 설정의 랩 수까지다
    expect(runner(b, 2)).toMatchObject({ laps: 2, distance: 6600 });
  });

  it('랩과 거리는 줄지 않고, 랩은 방 설정의 랩 수를 넘지 않는다', () => {
    const b = bench(racing([1, 2], [1, 2]));
    to(b, 60_000);
    b.say(2, { t: 'lap', laps: 5, distance: 6600 });
    expect(runner(b, 2)).toMatchObject({ laps: 2, distance: 6600 });
    ignored(b, 2, LAP);
  });

  it('GO 뒤에, 달리는 사람만', () => {
    const race = raceOf([1, 2, 3, 4]);
    Object.assign(race.runners[1]!, { ms: 50_000 });
    Object.assign(race.runners[2]!, { out: true });
    const b = bench(racing([1, 2, 3, 4, 5], [], { race }));
    ignored(b, 1, LAP);
    to(b, 60_000);
    for (const id of [2, 3, 5]) ignored(b, id, LAP);
    ignored(bench(roomOf([1, 2])), 1, LAP);
    const shown = bench(showing([1, 2]));
    to(shown, 5000);
    ignored(shown, 1, LAP);
  });
});

describe('멈춤', () => {
  it('마감 · 포기 · 새로 고침: 멈춘 사람이 되고, 거리는 이미 아는 값보다 작아지지 않는다', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3]));
    to(b, 60_000);
    b.say(2, LAP);
    expect(heard(b.say(2, stop(0)))).toEqual(['all:room']);
    expect(runner(b, 2)).toMatchObject({ out: true, distance: 3300 });
    b.say(3, stop(5120.5));
    expect(runner(b, 3)).toMatchObject({ out: true, distance: 5120.5 });
    ignored(b, 3, stop(6000));
  });

  it('신호등 앞에서도 포기할 수 있다(출발선 뒤의 음수 거리는 0으로 친다)', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3], { race: raceOf([1, 2, 3], { goAt: T0 + 7000 }) }));
    b.say(2, stop(-8));
    expect(runner(b, 2)).toMatchObject({ out: true, distance: 0 });
  });

  it('결승한 사람과 달리지 않는 사람의 멈춤은 무시한다', () => {
    const race = raceOf([1, 2]);
    Object.assign(race.runners[1]!, { ms: 50_000 });
    const b = bench(racing([1, 2, 3], [], { race }));
    to(b, 60_000);
    for (const id of [2, 3]) ignored(b, id, stop(100));
    ignored(bench(roomOf([1, 2])), 1, stop(100));
    ignored(bench(showing([1, 2])), 1, stop(100));
  });
});

describe('결승', () => {
  /** 셋이 달리는 판. 마지막 한 명은 끝까지 달려 판이 열려 있다. */
  const three = () => bench(racing([1, 2, 3], [1, 2, 3]));

  it('첫 결승이 마감을 정하고, 모두에게 바뀐 방과 finish를 보낸다', () => {
    const b = three();
    to(b, 121_100);
    const fx = b.say(2, finish(121_000.4, 60_100.2));
    expect(sends(fx)).toStrictEqual([['all', { t: 'room', room: b.view() }], ['all', { t: 'finish', id: 2, ms: 121_000.4, deadlineMs: 171_000.4 }]]);
    expect(b.view().race).toMatchObject({ deadlineMs: 171_000.4, runners: [{ id: 1, ms: null }, { id: 2, laps: 2, ms: 121_000.4, bestLapMs: 60_100.2, out: false }, { id: 3 }] });
  });

  // 30초로 굳어 있을 때는 기본 두 바퀴에서도 B 등급 차를 고른 친구가 똑같이 잘 달리고도 「완주 못 함」이 됐다(2026-12-28 검토: 36가지 가운데 28가지).
  it.each([[1, 30], [2, 50], [3, 75], [4, 100], [5, 125]])('나머지를 기다리는 시간은 랩 수를 따른다: %i랩이면 %i초', (laps, seconds) => {
    const b = bench(racing([1, 2], [1, 2], { config: { ...CONFIG, laps } }));
    to(b, 121_000);
    b.say(1, finish(121_000));
    expect(b.view().race!.deadlineMs).toBe(121_000 + seconds * SEC);
  });

  it('둘째부터는 마감이 그대로다: 더 빠른 기록이 늦게 와도', () => {
    const b = three();
    to(b, 121_100);
    b.say(2, finish(121_000));
    to(b, 123_000);
    expect(sends(b.say(3, finish(119_000)))[1]).toStrictEqual(['all', { t: 'finish', id: 3, ms: 119_000, deadlineMs: 171_000 }]);
    expect(b.view().race!.deadlineMs).toBe(171_000);
  });

  it('한 번만, 달리는 사람만, GO 뒤에만', () => {
    const b = three();
    ignored(b, 1, finish(1000, 1000));
    to(b, 121_100);
    b.say(2, finish(121_000));
    ignored(b, 2, finish(120_000));
    b.say(1, stop(100));
    ignored(b, 1, finish(121_000));
    ignored(bench(roomOf([1, 2])), 1, finish(121_000));
    const shown = bench(showing([1, 2]));
    to(shown, 5000);
    ignored(shown, 1, finish(5000, 5000));
  });

  /** at에 닿은 ms가 적히는 기록. */
  const recorded = (at: number, ms: number, best: number) => {
    const b = three();
    to(b, at);
    b.say(2, finish(ms, best));
    return [runner(b, 2).ms, runner(b, 2).bestLapMs];
  };

  it('아직 오지 않은 시각(온 시각보다 2초 넘게 뒤)이면 온 시각을 쓴다', () => {
    expect(recorded(121_000, 123_000, 60_000)).toEqual([123_000, 60_000]);
    expect(recorded(121_000, 123_000.1, 60_000)).toEqual([121_000, 60_000]);
  });

  it('보고가 아무리 늦게 닿아도 제 기록이다', () => {
    expect(recorded(155_000, 115_000, 57_000)).toEqual([115_000, 57_000]);
  });

  it('최고 랩은 기록보다 길 수 없다', () => {
    expect(recorded(60_000, 90_000, 90_000)).toEqual([60_000, 60_000]);
    expect(recorded(60_000, 59_900, 59_900.9)).toEqual([59_900, 59_900]);
  });

  it('늦게 닿은 첫 결승이면 마감은 닿은 때부터 적어도 10초 뒤다', () => {
    const b = three();
    to(b, 180_000);
    b.say(2, finish(121_000));
    expect(b.view().race).toMatchObject({ deadlineMs: 190_000, runners: [{}, { ms: 121_000 }, {}] });
  });

  it('마감을 넘긴 기록은 완주가 아니라 멈춘 것이다(마감과 같으면 완주)', () => {
    const late = (ms: number) => {
      const b = three();
      to(b, 121_000);
      b.say(1, finish(121_000));
      to(b, 172_000);
      return { fx: heard(b.say(2, finish(ms))), row: runner(b, 2) };
    };
    expect(late(171_000)).toMatchObject({ fx: ['all:room', 'all:finish'], row: { ms: 171_000, out: false } });
    expect(late(171_000.1)).toMatchObject({ fx: ['all:room'], row: { ms: null, bestLapMs: null, out: true } });
  });
});

describe('판 도중에 끊기거나 나감', () => {
  it('다시 이으면(토큰이든 새 창이든) 이어 달린다', () => {
    const comes: RoomEvent[] = [joinOf(2, { cid: 'c2' }), { e: 'resume', cid: 'c2', hash: 'hash-2', build: '3.1', resume: { token: 't', hash: 'h' } }];
    for (const ev of comes) {
      const b = bench(racing([1, 2], [1, 2]));
      to(b, 60_000);
      b.drop(2);
      expect(runner(b, 2).out).toBe(false);
      b.pass(3000);
      b.fire(ev);
      expect(heard(b.say(2, LAP))).toEqual(['all:room']);
    }
  });

  it('달리는 중에 새로 고친 사람은 들어오자마자 멈춘다: 그 판은 못 하지만 자리와 거리는 남는다', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3], { seats: [seat(1), seat(2, { wins: 1 }), seat(3)] }));
    to(b, 60_000);
    b.say(2, LAP);
    b.fire(joinOf(2, { cid: 'new2' }));
    b.fire({ e: 'msg', cid: 'new2', msg: stop(0) });
    expect(runner(b, 2)).toMatchObject({ out: true, laps: 1, distance: 3300 });
    expect(b.seat(2)).toMatchObject({ wins: 1, lost: false });
  });
});

describe('판의 끝', () => {
  it('마지막 사람이 결승하거나 멈추거나 나가면 그 자리에서 끝난다', () => {
    const ends: ((b: Bench) => Effect[])[] = [(b) => b.say(2, finish(125_000)), (b) => b.say(2, stop(6000)), (b) => b.say(2, LEAVE), (b) => b.say(1, { t: 'kick', id: 2 })];
    for (const end of ends) {
      const b = bench(racing([1, 2], [1, 2]));
      to(b, 121_000);
      b.say(1, finish(121_000));
      expect(b.view().phase).toBe('race');
      to(b, 125_000);
      const fx = end(b);
      expect(b.view().phase).toBe('results');
      expect(heard(fx)[0]).toBe('all:room');
      expect(wakes(fx)).toEqual([b.now + RESULTS_MS]);
    }
  });

  it('마감이 지나도 늦게 닿는 보고를 5초 기다린다', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3]));
    to(b, 121_000);
    expect(wakes(b.say(1, finish(121_000.4)))).toEqual([T0 + 176_001]); // 알람은 정수 ms로만 맞출 수 있다
    to(b, 175_900);
    b.say(2, finish(171_000));
    expect(b.view().phase).toBe('race');
    to(b, 176_001);
    b.wake();
    expect(b.view().results!.map((r) => [r.id, r.ms])).toEqual([[1, 121_000.4], [2, 171_000], [3, null]]);
    // 끝난 뒤에 닿은 보고
    ignored(b, 3, finish(150_000));
    ignored(b, 3, stop(6000));
  });

  it('아무도 들어오지 못하면 랩마다 4분(길어야 20분)에서 끝난다', () => {
    for (const [laps, min] of [[1, 4], [2, 8], [5, 20], [9, 20]] as const) {
      const b = bench(racing([1, 2], [1, 2], { config: { ...CONFIG, laps } }));
      expect(raceCapMs(laps)).toBe(min * MIN);
      expect(nextWake(b.room, b.now)).toBe(T0 + min * MIN);
      b.pass(min * MIN - 1);
      b.wake();
      expect(b.view().phase).toBe('race');
      b.pass(1);
      b.wake();
      expect(b.view()).toMatchObject({ phase: 'results', results: [{ rank: 1, ms: null }, { rank: 2, ms: null }] });
    }
  });

  it('상한 바로 앞에서 1등이 들어와도 알린 마감은 지킨다', () => {
    const b = bench(racing([1, 2], [1, 2]));
    to(b, 8 * MIN - 1000);
    b.say(1, finish(8 * MIN - 1000));
    to(b, 8 * MIN + 20_000);
    b.wake();
    b.say(2, finish(8 * MIN + 20_000));
    expect(b.view().results!.map((r) => r.ms)).toEqual([479_000, 500_000]);
  });

  it('끊긴 사람은 15초를 기다려 준다: 그 안에 돌아오면 판이 이어지고, 아니면 끝난다', () => {
    const lost = () => {
      const b = bench(racing([1, 2], [1, 2]));
      to(b, 120_000);
      expect(wakes(b.drop(2))).toEqual([]); // 1이 달리는 동안은 끊긴 사람 때문에 깨울 일이 없다
      to(b, 121_000);
      expect(wakes(b.say(1, finish(121_000)))).toEqual([T0 + 135_000]);
      return b;
    };
    const back = lost();
    to(back, 134_000);
    expect(wakes(back.fire(joinOf(2)))).toEqual([T0 + 176_000]);
    back.say(2, finish(119_000));
    expect(back.view().results!.map((r) => [r.id, r.rank, r.ms])).toEqual([[2, 1, 119_000], [1, 2, 121_000]]);
    const gone = lost();
    to(gone, 135_000);
    gone.wake();
    expect(gone.view().results!.map((r) => [r.id, r.ms])).toEqual([[1, 121_000], [2, null]]);
  });

  it('끊긴 지 이미 15초가 지났으면 남은 사람이 들어오는 순간 끝난다', () => {
    const b = bench(racing([1, 2], [1, 2]));
    b.drop(2);
    to(b, 121_000);
    b.say(1, finish(121_000));
    expect(b.view().phase).toBe('results');
  });
});

describe('결과', () => {
  /** 넘긴 사람들의 판을 끝낸 방. */
  const over = (rows: Partial<Runner>[], core: Partial<RoomCore> = {}, conns?: Conn[]) => {
    const ids = rows.map((_, i) => i + 1), race = raceOf(ids, { deadlineMs: 151_000 });
    rows.forEach((r, i) => Object.assign(race.runners[i]!, r));
    const b = bench(racing(ids, [], { race, ...core }, conns));
    to(b, 156_000);
    b.wake();
    return b;
  };
  const ranks = (b: Bench) => b.view().results!.map((r) => [r.id, r.rank]);

  it('완주자는 기록 순, 그 아래 「완주 못 함」은 달린 거리 순', () => {
    const b = over([{ distance: 3300, laps: 1 }, { ms: 125_000, bestLapMs: 61_000 }, { out: true, distance: 5120, laps: 1 }, { ms: 121_000, bestLapMs: 60_000 }]);
    expect(b.view().results).toStrictEqual([
      { id: 4, nick: 'p4', rank: 1, ms: 121_000, bestLapMs: 60_000 },
      { id: 2, nick: 'p2', rank: 2, ms: 125_000, bestLapMs: 61_000 },
      { id: 3, nick: 'p3', rank: 3, ms: null, bestLapMs: null },
      { id: 1, nick: 'p1', rank: 4, ms: null, bestLapMs: null },
    ]);
    expect(b.core.lastOrder).toEqual([4, 2, 3, 1]);
  });

  it('마감을 넘겨 들어온 사람은 코스를 다 돌았으니 「완주 못 함」의 맨 앞이다', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3]));
    to(b, 121_000);
    b.say(1, finish(121_000));
    b.say(2, LAP);
    to(b, 151_000);
    b.say(3, stop(6500));
    to(b, 152_000);
    b.say(2, finish(152_000));
    expect(ranks(b)).toEqual([[1, 1], [2, 2], [3, 3]]);
  });

  it('0.5ms 안은 같은 순위이고 다음 숫자를 건너뛴다. 이어진 차이가 쌓이지 않게 그 순위의 첫 사람과 견준다', () => {
    expect(ranks(over([{ ms: 121_000.5 }, { ms: 121_000 }, { ms: 122_000 }]))).toEqual([[2, 1], [1, 1], [3, 3]]);
    expect(ranks(over([{ ms: 121_000 }, { ms: 121_000.4 }, { ms: 121_000.8 }, { ms: 121_001.2 }]))).toEqual([[1, 1], [2, 1], [3, 3], [4, 3]]);
  });

  it('1등의 우승이 하나 는다(공동이면 모두)', () => {
    const b = over([{ ms: 121_000 }, { ms: 121_000.3 }, { ms: 121_002 }], { seats: [seat(1, { wins: 2 }), seat(2), seat(3, { wins: 1 })] });
    expect(b.view().seats.map((s) => s.wins)).toEqual([3, 1, 1]);
  });

  it('아무도 완주하지 못했으면 우승도 없다', () => {
    expect(over([{ distance: 6000 }, { out: true }]).view().seats.map((s) => s.wins)).toEqual([0, 0]);
  });

  it('결승하고 나간 사람은 결과에는 있고 자리에는 없다', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3]));
    to(b, 121_000);
    b.say(2, finish(121_000));
    b.say(2, LEAVE);
    b.say(1, stop(6000));
    b.say(3, stop(5000));
    expect(ranks(b)).toEqual([[2, 1], [1, 2], [3, 3]]);
    expect(b.view().seats.map((s) => [s.id, s.wins])).toEqual([[1, 0], [3, 0]]);
  });

  it('결과를 보이는 동안에도 판은 싣고, 들어오지 못한 사람은 모두 멈춘 사람이다', () => {
    const b = over([{ ms: 121_000 }, { distance: 6000 }]);
    expect(b.view().race).toMatchObject({ goAt: T0, deadlineMs: 151_000, runners: [{ ms: 121_000, out: false }, { ms: null, out: true }] });
  });
});

describe('다시 대기실', () => {
  it('결과를 8초 보인 뒤 돌아온다. 일찍 깨거나 두 번 깨도 같다', () => {
    const b = bench(showing([1, 2]));
    to(b, RESULTS_MS - 1);
    expect(b.wake()).toStrictEqual([{ x: 'wake', at: T0 + RESULTS_MS }]);
    b.pass(1);
    const fx = b.wake();
    expect(b.view()).toMatchObject({ phase: 'lobby', race: null, results: null });
    expect(heard(fx)).toEqual(['all:room']);
    expect(wakes(fx)).toEqual([b.now + IDLE_MS]);
    const { room } = b;
    b.wake();
    expect(b.room).toBe(room);
  });

  it('결과를 보이는 동안에도 손님이 모두 준비했으면 바로 출발한다: 준비는 대기실에서만 누르므로 결과표를 보는 사람이 없다', () => {
    const b = bench(showing([1, 2, 3], { ai: [0], lastOrder: [2, 1, 3] }));
    b.pass(2000);
    b.say(2, ON);
    ignoredStart(b);
    b.say(3, ON);
    const fx = b.start(1);
    expect(heard(fx)).toEqual(['all:room', 'all:go']);
    expect(b.view()).toMatchObject({ phase: 'race', raceNo: 2, results: null, resultsUntil: null, race: { goAt: b.now + 7000, ai: [0], runners: [{ id: 3 }, { id: 1 }, { id: 2 }] } });
    expect(b.view().seats.every((s) => !s.ready)).toBe(true);
    b.pass(RESULTS_MS);
    b.wake();
    expect(b.view().phase, '지난 결과의 알람이 새 판을 끝내지 않는다').toBe('race');
  });

  it('결과표를 보는 사람이 있으면 빼고 출발하지도 않는다. 설정과 AI는 대기실에서만, 손님의 출발은 듣지 않는다', () => {
    const b = bench(showing([1, 2, 3], {}, [conn(1), conn(2, { ready: true }), conn(3)]));
    ignoredStart(b, 1, [3]);
    ignored(b, 1, setTo({ laps: 3 }));
    ignored(b, 1, { t: 'ai', add: true });
    b.say(3, ON);
    ignoredStart(b, 2);
    b.drop(3); // 끊긴 사람도 돌아와 결과를 볼 수 있다
    ignoredStart(b);
  });

  it('방장이 결과를 보이는 동안 나갔으면 새 방장이 정해질 때까지 아무도 출발하지 못한다', () => {
    const b = bench(showing([1, 2, 3], {}, [conn(1), conn(2, { ready: true }), conn(3, { ready: true })]));
    b.say(1, { t: 'leave' });
    ignoredStart(b, 2);
    b.pass(RESULTS_MS);
    b.wake();
    b.start(2);
    expect([b.view().hostId, b.view().phase]).toEqual([2, 'race']);
  });

  it('수명이 다한 방은 결과를 보이는 동안 새 판을 열지 않는다: 대기실로 돌아가는 순간 닫는다', () => {
    const at = (left: number) => {
      const b = bench(showing([1, 2], { createdAt: T0 - LIFE_MS + left }, [conn(1), conn(2, { ready: true })]));
      b.start(1);
      return b.view().phase;
    };
    expect([at(1), at(0)]).toEqual(['race', 'results']);
  });

  it('결과를 보이는 동안의 출발도 까닭이 있으면 거절하고, 결과는 그대로 둔다', () => {
    const b = bench(showing([1, 2], {}, [conn(1), conn(2, { ready: true, build: '3.0' })]));
    expect(sends(b.start(1))).toEqual([['c1', { t: 'no', why: 'build' }]]);
    expect(b.view().phase).toBe('results');
  });

  it('레이스 중에 들어와 미리 준비한 사람의 준비는 남고, 달린 사람은 다시 준비한다', () => {
    const b = bench(lined([1, 2]));
    b.start(1);
    b.fire(joinOf(3));
    b.say(3, ON);
    b.pass(7000 + 121_000);
    b.say(1, finish(121_000));
    b.say(2, stop(6000));
    b.pass(RESULTS_MS);
    b.wake();
    expect(b.view().seats.map((s) => [s.id, s.ready])).toEqual([[1, false], [2, false], [3, true]]);
  });

  it('긴 판이 끝나자마자 유휴로 닫히지 않는다', () => {
    const b = bench(lined([1, 2], { config: { ...CONFIG, laps: 5 } }), T0 + 29 * MIN);
    b.start(1);
    b.pass(7000 + 20 * MIN);
    b.wake();
    b.pass(RESULTS_MS);
    expect(wakes(b.wake())).toEqual([b.now + IDLE_MS]);
  });

  it('달리다 끊긴 자리는 결과를 보이는 동안까지 남고, 이때 이미 30초가 지났으면 빠진다', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3], { seats: [seat(1), seat(2), seat(3)] }));
    to(b, 60_000);
    b.drop(2);
    to(b, 120_000);
    b.drop(3);
    to(b, 121_000);
    b.say(1, finish(121_000));
    to(b, 135_000);
    expect(wakes(b.wake())).toEqual([b.now + RESULTS_MS]);
    expect(ids(b)).toEqual([1, 2, 3]);
    b.pass(RESULTS_MS);
    const fx = b.wake();
    expect(heard(fx)).toEqual(['all:room', 'all:notice-left-2']);
    expect(ids(b)).toEqual([1, 3]);
    expect(wakes(fx)).toEqual([T0 + 120_000 + LOST_MS]);
  });

  it('1등이 결승하고 끊긴 채 30초가 넘어 판이 끝나도 자리와 우승은 남고, 결과를 보는 동안 돌아오면 이어진다', () => {
    const b = bench(racing([1, 2], [1, 2]));
    to(b, 121_000);
    b.say(2, finish(121_000));
    b.drop(2);
    to(b, 121_000 + LOST_MS);
    b.wake();
    expect(ids(b)).toEqual([1, 2]);
    to(b, 152_000);
    b.say(1, finish(150_900));
    expect(b.view()).toMatchObject({ phase: 'results', results: [{ id: 2, rank: 1 }, { id: 1, rank: 2 }], resultsUntil: b.now + RESULTS_MS, seats: [{ id: 1, wins: 0 }, { id: 2, wins: 1, lost: true }] });
    b.pass(RESULTS_MS - 1);
    b.fire({ e: 'resume', cid: 'c2', hash: 'hash-2', build: '3.1', resume: { token: 't', hash: 'h' } });
    b.pass(1);
    b.wake();
    expect(b.view()).toMatchObject({ phase: 'lobby', resultsUntil: null, seats: [{ id: 1, wins: 0 }, { id: 2, wins: 1, lost: false }] });
  });

  it('레이스 중에 나간 방장의 자리는 돌아온 순간 넘긴다', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3]));
    to(b, 60_000);
    b.say(1, LEAVE);
    expect(b.view().hostId).toBe(1);
    to(b, 121_000);
    b.say(2, finish(121_000));
    b.say(3, stop(6000));
    expect(b.view()).toMatchObject({ phase: 'results', hostId: 1 });
    b.say(3, ON);
    b.pass(RESULTS_MS);
    expect(heard(b.wake())).toEqual(['all:room', 'all:notice-host-2']);
    expect(heard(b.start(2))).toEqual(['all:room', 'all:go']);
  });

  it('수명이 다해도 달리는 판과 결과는 끝까지 보이고, 돌아오는 순간 닫는다', () => {
    const b = bench(lined([1, 2], { idleSince: T0 + LIFE_MS - MIN }), T0 + LIFE_MS - 1);
    b.start(1);
    b.pass(7001 + 121_000);
    b.say(1, finish(121_000));
    b.say(2, stop(6000));
    expect(b.view().phase).toBe('results');
    b.pass(RESULTS_MS);
    expect(b.wake()).toStrictEqual([{ x: 'close', cid: 'c1', code: CLOSE.expired }, { x: 'close', cid: 'c2', code: CLOSE.expired }, { x: 'end' }]);
  });

  it('수명이 다한 뒤 달리던 모두가 한꺼번에 끊겨도(방 서버를 새로 올렸다) 다시 이을 때까지 판이 남는다', () => {
    const b = bench(racing([1, 2], [1, 2], { createdAt: T0 - LIFE_MS }));
    b.drop(1);
    b.drop(2);
    b.pass(3000);
    expect(b.wake()).not.toContainEqual({ x: 'end' });
  });
});

describe('늦게 울린 알람', () => {
  it('몇 분 늦어도 볼 사람이 있으면 결과부터 8초를 보인다', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3]));
    to(b, 121_000);
    b.say(1, finish(121_000));
    b.drop(3);
    b.pass(5 * MIN);
    expect(wakes(b.wake())).toEqual([b.now + RESULTS_MS]);
    expect(b.view()).toMatchObject({ phase: 'results', results: [{ id: 1, ms: 121_000 }, { ms: null }, { ms: null }] });
    b.pass(5 * MIN);
    b.wake();
    expect(b.view()).toMatchObject({ phase: 'lobby', seats: [{ id: 1, wins: 1 }, { id: 2 }] });
  });

  it('볼 사람이 없으면 한 번에 대기실까지 가고, 빈 방 10분이 지났으면 닫는다', () => {
    for (const [late, end] of [[5 * MIN, false], [EMPTY_MS, true]] as const) {
      const b = bench(racing([1, 2], [1, 2]));
      b.drop(1);
      b.drop(2);
      b.pass(late);
      const fx = b.wake();
      if (end) expect(fx).toStrictEqual([{ x: 'end' }]);
      else expect(b.view()).toMatchObject({ phase: 'lobby', seats: [], race: null, results: null });
    }
  });

  it('알람보다 먼저 온 사건도 지난 단계를 넘긴다: 오래 끊긴 자리를 치우고 방장까지 정한다', () => {
    const b = bench(racing([1, 2, 3], [1, 2, 3]));
    b.say(1, LEAVE);
    b.drop(3);
    to(b, 121_000);
    b.say(2, finish(121_000));
    b.pass(MIN);
    const fx = b.fire(joinOf(4));
    expect(sends(fx)[0]![1]).toMatchObject({ t: 'welcome', room: { phase: 'lobby', hostId: 2, seats: [{ id: 2, wins: 1 }, { id: 4 }] } });
    expect(heard(fx)).toEqual(expect.arrayContaining(['all:notice-left-3', 'all:notice-host-2']));
  });
});

describe('알람 없이도 지나간 시각을 본다', () => {
  /** 결과를 보일 시각이 지났는데 알람이 아직 울리지 않은 방. 손님은 모두 미리 준비했다. */
  const stale = (more: Partial<RoomCore> = {}, conns: Conn[] = [1, 2, 3].map((id) => conn(id, { ready: id > 1 }))) => {
    const b = bench(showing([1, 2, 3], more, conns));
    to(b, RESULTS_MS);
    return b;
  };

  it('시각 재기나 채팅, 이미 닫힌 소켓의 사건으로도 결과 화면이 넘어간다', () => {
    const comes: ((b: Bench) => Effect[])[] = [(b) => b.say(2, { t: 'time', c: 1 }), (b) => b.say(2, { t: 'chat', text: 'gg' }), (b) => b.drop(9)];
    for (const come of comes) {
      const b = stale();
      const fx = come(b);
      expect(b.view()).toMatchObject({ phase: 'lobby', race: null, results: null });
      expect(heard(fx)[0]).toBe('all:room');
      expect(wakes(fx)).toEqual([b.now + IDLE_MS]);
    }
  });

  it('판도 그렇다: 마감 + 5초가 지났으면 시각 재기에 닫힌다', () => {
    const b = bench(racing([1, 2], [1, 2]));
    to(b, 121_000);
    b.say(1, finish(121_000));
    to(b, 175_999);
    b.say(1, { t: 'time', c: 1 });
    expect(b.view().phase).toBe('race');
    b.pass(1);
    b.say(1, { t: 'time', c: 2 });
    expect(b.view()).toMatchObject({ phase: 'results', results: [{ id: 1 }, { id: 2, ms: null }] });
  });

  it('방장이 한 번 눌러 출발하고, 설정과 AI도 바로 먹는다', () => {
    const go = stale();
    expect(heard(go.start(1))).toEqual(['all:room', 'all:go']);
    expect(go.view().race!.runners.map((r) => r.id)).toEqual([1, 2, 3]);
    const set = stale();
    set.say(1, setTo({ laps: 3 }));
    expect(set.view()).toMatchObject({ phase: 'lobby', config: { laps: 3 } });
    const add = stale();
    add.say(1, { t: 'ai', add: true });
    expect(add.view()).toMatchObject({ phase: 'lobby', ai: [0] });
    // 아직 결과를 보이는 중이면 무시한다
    const early = bench(showing([1, 2]));
    to(early, RESULTS_MS - 1);
    expect(early.start(1, [2])).toStrictEqual([]);
  });

  it('그사이 방장이 나갔으면 새 방장은 한 번만 정한다: 지금 나가는 사람에게 넘기지 않고, 넘겨받은 사람의 준비는 풀린다', () => {
    expect(heard(stale({ hostId: 9 }).say(1, LEAVE))).toEqual(['all:room', 'all:notice-left-1', 'all:notice-host-2']);
    const msgs: RoomMsg[] = [ON, { t: 'away', what: 'loading', pct: 40 }];
    for (const msg of msgs) {
      const b = stale({ hostId: 9, seats: [seat(2), seat(3)] }, [conn(2, { ready: true }), conn(3)]);
      b.say(2, msg);
      expect(b.view()).toMatchObject({ hostId: 2, seats: [{ id: 2, ready: false }, { id: 3 }] });
    }
  });

  it('준비는 넘어가기 직전에 눌러도 남는다', () => {
    const b = stale({}, [1, 2, 3].map((id) => conn(id)));
    b.say(2, ON);
    expect(b.view()).toMatchObject({ phase: 'lobby', seats: [{ ready: false }, { ready: true }, { ready: false }] });
  });

  it('오래 끊겼던 본인이 돌아온 순간이면 자리와 우승을 지킨다', () => {
    const comes: RoomEvent[] = [joinOf(2, { cid: 'new2' }), { e: 'resume', cid: 'new2', hash: 'hash-2', build: '3.1', resume: { token: 't', hash: 'h' } }];
    for (const ev of comes) {
      const b = stale({ hostId: 2, seats: [seat(1), seat(2, { wins: 2, lostAt: T0 - MIN }), seat(3, { lostAt: T0 - MIN })] }, [conn(1)]);
      b.fire(ev);
      expect(b.view()).toMatchObject({ phase: 'lobby', hostId: 2, seats: [{ id: 1 }, { id: 2, wins: 2, lost: false }] });
      expect(ids(b)).toEqual([1, 2]);
    }
  });

  it('닫힐 때가 지난 판에 먼저 닿은 보고는 받고 나서 닫는다', () => {
    const late = (ms: number) => {
      const race = raceOf([1, 2, 3], { deadlineMs: 151_000 });
      Object.assign(race.runners[0]!, { ms: 121_000, bestLapMs: 60_000, laps: 2 });
      Object.assign(race.runners[1]!, { distance: 3300, laps: 1 });
      Object.assign(race.runners[2]!, { out: true, distance: 6000, laps: 1 });
      const b = bench(racing([1, 2, 3], [], { race }));
      to(b, 156_100);
      b.say(2, finish(ms));
      return b.view().results!.map((r) => [r.id, r.ms]);
    };
    expect(late(150_000)).toEqual([[1, 121_000], [2, 150_000], [3, null]]);
    // 마감을 넘긴 기록이면 「완주 못 함」의 맨 앞으로
    expect(late(152_000)).toEqual([[1, 121_000], [2, null], [3, null]]);
  });
});

describe('전원 끊김', () => {
  it('판은 15초 뒤 스스로 끝나 대기실로 돌아오고, 빈 방 10분은 비게 된 때부터 그대로 센다', () => {
    const b = bench(racing([1, 2], [1, 2]));
    to(b, 60_000);
    b.drop(1);
    b.pass(2000);
    const fx = b.drop(2);
    expect(sends(fx)).toEqual([]);
    expect(wakes(fx)).toEqual([T0 + 77_000]);
    b.pass(GONE_MS);
    b.wake();
    expect(b.view()).toMatchObject({ phase: 'lobby', race: null, results: null, seats: [{ id: 1, wins: 0 }, { id: 2, wins: 0 }] });
    expect(b.core.lastOrder).toEqual([1, 2]);
    // 30초씩 지난 자리가 치워지고, 마지막 사람이 끊긴 때(62초)부터 10분에 닫는다
    to(b, 92_000);
    expect(wakes(b.wake())).toEqual([T0 + 62_000 + EMPTY_MS]);
    expect(ids(b)).toEqual([]);
    to(b, 62_000 + EMPTY_MS);
    expect(b.wake()).toStrictEqual([{ x: 'end' }]);
  });

  it('15초 안에 모두 돌아오면 이어 달린다', () => {
    const b = bench(racing([1, 2], [1, 2]));
    to(b, 60_000);
    for (const id of [1, 2]) b.drop(id);
    b.pass(GONE_MS - 1);
    for (const id of [1, 2]) b.fire(joinOf(id));
    b.pass(1);
    expect(wakes(b.wake())).toEqual([T0 + raceCapMs(2)]);
    expect(b.view().race!.runners.map((r) => r.out)).toEqual([false, false]);
  });
});

describe('처음부터 끝까지', () => {
  it('두 판을 이어 달린다: 둘째 판은 지난 판의 역순이고, 새로 온 사람이 맨 앞이다', () => {
    const b = bench(newRoom('482913', CONFIG, T0));
    b.fire(joinOf(1, { create: true }));
    for (const id of [2, 3]) {
      b.fire(joinOf(id));
      b.say(id, ON);
    }
    b.start(1);
    expect(b.view().race!.runners.map((r) => r.id)).toEqual([1, 2, 3]);
    b.pass(60_000);
    b.fire(joinOf(4));
    b.say(4, ON);
    b.pass(7000 + 61_000);
    b.say(2, finish(121_000));
    b.pass(4000);
    b.say(1, finish(125_000));
    b.pass(2000);
    b.say(3, finish(127_000));
    expect(b.view().results!.map((r) => r.id)).toEqual([2, 1, 3]);
    b.pass(RESULTS_MS);
    b.wake();
    expect(b.view().grid).toEqual([4, 3, 1, 2]);

    for (const id of [2, 3]) b.say(id, ON);
    b.start(1, [], { seed: 78 });
    expect(b.core.raceNo).toBe(2);
    expect(b.view().race).toMatchObject({ goAt: b.now + 7000, seed: 78, deadlineMs: null });
    expect(b.view().race!.runners.map((r) => [r.id, r.laps, r.ms, r.out])).toEqual([[4, 0, null, false], [3, 0, null, false], [1, 0, null, false], [2, 0, null, false]]);
    b.pass(7000 + 121_000);
    b.say(2, finish(121_000));
    for (const id of [1, 3, 4]) b.say(id, stop(id * 1000));
    b.pass(RESULTS_MS);
    b.wake();
    expect(b.view()).toMatchObject({ phase: 'lobby', grid: [1, 3, 4, 2] });
    expect(b.view().seats.map((s) => [s.id, s.wins])).toEqual([[1, 0], [2, 2], [3, 0], [4, 0]]);
  });

  it('한 명씩 나가 혼자 남아도 끝까지 달리고, 들어오면 우승이다', () => {
    const b = bench(racing([1, 2, 3, 4], [1, 2, 3, 4]));
    for (const id of [1, 3, 4]) {
      b.pass(20_000);
      b.say(id, LEAVE);
    }
    expect(b.view()).toMatchObject({ phase: 'race', seats: [{ id: 2 }] });
    to(b, 121_000);
    b.say(2, finish(121_000));
    expect(b.view()).toMatchObject({ phase: 'results', results: [{ id: 2, rank: 1 }, { id: 1, ms: null }, { id: 3 }, { id: 4 }], seats: [{ id: 2, wins: 1 }] });
    b.pass(RESULTS_MS);
    b.wake();
    expect(b.view()).toMatchObject({ phase: 'lobby', hostId: 2 });
    // 혼자서는 다시 출발할 수 없다
    expect(sends(b.start(2))).toStrictEqual([['c2', { t: 'no', why: 'alone' }]]);
  });

  it('전원 포기: 신호등 앞에서라도 바로 끝나고 우승은 없다', () => {
    const b = bench(lined([1, 2]));
    b.start(1);
    b.pass(3000);
    b.say(1, stop(-8));
    b.say(2, stop(-8));
    expect(b.view()).toMatchObject({ phase: 'results', results: [{ id: 1, ms: null }, { id: 2, ms: null }] });
    b.pass(RESULTS_MS);
    b.wake();
    expect(b.view().seats.map((s) => s.wins)).toEqual([0, 0]);
  });

  it('여덟 명 2랩 한 판에 저장 18번, 알람 4번(마지막 랩까지 lap으로 알리는 브라우저면 저장 26번)', () => {
    const eight = [1, 2, 3, 4, 5, 6, 7, 8];
    const count = (lastLap: boolean) => {
      const b = bench(lined(eight));
      let saves = 0, alarms = 0;
      const seen = (act: () => Effect[]) => {
        const { core } = b, fx = act();
        if (b.core !== core) saves++;
        alarms += wakes(fx).length;
      };
      seen(() => b.start(1));
      b.pass(7000);
      for (const id of eight) { b.pass(1000); seen(() => b.say(id, LAP)); }
      b.pass(60_000);
      for (const id of eight) {
        b.pass(1000);
        if (lastLap) seen(() => b.say(id, { t: 'lap', laps: 2, distance: 6600 }));
        seen(() => b.say(id, finish(68_000 + id * 1000)));
      }
      expect(b.view().results!.map((r) => r.id)).toEqual(eight);
      b.pass(RESULTS_MS);
      seen(() => b.wake());
      expect(b.view().phase).toBe('lobby');
      return { saves, alarms };
    };
    expect(count(false)).toEqual({ saves: 18, alarms: 4 });
    expect(count(true)).toEqual({ saves: 26, alarms: 4 });
  });
});
