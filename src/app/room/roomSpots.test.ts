import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { bench, joinOf, ON, roomOf, conn, seat as sit, setTo } from '../../online/room/roomTestKit';
import type { RoomView, SeatView } from '../../online/room/protocol';
import { roomGrid } from '../../sim/race/roomGrid';
import { roomAi } from './roomAi';
import { stageCar } from '../menuStage';
import { BOXES_MAX } from '../../render/track/roadStage';
import { ROLL_FROM } from './parkMotion';
import { approach, boxesOf, spotsOf } from './roomSpots';

const START = 400, LENGTH = 3000;
const seat = (id: number, more: Partial<SeatView> = {}): SeatView =>
  ({ id, nick: `p${id}`, slot: id, carId: 'audi-r8-v10', paint: null, carClass: 'S', wins: 0, ready: false, away: null, pct: null, lost: false, build: '2.1', ...more });
const room = (seats: SeatView[], more: Partial<RoomView> = {}): RoomView => ({
  code: '482913', hostId: seats[0]!.id, phase: 'lobby', raceNo: 0, config: { trackId: 'coast', laps: 2, timeOfDay: 'day', weather: 'clear', classes: null },
  seats, grid: seats.map((s) => s.id), ai: [], race: null, results: null, resultsUntil: null, ...more,
});
const spots = (r: RoomView, me = 1) => spotsOf(r, me, START, LENGTH);
const runner = (id: number, out = false) => ({ id, nick: '', carId: '', paint: null, laps: 0, ms: null, bestLapMs: null, out });

describe('대기실의 출발 자리', () => {
  it('방이 준 차례대로 레이스와 같은 자리에 선다. 사람이 먼저, AI는 그 뒤다', () => {
    const got = spots(room([seat(1), seat(2), seat(3)], { grid: [3, 1, 2], ai: [0, 4] }));
    const grid = roomGrid(3, 2, START, LENGTH);
    expect(got.map((s) => s.key)).toEqual(['p3', 'p1', 'p2', 'ai0', 'ai4']);
    expect(got.map((s) => s.slot)).toEqual([...grid.humans, ...grid.ai]);
    expect(got[0]!.ahead).toBe(0);
    expect(got[3]!.ahead).toBeCloseTo(-8, 9);
    expect(got.map((s) => s.mine)).toEqual([false, true, false, false, false]);
  });

  it('차례에 없거나 자리가 없는 번호가 와도 앉은 사람은 모두 한 번씩만 선다', () => {
    const got = spots(room([seat(1), seat(2), seat(3)], { grid: [9, 3, 3, 1] }));
    expect(got.map((s) => s.key)).toEqual(['p3', 'p1', 'p2']);
  });

  it('전조등은 방장과 준비한 사람이 켠다. 연결이 끊긴 사람은 끈다. AI는 늘 켠다', () => {
    const got = spots(room([seat(1), seat(2, { ready: true }), seat(3), seat(4, { ready: true, lost: true })], { ai: [0] }));
    expect(got.map((s) => s.lit)).toEqual([true, true, false, false, true]);
  });

  it('달리는 중인 사람의 자리는 비어 있고 다른 차는 그 자리로 당겨 서지 않는다. 결승하고 다음 판을 준비하면 돌아온다', () => {
    const race = { goAt: 0, seed: 1, poseHz: 10, runners: [runner(1), runner(2), runner(3, true)], ai: [], aiClass: 'S', deadlineMs: null };
    const r = room([seat(1), seat(2, { ready: true }), seat(3), seat(4)], { phase: 'race', race });
    expect(spots(r, 4).map((s) => [s.key, s.away])).toEqual([['p1', true], ['p2', false], ['p3', false], ['p4', false]]);
    expect(spots({ ...r, phase: 'results' }, 4).every((s) => !s.away)).toBe(true);
    expect(spots(r, 4)[3]!.slot).toEqual(roomGrid(4, 0, START, LENGTH).humans[3]);
  });

  it('대기실을 보고 있는 나는 판에 이름이 남아 있어도 자리에 서 있다', () => {
    const race = { goAt: 0, seed: 1, poseHz: 10, runners: [runner(1), runner(2)], ai: [], aiClass: 'S', deadlineMs: null };
    const r = room([seat(1), seat(2)], { phase: 'race', race });
    expect([1, 2].map((me) => spots(r, me).map((s) => s.away))).toEqual([[false, true], [true, false]]);
  });

  it('모르는 차는 아는 차로 세우되 다시 받으려 들지 않게 그 차의 id를 준다', () => {
    const [a, b] = spots(room([seat(1, { carId: 'constructor' }), seat(2, { paint: 0x2366c4 })]));
    expect(a!.spec).toBe(CARS[0]);
    expect(b).toMatchObject({ paint: 0x2366c4, name: 'p2', human: true });
    expect(b!.spec.id).toBe('audi-r8-v10');
  });

  it('대기실에 선 AI가 그대로 레이스를 달린다(차 · 색 · 이름 · 자리). 방장이 등급을 묶어도 같다', () => {
    for (const classes of [null, ['A', 'B']]) {
      const cars = { 1: CARS.find((c) => c.carClass === 'A')!, 2: CARS.find((c) => c.carClass === 'B')! };
      const core = { seats: [sit(1, { carId: cars[1].id, carClass: 'A' }), sit(2, { carId: cars[2].id, carClass: 'B' })] };
      const b = bench(roomOf([1, 2], core, [conn(1), conn(2)]));
      b.fire(joinOf(3, { car: { carId: cars[2].id, paint: null, carClass: 'B' } }));
      b.say(1, setTo({ classes }));
      for (let i = 0; i < 4; i++) b.say(1, { t: 'ai', add: true });
      b.say(1, { t: 'ai', remove: 1 });
      b.say(2, ON);
      b.say(3, ON);
      const lobby = spots(b.view());
      b.start(1);
      const { race, code } = b.view();
      expect(race).not.toBeNull();
      const grid = roomGrid(race!.runners.length, race!.ai.length, START, LENGTH);
      expect(lobby.filter((s) => s.human).map((s) => [s.id, s.slot])).toEqual(race!.runners.map((r, i) => [r.id, grid.humans[i]]));
      expect(lobby.filter((s) => !s.human).map(({ spec, paint, name, slot }) => ({ spec, paint, name, slot }))).toEqual(
        race!.ai.map((n, i) => {
          const a = roomAi(code, n, race!.aiClass);
          return { spec: a.spec, paint: a.paint, name: a.driver.name, slot: grid.ai[i] };
        }),
      );
      expect(race!.ai).toHaveLength(3);
    }
  });
});

