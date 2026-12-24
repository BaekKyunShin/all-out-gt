import { describe, expect, it } from 'vitest';
import { carById } from '../../data/cars';
import { shortName } from '../../data/drivers';
import type { RaceView, ResultRow, RoomView, RunnerView } from '../../online/room/protocol';
import { RESULTS_MS } from '../../online/room/state';
import { SIM_STEP } from '../../sim/step';
import { SHOW } from '../showtime';
import { friendPaint } from './friendPaint';
import { DistanceBook } from './distanceBook';
import { roomAi } from './roomAi';
import { finishState, roomFinish, type FinishRun, type RoomFinish } from './roomFinish';
import { ORDER_TICKS } from './roomOrder';
import type { RoomRunner } from './roomSession';

const GO = 1_800_000_000_000, TICK = SIM_STEP * 1000;
/** 두 바퀴 6km. */
const TOTAL = 6000;
const CARS = ['porsche-911-gt3-rs', 'lamborghini-aventador-svj', 'ferrari-812-competizione', 'bugatti-chiron-super-sport'];
const CARD = SHOW.results * 1000;

/** 사람 하나: 방이 아는 줄(row) · 소식(틱과 거리) · 이 PC가 아는 것. */
interface Who { row?: Partial<RunnerView>; heard?: [tick: number, distance: number][]; ms?: number | null; gone?: RoomRunner['gone'] }
interface Setup {
  /** 출발 신호부터 ms. */
  now?: number;
  people?: Who[];
  race?: Partial<RaceView>;
  room?: Partial<RoomView>;
  run?: Partial<Pick<FinishRun, 'endedMs' | 'offline' | 'held' | 'ticks' | 'aiMs' | 'aiLeftM'>>;
  /** 순위 차례. */
  order?: number[];
  /** 내가 달린 거리와 최고 랩. */
  mine?: { distance?: number; bestLapMs?: number };
}

/** 정한 때의 거리를 곧게 잇는 거리 장부. */
function logOf(points: [tick: number, distance: number][]): DistanceBook {
  const heard = points[0]![0] === 0 ? points : [[0, -10] as [number, number], ...points], log = new DistanceBook(heard[0]![1]);
  heard.slice(1).forEach(([tick, m], i) => {
    const [from, start] = heard[i]!;
    for (let t = from + ORDER_TICKS; t <= tick; t += ORDER_TICKS) log.write(t, start + ((m - start) * (t - from)) / (tick - from));
    log.settle(tick);
  });
  return log;
}

/** 맨 앞이 나다. */
function runOf({ now = 100_000, people = [{}, {}], race = {}, room = {}, run = {}, order, mine = {} }: Setup = {}): FinishRun {
  const rows = people.map(({ row }, i): RunnerView => ({ id: 11 + i, nick: `p${i}`, carId: CARS[i]!, paint: i === 1 ? 0xd4af37 : null, laps: 1, ms: null, bestLapMs: null, out: false, ...row }));
  const ai = race.ai ?? [];
  const view: RaceView = { goAt: GO, seed: 5, aiClass: 'S', deadlineMs: null, runners: rows, ai, ...race };
  const runners = people.map(({ heard = [[0, -10]], ms, gone }, i): RoomRunner => {
    const { id, nick, carId, paint, ms: known, out } = rows[i]!;
    return { id, nick, carId, paint, color: friendPaint({ carId, paint }).mark, log: logOf(heard), look: { poseAt: (_, out) => out, fade: () => 1, passing: () => true, moved: () => false, vehicle: undefined as never, prev: undefined as never }, ms: ms === undefined ? known : ms, away: false, gone: gone ?? (out ? 'left' : undefined) };
  });
  return {
    goAt: GO, finishM: TOTAL, me: 0, runners, nowMs: now, ticks: Math.floor(now / TICK), offline: false, held: false, endedMs: undefined,
    bots: ai.map((k) => roomAi('482913', k, 'S')), aiMs: () => null, aiLeftM: () => 500,
    order: { order: order ?? people.map((_, i) => i) },
    race: { entrants: [{ progress: { distance: mine.distance ?? 5000, bestLapMs: mine.bestLapMs } }] },
    current: {
      code: '482913', phase: 'race', raceNo: 1, config: { trackId: 'coast', laps: 2, timeOfDay: 'day', weather: 'clear', classes: null, bump: true },
      race: view, results: null, resultsUntil: null, ...room,
    } as RoomView,
    ...run,
  };
}
const stateOf = (s: Setup) => {
  const run = runOf(s);
  return finishState(run, run.current!);
};
const row = (id: number, rank: number, ms: number | null): ResultRow => ({ id, nick: `p${id - 11}`, rank, ms, bestLapMs: ms && ms / 2 });
/** 닫힌 방. left = 대기실로 돌아가기까지. */
const closed = (results: ResultRow[], left: number, now = 100_000): Partial<RoomView> => ({ phase: 'results', results, resultsUntil: GO + now + left });

describe('finishState — 방의 판을 결승과 결과의 값으로', () => {
  it('사람: 닉네임 · 차 이름 · 고른 색 · 방의 기록과 최고 랩. 차례는 지금 순위다', () => {
    const s = stateOf({ people: [{}, { row: { ms: 98_000, bestLapMs: 47_000, laps: 2 } }, {}], order: [1, 2, 0] });
    expect(s.racers.map((r) => r.id)).toEqual([12, 13, 11]);
    expect(s.racers[0]).toMatchObject({ name: 'p1', car: carById(CARS[1]!)!.model, color: friendPaint({ carId: CARS[1]!, paint: 0xd4af37 }).mark, ms: 98_000, bestLapMs: 47_000, laps: 2 });
    expect(s).toMatchObject({ me: 11, laps: 2, nowMs: 100_000, course: '크레센트 베이 서킷 · 2랩 · 낮 · 맑음' });
  });

  it('방이 모르는 시간대 · 날씨 · 트랙은 달린 판의 것으로 쓴다', () => {
    const config = { trackId: 'moon', laps: 3, timeOfDay: 'toString', weather: 'hail', classes: null, bump: true };
    expect(stateOf({ room: { config } }).course).toBe('크레센트 베이 서킷 · 3랩 · 낮 · 맑음');
  });

  it('마감은 방의 값 그대로(출발부터 ms)이고, 1등이 들어오기 전이면 없다', () => {
    expect(stateOf({}).deadlineMs).toBeNull();
    expect(stateOf({ race: { deadlineMs: 128_000 } }).deadlineMs).toBe(128_000);
  });

  it('남은 거리는 마지막 소식의 것이고 0보다 작지 않다. 소식이 하나도 없었으면 모른다', () => {
    const s = stateOf({ people: [{}, { heard: [[0, -10], [8000, 5380]] }, { heard: [[0, -10], [8000, 6020]] }, {}], mine: { distance: 5100 } });
    expect(s.racers.map((r) => r.leftM)).toEqual([900, 620, 0, undefined]);
  });

  it('소식의 때: 마지막 소식, 그 소식에 이미 결승선을 넘었으면 넘기 바로 앞의 소식. 나는 지금 돈 틱이다', () => {
    const s = stateOf({ people: [{}, { heard: [[7992, 5970], [8000, 5990]] }, { heard: [[7992, 5970], [8000, 5990], [8008, 6010], [8016, 6030]] }], run: { ticks: 11_990 } });
    expect(s.racers.map((r) => r.heardMs)).toEqual([11_990 * TICK, 8000 * TICK, 8000 * TICK]);
  });

  it('나갔거나 그만둔 사람은 out, 끊긴 사람은 lost. 내가 멈췄으면 방이 알기 전에도 out이다', () => {
    const people: Who[] = [{}, { row: { out: true } }, { gone: 'lost' }, {}];
    expect(stateOf({ people }).racers.map((r) => r.state)).toEqual([undefined, 'out', 'lost', undefined]);
    expect(stateOf({ people, run: { endedMs: 90_000 } }).racers[0]!.state).toBe('out');
    expect(stateOf({ people: [{ ms: 90_000 }, {}], run: { endedMs: 90_000 } }).racers[0]!.state).toBeUndefined();
  });

  it('내 최고 랩은 들어온 순간부터 보인다. 달리는 동안과 완주하지 못했을 때는 남들과 같이 비운다', () => {
    const mine = { bestLapMs: 46_000 };
    expect(stateOf({ mine }).racers[0]!.bestLapMs).toBeNull();
    expect(stateOf({ mine, people: [{ ms: 95_000 }, {}], run: { endedMs: 95_000 } }).racers[0]!.bestLapMs).toBe(46_000);
    expect(stateOf({ mine, people: [{ row: { ms: 95_000, bestLapMs: 45_999 } }, {}], run: { endedMs: 95_000 } }).racers[0]!.bestLapMs).toBe(45_999);
    expect(stateOf({ mine, people: [{ row: { out: true } }, {}], run: { endedMs: 95_000 } }).racers[0]!.bestLapMs).toBeNull();
  });

  describe('방이 내 기록을 받았나', () => {
    const over = (row: Partial<RunnerView>, now: number, offline = false) => stateOf({ now, people: [{ row, ms: 95_000 }, {}], run: { endedMs: 95_000, offline } });

    it('방의 내 줄에 기록이 있어야 받은 것이다: 내 PC가 잰 값은 받기 전에도 있다', () => {
      expect(over({}, 95_100)).toMatchObject({ received: false, offline: false });
      expect(over({ ms: 95_000 }, 95_100)).toMatchObject({ received: true, offline: false });
    });

    it('끊겼으면 끊긴 것이고, 이어진 것 같아도 들어온 지 2초가 지나도록 받지 못했으면 끊긴 것으로 친다', () => {
      expect(over({}, 95_100, true).offline).toBe(true);
      expect(over({}, 96_999).offline).toBe(false);
      expect(over({}, 97_000).offline).toBe(true);
      expect(over({ ms: 95_000 }, 99_000).offline).toBe(false);
    });

    it('달리는 중이거나 완주하지 못했으면 받을 기록이 없다', () => {
      expect(stateOf({ now: 200_000 }).offline).toBe(false);
      expect(stateOf({ now: 200_000, run: { endedMs: 120_000 } }).offline).toBe(false);
    });
  });

  it('닫힌 뒤: 차례는 방의 결과를 따르고, 대기실까지 남은 시간은 방이 정한 때까지다', () => {
    const people: Who[] = [{ row: { out: true } }, { row: { out: true } }, { row: { ms: 97_000 } }];
    const s = stateOf({ people, order: [2, 0, 1], room: closed([row(13, 1, 97_000), row(12, 2, null), row(11, 3, null)], 6500) });
    expect(s.racers.map((r) => r.id)).toEqual([13, 12, 11]);
    expect(s.backMs).toBe(6500);
    expect('backMs' in stateOf({ people })).toBe(false);
  });

  it('AI: 드라이버 이름 · 차 · 팀 색과, 모두에게 같은 판의 기록과 남은 거리', () => {
    const ai = [2, 5], s = stateOf({ race: { ai }, run: { aiMs: (i) => [96_000, null][i]!, aiLeftM: (i) => [0, 730][i]! } });
    const [a, b] = ai.map((k) => roomAi('482913', k, 'S'));
    expect(s.ai).toEqual([
      { id: 2, name: shortName(a!.driver), car: a!.spec.model, color: a!.color, ms: 96_000, leftM: 0 },
      { id: 5, name: shortName(b!.driver), car: b!.spec.model, color: b!.color, ms: null, leftM: 730 },
    ]);
  });
});