describe('들어오는 길', () => {
  const at = (h: number, a: number) => {
    const g = roomGrid(h, a, START, LENGTH);
    return [...g.humans, ...g.ai].map((slot) => ({ ahead: slot.s - START, lateral: slot.lateral }));
  };

  it('뒤가 비었으면 곧장 온다', () => {
    expect(approach(at(1, 0)[0]!, [])).toBe(0);
    const [a, b, c] = at(3, 0);
    expect(approach(c!, [a!, b!])).toBe(0);
  });

  it('AI가 뒤에 서 있으면 두 줄 사이로 온다. 바깥 자리는 더 바깥으로 비켜 온다', () => {
    const [one, ...ai] = at(1, 5);
    expect(ai[0]!.ahead).toBeLessThan(one!.ahead);
    expect(one!.lateral + approach(one!, ai)!).toBeCloseTo(0, 6);
    const four = at(4, 4), outer = four[2]!;
    expect(Math.abs(outer.lateral + approach(outer, four.slice(4))!)).toBeGreaterThan(5.3);
    for (const slot of four.slice(4)) expect(approach(slot, four.filter((o) => o !== slot)), 'AI끼리도 지나갈 길이 있다').not.toBeNull();
  });

  it('굴러오기 시작하는 곳까지 뒤를 모두 본다', () => {
    const to = { ahead: 0, lateral: 1.6 };
    expect(approach(to, [{ ahead: -(ROLL_FROM - 1), lateral: 1.6 }])).not.toBe(0);
    expect(approach(to, [{ ahead: -(ROLL_FROM + 10), lateral: 1.6 }])).toBe(0);
  });

  it('뒤가 다른 사람들로 막혔으면 길이 없다', () => {
    const eight = at(8, 0);
    expect(approach(eight[0]!, eight.slice(1))).toBeNull();
    expect(approach(eight[5]!, eight.filter((_, i) => i !== 5))).toBe(0);
  });
});

describe('노면의 출발 칸', () => {
  const slots = (h: number, ai: number) => { const g = roomGrid(h, ai, START, LENGTH); return [...g.humans, ...g.ai]; };
  const PARTIES = Array.from({ length: 8 }, (_, i) => i + 1).flatMap((h) => Array.from({ length: 9 - h }, (_, a) => [h, a] as const));

  it('사람과 AI가 몇이든 모두 제 칸 안에 선다: 앞 선은 어느 차의 코에도 밟히지 않고 바로 앞에 있다', () => {
    const noses = CARS.map((c) => { const s = stageCar(c); return s.centerAhead + s.length / 2; }), wide = Math.max(...CARS.map((c) => c.dims.width));
    for (const [h, a] of PARTIES) for (const { s, lateral } of slots(h, a)) {
      const box = boxesOf(h).find((b) => b.lateral === lateral && Math.abs(START - s - b.back) < 4);
      expect(box, `사람 ${h} · AI ${a}: ${START - s}m 뒤`).toBeDefined();
      const ahead = START - s - box!.back;
      expect(ahead).toBeGreaterThan(Math.max(...noses) + 0.09);
      expect(ahead).toBeLessThan(Math.min(...noses) + 0.8);
    }
    expect(wide / 2, '옆 선 안쪽').toBeLessThan(1.2 - 0.07);
  });

  it('줄이 늘 때만 바뀐다: 한 명씩 들어오고 AI를 더해도 그려진 칸은 그대로다', () => {
    for (const h of [2, 3, 4]) expect(boxesOf(h)).toEqual(boxesOf(1));
    for (const h of [6, 7, 8]) expect(boxesOf(h)).toEqual(boxesOf(5));
    expect(boxesOf(5)).not.toEqual(boxesOf(4));
    for (const h of [1, 5]) expect(boxesOf(h).length).toBeLessThanOrEqual(BOXES_MAX);
  });
});