describe('roomFinish — 지금 무엇을 띄우나', () => {
  const first: Who = { row: { ms: 95_000, bestLapMs: 47_000, laps: 2 } };

  it('아무도 들어오지 않았으면 아무것도 없다', () => {
    const none = { clock: undefined, card: undefined, board: undefined, canLeave: false, over: false };
    expect(roomFinish(runOf())).toStrictEqual(none);
    expect(roomFinish(runOf({ people: [{}, { gone: 'lost' }], run: { offline: true } }))).toStrictEqual(none);
  });

  it('방이 다른 판으로 넘어갔으면 없다', () => {
    expect(roomFinish(runOf({ run: { current: null } as object }))).toBeUndefined();
  });

  it('마감이 정해지면 종료 시계. 달리는 사람에게는 카드도 결과표도 없다', () => {
    const f = roomFinish(runOf({ people: [{}, first], race: { deadlineMs: 125_000 } }))!;
    expect(f.clock).toMatchObject({ deadlineMs: 125_000, nowMs: 100_000 });
    expect([f.card, f.board]).toEqual([undefined, undefined]);
  });

  it('1등으로 들어왔는데 방이 아직 받지 못했으면 카드는 뜨고 시계는 없다', () => {
    expect(roomFinish(runOf({ now: 95_010, people: [{ ms: 95_000 }, {}], run: { endedMs: 95_000 } }))).toMatchObject({ clock: undefined, card: { word: 'FINISH' } });
  });

  it('내가 들어온 뒤에는 시계를 새로 띄우지 않는다(남은 시간은 결과표에 있다). 달리는 동안 떠 있던 시계는 그대로 간다', () => {
    const at = (since: number, before?: RoomFinish) =>
      roomFinish(runOf({ now: 95_000 + since, people: [since < 0 ? {} : first, {}], race: { deadlineMs: 125_000 }, run: since < 0 ? {} : { endedMs: 95_000 } }), before)!;
    const mine = at(100);
    expect(mine).toMatchObject({ clock: undefined, card: { word: 'FINISH' } });
    expect(at(CARD, mine)).toMatchObject({ clock: undefined, board: { foot: { until: '0:28' } } });
    const running = at(-100);
    expect([running, at(0, running), at(100, at(0, running))].map((f) => f.clock?.deadlineMs)).toEqual([125_000, 125_000, 125_000]);
  });

  it('나란히 달리는 사람과 AI의 줄은 바로 앞에 그린 결과표의 차례를 지킨다', () => {
    const people: Who[] = [{ ...first, heard: [[0, -10]] }, { heard: [[11_504, 5000]] }];
    const at = (leftM: number, before?: RoomFinish) =>
      roomFinish(runOf({ now: 99_000, people, race: { deadlineMs: 125_000, ai: [2] }, run: { endedMs: 95_000, aiLeftM: () => leftM } }), before)!;
    const keys = (f: RoomFinish) => f.board!.rows.map((r) => r.key);
    expect(keys(at(995))).toEqual(['p11', 'ai2', 'p12']);
    expect(keys(at(995, at(1010)))).toEqual(['p11', 'p12', 'ai2']);
  });

  it('들어오면 카드를 보이고, 그만큼 지나면 결과표로 바꾼다. 둘이 함께 뜨지 않는다', () => {
    const at = (since: number) => roomFinish(runOf({ now: 95_000 + since, people: [{ ...first, heard: [[0, -10]] }, { heard: [[11_504, 5000]] }], race: { deadlineMs: 125_000 }, run: { endedMs: 95_000 } }))!;
    expect(at(0).card).toMatchObject({ word: 'FINISH', ms: 95_000, total: 2 });
    expect(at(CARD - 1)).toMatchObject({ card: { place: 1 }, board: undefined });
    expect(at(CARD)).toMatchObject({ card: undefined, board: { place: 1, foot: { until: '0:28' } }, canLeave: false });
  });

  it('마감에 멈췄으면 TIME UP, 이어서 결과표', () => {
    const people: Who[] = [{ row: { out: true } }, first], ended = { endedMs: 125_000 };
    expect(roomFinish(runOf({ now: 125_100, people, race: { deadlineMs: 125_000 }, run: ended }))!.card).toMatchObject({ word: 'TIME UP' });
    const f = roomFinish(runOf({ now: 125_000 + CARD, people, race: { deadlineMs: 125_000 }, room: closed([row(12, 1, 95_000), row(11, 2, null)], 5400, 127_600), run: ended }))!;
    expect(f.card).toBeUndefined();
    expect(f.board).toMatchObject({ title: 'p1 우승', foot: { back: 6 } });
  });

  it('마지막으로 들어온 사람도 카드를 다 본다: 방이 그새 닫혀도 결과표는 그 뒤다. 먼저 나가기는 그것이 쓰인 결과표에서만', () => {
    const people: Who[] = [{ row: { ms: 110_000 } }, first], results = [row(12, 1, 95_000), row(11, 2, 110_000)];
    const at = (since: number) => roomFinish(runOf({ now: 110_000 + since, people, room: closed(results, RESULTS_MS - since, 110_000 + since), run: { endedMs: 110_000 } }))!;
    expect(at(1000)).toMatchObject({ card: { place: 2 }, board: undefined, canLeave: false });
    expect(at(CARD)).toMatchObject({ card: undefined, board: { foot: { back: 6 } }, canLeave: true });
  });

  it('끊긴 채 내 판이 끝났으면 카드에서도 결과표에서도 먼저 나갈 수 있다: 방이 데려가 줄 수 없다. 달리는 동안에는 아니다', () => {
    const at = (now: number, who: Who, endedMs?: number) => roomFinish(runOf({ now, people: [who, {}], race: { deadlineMs: 125_000 }, run: { offline: true, ...(endedMs === undefined ? {} : { endedMs }) } }))!;
    expect(at(95_000, { ms: 95_000 }, 95_000)).toMatchObject({ card: { word: 'FINISH' }, canLeave: true });
    expect(at(95_000 + CARD, { ms: 95_000 }, 95_000)).toMatchObject({ card: undefined, board: { leave: true }, canLeave: true });
    expect(at(125_100, {}, 125_000)).toMatchObject({ card: { word: 'TIME UP' }, canLeave: true });
    expect(at(95_000, {})).toMatchObject({ card: undefined, board: undefined, canLeave: false });
  });

  describe('스스로 대기실로', () => {
    const people: Who[] = [{ row: { ms: 80_000 } }, first];
    const over = (left: number, offline: boolean) => roomFinish(runOf({ people, room: closed([row(11, 1, 80_000), row(12, 2, 95_000)], left), run: { endedMs: 80_000, offline } }))!.over;

    it('결과를 보다 끊겼으면 다 보인 때에 돌아간다', () => {
      expect(over(1, true)).toBe(false);
      expect(over(0, true)).toBe(true);
    });

    it('결과를 보다 잠들었다 인터넷 없이 깼으면 바로 돌아간다: 시각이 서 있어 다 보인 때가 오지 않는다', () => {
      const woke = (offline: boolean, room: Partial<RoomView> = closed([row(11, 1, 80_000), row(12, 2, 95_000)], 5000)) =>
        roomFinish(runOf({ people, room, run: { endedMs: 80_000, offline, held: true } }))!.over;
      expect(woke(true)).toBe(true);
      expect(woke(false)).toBe(false); // 곧 다시 잰다
      expect(woke(true, {})).toBe(false); // 결과를 아직 보지 못했다: 이어지면 볼 수 있다
    });

    it('이어져 있으면 방이 데려간다: 소식이 조금 늦어도 기다리고, 끝내 없으면 돌아간다', () => {
      expect(over(0, false)).toBe(false);
      expect(over(-999, false)).toBe(false);
      expect(over(-1000, false)).toBe(true);
    });

    it('닫히는 것을 보지 못한 채 끊겨 있으면, 아무리 늦어도 결과까지 끝났을 때 돌아간다', () => {
      const cut = (now: number, deadlineMs: number | null) => roomFinish(runOf({ now, people: [{ ms: 80_000 }, {}], race: { deadlineMs }, run: { endedMs: 80_000, offline: true } }))!.over;
      expect(cut(110_000 + 5000 + RESULTS_MS - 1, 110_000)).toBe(false);
      expect(cut(110_000 + 5000 + RESULTS_MS, 110_000)).toBe(true);
      // 끊긴 채 들어온 1등은 마감을 모른다: 판의 상한(두 바퀴 8분)까지
      expect(cut(480_000 + RESULTS_MS - 1, null)).toBe(false);
      expect(cut(480_000 + RESULTS_MS, null)).toBe(true);
    });
  });
});
