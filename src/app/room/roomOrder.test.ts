import { describe, expect, it } from 'vitest';
import { createRng } from '../../core/rng';
import { POSE_TICKS } from '../../online/room/poseCodec';
import { bench, racing, T0 } from '../../online/room/roomTestKit';
import type { MotionFrame } from '../../sim/race/ghostTypes';
import { LivePoseBuffer } from './livePoseBuffer';
import { RoomOrder, type OrderRunner } from './roomOrder';

/** 사람끼리의 순위 · 간격 · 추월. 달린 거리는 틱의 함수로 적고, 기록은 실제로 받은 자세를 담는 상자(LivePoseBuffer)에 표본으로 넣는다. */

/** 틱 → 출발선부터 달린 거리(m). */
type Course = (tick: number) => number;
const SEC = 120;
const toMs = (tick: number): number => (tick * 1000) / SEC;

const FRAME: MotionFrame = { x: 0, y: 0, z: 0, yaw: 0, nx: 0, nz: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, speed: 0, brake: false, reverse: false };

/** 정한 대로 달리는 사람. 친구의 거리는 전송된 값(f32)이고, 내 것(mine)은 재던 그대로다. */
class Runner implements OrderRunner {
  readonly log = new LivePoseBuffer();
  ms: number | null = null;
  away = false;
  /** 소식이 끊겼다(run이 표본을 더 넣지 않는다). */
  silent = false;
  readonly course: Course;
  private readonly mine: boolean;
  private next = 0;

  constructor(course: Course, mine = false) {
    this.course = course;
    this.mine = mine;
    this.reach(0);
  }

  /** 그 틱까지의 표본이 닿았다. */
  reach(tick: number): void {
    for (; this.next <= tick; this.next += POSE_TICKS) this.log.push([{ tick: this.next, frame: FRAME, distance: this.at(this.next), flags: 0 }], this.next);
  }

  at(tick: number): number {
    return this.mine ? this.course(tick) : Math.fround(this.course(tick));
  }
}

/** 모두의 기록이 늦지 않게 닿는 판을 to틱까지 한 틱씩 민다. each는 틱마다 부른다. */
function run(courses: readonly Course[], me = 0) {
  const people = courses.map((c) => new Runner(c));
  const order = new RoomOrder(people, me);
  let now = 0;
  const passed: number[] = [];
  return {
    people, order, passed,
    get ranks() { return people.map((_, i) => order.rankOf(i)); },
    to(tick: number, each?: (tick: number) => void) {
      for (; now < tick; ) {
        now++;
        for (const p of people) if (!p.away && !p.silent && p.ms === null) p.reach(now);
        order.update(now);
        passed.push(...order.passed);
        each?.(now);
      }
    },
  };
}

/** 늘 같은 빠르기(m/s)로, from(m)에서. */
const cruise = (from: number, speed: number): Course => (t) => from + (speed * t) / SEC;
/** 정한 때마다의 거리를 곧게 잇는다([초, m]). */
const via = (...points: [sec: number, m: number][]): Course => (tick) => {
  const s = tick / SEC;
  const k = points.findIndex(([at]) => at >= s);
  if (k < 0) return points.at(-1)![1];
  if (k === 0) return points[0]![1];
  const [[a, p], [b, q]] = [points[k - 1]!, points[k]!];
  return p + ((q - p) * (s - a)) / (b - a);
};

describe('순위', () => {
  it('출발 자리 차례로 시작해, 1m 넘게 앞서면 바뀐다', () => {
    // 뒤에서 1초에 2m씩 다가와 2초에 딱 1m 앞선다
    const r = run([cruise(0, 50), cruise(-3, 52)]);
    r.to(2 * SEC);
    expect(r.ranks).toEqual([1, 2]);
    r.to(2 * SEC + 8);
    expect(r.ranks).toEqual([2, 1]);
    expect(r.order.order).toEqual([1, 0]);
  });

  it('출발선 뒤(음수 거리)에서도 달린 거리 순이고, 서 있는 동안은 자리가 조금 달라도 그대로다', () => {
    // 앞줄 넷은 출발선 6m 뒤에 나란히(차마다 몇 cm 다르다), 둘째 줄은 14m 뒤. 다섯째가 먼저 튀어 나간다.
    const grid = [-6.02, -5.98, -6.01, -5.97, -14.01, -13.96];
    const go = [9, 1.6, 9, 9, 0.2, 9];
    const r = run(grid.map((d, i) => (t) => d + 6 * Math.max(0, t / SEC - go[i]!) ** 2));
    r.to(1.4 * SEC, () => expect(r.ranks).toEqual([1, 2, 3, 4, 5, 6]));
    r.to(1.9 * SEC);
    expect(r.ranks).toEqual([2, 3, 4, 5, 1, 6]);
    r.to(3 * SEC);
    expect(r.ranks).toEqual([3, 2, 4, 5, 1, 6]);
    expect(r.order.tick).toBe(3 * SEC);
  });

  it('나란히 달리면 1m 안에서 앞뒤가 얼마나 뒤바뀌어도 숫자가 바뀌지 않는다', () => {
    for (const hz of [0.2, 0.7, 3]) {
      const r = run([cruise(0, 60), (t) => cruise(0, 60)(t) + 0.95 * Math.sin((2 * Math.PI * hz * t) / SEC)]);
      r.to(60 * SEC, () => expect(r.ranks).toEqual([1, 2]));
      expect(r.passed).toEqual([]);
    }
  });

  it.each(Array.from({ length: 12 }, (_, i) => i + 1))('사람처럼 흔들리며 나란히 달려도, 바뀐 숫자가 1초 안에 되돌아오지 않는다(시드 %i)', (seed) => {
    // 앞뒤로 0.5m 오가고, 이어지는 굽이에서 좌우로 0.5m 흔들려 달린 거리가 조금씩 벌어진다
    const rng = createRng(seed);
    const weave = (): Course => {
      const [a, b, side] = [rng.range(2, 6), rng.range(1, 3), rng.range(2, 5)], [p, q, u] = [rng.range(0, 6), rng.range(0, 6), rng.range(0, 6)];
      const ran = [0];
      for (let t = 1; t <= 60 * SEC; t++) {
        const sec = t / SEC, bend = Math.sin(sec / 1.5) / 60;
        ran.push(ran[t - 1]! + (60 / SEC) * (1 + bend * 0.5 * Math.sin((6.28 * sec) / side + u)));
      }
      return (t) => ran[t]! + 0.3 * Math.sin((6.28 * t) / SEC / a + p) + 0.2 * Math.sin((6.28 * t) / SEC / b + q);
    };
    const r = run([weave(), weave()]);
    let rank = 1, since = -Infinity;
    r.to(60 * SEC, (now) => {
      if (r.ranks[0] === rank) return;
      expect(now - since).toBeGreaterThan(SEC);
      [rank, since] = [r.ranks[0]!, now];
    });
  });

  it('역주행이나 트랙 복귀로 거리가 줄면 그만큼 내려가고, 다시 지나면 올라온다', () => {
    const r = run([via([0, 0], [5, 300], [6, 260], [10, 420], [20, 1400]), cruise(-20, 60)]);
    r.to(5 * SEC);
    expect(r.ranks).toEqual([1, 2]);
    r.to(8 * SEC);
    expect(r.ranks).toEqual([2, 1]);
    r.to(20 * SEC);
    expect(r.ranks).toEqual([1, 2]);
  });

  it('셋이 물고 물려도 순위는 한 줄이다', () => {
    // 셋째는 첫째를 1.2m 앞섰지만, 둘째는 누구와도 1m 안이다
    const r = run([cruise(0, 60), cruise(0.6, 60), cruise(1.2, 60)]);
    r.to(10 * SEC, (now) => { if (now >= 8) expect(r.ranks).toEqual([2, 3, 1]); });
  });
});

/** 여덟 명이 붙어 달리며 몇 초마다 앞뒤가 바뀌는 판. */
function pack(seed: number, n: number): Course[] {
  const rng = createRng(seed);
  return Array.from({ length: n }, (_, i) => {
    const waves = [0.05, 0.13, 0.31, 0.9].map((hz, k) => ({ w: (2 * Math.PI * hz * rng.range(0.7, 1.4)) / SEC, m: [14, 7, 2.5, 0.8][k]!, p: rng.range(0, 6.28) }));
    const grid = i < 4 ? -6 : -14, pace = rng.range(59.8, 60.2);
    return (t) => {
      const s = t / SEC, up = 1 - Math.exp(-s / 3);
      return grid + pace * (s - 3 * up) + up * waves.reduce((sum, { w, m, p }) => sum + m * Math.sin(w * t + p), 0);
    };
  });
}

describe('무작위로 엎치락뒤치락하는 여덟 명', () => {
  it.each([1, 2, 3, 4, 5])('시드 %i: 한 줄이고, 1m 넘게 앞선 사람은 꼭 위에 있고, 실제로 앞선 사람만 올라선다', (seed) => {
    const r = run(pack(seed, 8));
    const { people, order } = r;
    let before = [...order.order], tick = 0, swaps = 0;
    r.to(90 * SEC, () => {
      if (order.tick === tick) return;
      tick = order.tick;
      expect([...order.order].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) {
        if (a === b) continue;
        const lead = people[a]!.at(tick) - people[b]!.at(tick), above = order.order.indexOf(a) < order.order.indexOf(b);
        if (lead > 1) expect(above, `${tick}틱: ${a}가 ${b}를 ${lead}m 앞섰다`).toBe(true);
        if (!above || before.indexOf(a) < before.indexOf(b)) continue;
        expect(lead).toBeGreaterThan(0);
        swaps++;
      }
      before = [...order.order];
    });
    expect(swaps).toBeGreaterThan(30);
  });
});

/** 방을 거쳐 온 것: 누가 어느 틱까지 달렸나, 또는 결승 기록. */
interface Mail { at: number; from: number; tick?: number; ms?: number }

/** 사람마다 묶어 보낸 것이 방에 닿은 차례(ms). 멎은 동안(stall) 보낸 것은 풀리는 순간 한꺼번에 닿는다. */
function post(ends: readonly (number | null)[], seconds: number, seed: number, stall?: { from: number; of: number; ms: [number, number] }): Mail[] {
  const rng = createRng(seed);
  return ends.flatMap((end, from) => {
    const lag = rng.range(5, 180), out: Mail[] = [];
    let last = 0;
    const send = (at: number, what: Partial<Mail>): void => {
      const free = stall?.of === from && at >= stall.ms[0] && at < stall.ms[1] ? stall.ms[1] : at;
      last = Math.max(last, free + lag + rng.range(0, 60));
      out.push({ at: last, from, ...what });
    };
    let done = false;
    for (let at = rng.range(0, 200); at < seconds * 1000; at += 200) {
      // 결승은 그 순간에 — 그때까지의 표본을 먼저 보낸다
      if (end !== null && !done && at >= end) {
        done = true;
        send(end, { tick: Math.floor((end * SEC) / 1000 / 8) * 8 });
        send(end, { ms: end });
      }
      send(at, { tick: Math.floor((at * SEC) / 1000 / 8) * 8 });
    }
    return out;
  }).sort((a, b) => a.at - b.at);
}

/** 한 사람의 화면: 내 차는 바로 알고, 나머지는 방에서 lag(ms) 뒤에 온다. 견준 틱마다의 순위를 적는다. */
function screen(courses: readonly Course[], ends: readonly (number | null)[], mail: readonly Mail[], me: number, { fps, lag, seconds, seed }: { fps: number; lag: number; seconds: number; seed: number }) {
  const rng = createRng(seed);
  const people = courses.map((c, i) => new Runner(c, i === me));
  const order = new RoomOrder(people, me);
  const seen = new Map<number, string>(), ranks: number[] = [], passed: string[] = [];
  let k = 0, due = 0;
  for (let t = 0; t < seconds * 1000; t += 1000 / fps) {
    for (; k < mail.length; k++) {
      const m = mail[k]!;
      due = Math.max(due, m.at + lag);
      if (due > t) break;
      if (m.from === me) continue;
      if (m.tick !== undefined) people[m.from]!.reach(m.tick);
      if (m.ms !== undefined) people[m.from]!.ms = m.ms;
      due += rng.range(0, 3);
    }
    const now = Math.floor((t * SEC) / 1000), mine = people[me]!, end = ends[me]!;
    mine.reach(now);
    if (end !== null && t >= end) mine.ms = end;
    order.update(now);
    seen.set(order.tick, order.order.join(''));
    if (ranks.at(-1) !== order.rankOf(me)) ranks.push(order.rankOf(me));
    for (const i of order.passed) passed.push(`${me}>${i}`);
  }
  return { seen, ranks, passed, order };
}

/** 거리가 goal을 넘는 순간(ms). */
function endOf(course: Course, goal: number): number {
  let t = 0;
  while (course(t) < goal) t++;
  const [a, b] = [course(t - 1), course(t)];
  return toMs(t - 1 + (goal - a) / (b - a));
}

describe('서로 다른 지연으로 받은 같은 주행', () => {
  it.each([11, 12, 13, 14])('시드 %i: 출발부터 결승까지, 같은 틱의 순위는 여덟 화면이 모두 같다', (seed) => {
    const courses = pack(seed, 8), ends = courses.map((c) => endOf(c, 3000)), seconds = 75;
    const mail = post(ends, seconds, seed);
    const screens = courses.map((_, me) => screen(courses, ends, mail, me, { fps: [60, 144, 30, 20][me % 4]!, lag: [5, 40, 120, 220][(me * 3) % 4]!, seconds, seed: seed + me }));
    const [first] = screens;
    const orders = [...first!.seen.values()];
    expect(orders.filter((o, i) => o !== orders[i - 1]).length).toBeGreaterThan(20);
    screens.forEach(({ seen }, me) => {
      const both = [...seen].filter(([tick]) => first!.seen.has(tick));
      expect(both.length).toBeGreaterThan(200);
      for (const [tick, order] of both) expect(order, `${me}번 화면 ${tick}틱`).toBe(first!.seen.get(tick));
    });
    // 끝은 기록 순
    const official = [...ends.keys()].sort((a, b) => ends[a]! - ends[b]!).join('');
    for (const { seen } of screens) expect([...seen.values()].at(-1)).toBe(official);
  });

  it('여유 1m의 문턱에서도 내 화면과 친구 화면이 갈리지 않는다(내 거리만 더 촘촘하다)', () => {
    const courses = [cruise(5000, 60), cruise(5001.0001, 60)], none = [null, null], mail = post(none, 10, 1);
    const [a, b] = [0, 1].map((me) => screen(courses, none, mail, me, { fps: 60, lag: 50, seconds: 10, seed: 1 }));
    expect(a!.order.order).toEqual(b!.order.order);
  });

  it('한 사람의 인터넷이 1.5초 멎었다 풀려도 순위 바뀜은 그대로다', () => {
    const courses = pack(21, 4), none = courses.map(() => null), seconds = 40;
    const at = { fps: 60, lag: 40, seconds, seed: 5 };
    const calm = screen(courses, none, post(none, seconds, 21), 0, at);
    const rough = screen(courses, none, post(none, seconds, 21, { from: 0, of: 2, ms: [20_000, 21_500] }), 0, at);
    for (const [tick, order] of rough.seen) if (calm.seen.has(tick)) expect(order, `${tick}틱`).toBe(calm.seen.get(tick));
    expect(rough.passed).toEqual(calm.passed);
  });
});

describe('결승', () => {
  const pair = (gap: number): Course[] => [cruise(0, 60), cruise(-gap, 60)];

  it('먼저 들어온 친구의 기록이 늦게 닿아도, 내 화면이 1등이라고 했다가 물리지 않는다', () => {
    // 친구가 3m(50ms) 앞서 들어온다. 내 기록은 바로 알고 친구의 것은 0.3초 뒤에 온다.
    const courses = pair(3), ends = courses.map((c) => endOf(c, 1200));
    const { ranks, passed } = screen(courses, ends, post(ends, 25, 3), 1, { fps: 60, lag: 300, seconds: 25, seed: 1 });
    expect(ranks).toEqual([2]);
    expect(passed).toEqual([]);
  });

  it('결승한 사람은 달리는 사람 위에 기록 순으로 서고, 결승으로 바뀐 순위는 추월로 알리지 않는다', () => {
    // 0.5m 앞선 채 들어온다: 달리는 동안은 1m 여유 때문에 2위였다
    const r = run([cruise(0, 60), cruise(0.5, 60), cruise(-90, 60)], 1);
    r.to(20 * SEC);
    expect(r.ranks).toEqual([1, 2, 3]);
    r.people[1]!.ms = toMs(20 * SEC - 1);
    r.people[0]!.ms = toMs(20 * SEC);
    r.to(20 * SEC + 8);
    expect(r.ranks).toEqual([2, 1, 3]);
    expect(r.passed).toEqual([]);
  });

  it('늦게 닿은 기록은 제자리로 끼어든다', () => {
    const r = run([cruise(0, 60), cruise(-30, 60), cruise(-60, 60), cruise(-900, 60)]);
    r.to(10 * SEC);
    r.people[1]!.silent = true;
    r.to(20 * SEC);
    r.people[0]!.ms = 158_000;
    r.people[2]!.ms = 160_000;
    r.to(170 * SEC);
    // 오래 소식이 없던 사람은 뒤에 오던 사람도 지나갔다
    expect(r.ranks).toEqual([1, 4, 2, 3]);
    r.people[1]!.ms = 159_000;
    r.to(170 * SEC + 8);
    expect(r.ranks).toEqual([1, 2, 3, 4]);
  });

  it('방이 고쳐 준 기록이 오면 그 기록의 자리로 다시 선다', () => {
    const r = run([cruise(0, 60), cruise(-30, 60)]);
    r.to(20 * SEC);
    r.people[0]!.ms = 19_000;
    r.people[1]!.ms = 19_500;
    r.to(20 * SEC + 8);
    expect(r.ranks).toEqual([1, 2]);
    r.people[0]!.ms = 19_900;
    r.to(20 * SEC + 16);
    expect(r.ranks).toEqual([2, 1]);
  });

  it('0.5ms 안은 같은 순위이고 간격도 같은 글자다', () => {
    const r = run([cruise(0, 60), cruise(-1.5, 60), cruise(-3, 60), cruise(-9, 60)], 2);
    r.to(20 * SEC);
    [15_000, 15_100, 15_100.4, 15_101].forEach((ms, i) => { r.people[i]!.ms = ms; });
    r.to(20 * SEC + 8);
    expect(r.ranks).toEqual([1, 2, 2, 4]);
    expect([0, 1, 2, 3].map((i) => r.order.gapMs(i))).toEqual([0, 100, 100, 101]);
    expect(r.order.aheadGapMs(2)).toBe(0);
    expect(r.order.aheadGapMs(1)).toBe(100);
    expect(r.order.aheadGapMs(0)).toBeUndefined();
  });

  it.each([1, 2, 3, 4, 5, 6])('시드 %i: 다 끝나면 방의 결과표와 순위까지 같다', (seed) => {
    const rng = createRng(seed), n = 8;
    // 기록은 0.3ms 간격으로 몰려 있고(공동 순위 · 똑같은 기록), 몇은 도중에 멈춘다. 닿는 차례는 뒤섞인다.
    const ends = Array.from({ length: n }, () => (rng.next() < 0.7 ? 60_000 + 0.3 * Math.floor(rng.range(0, 6)) : null));
    const goal = 3600;
    const courses = ends.map((end, i): Course => (end === null ? via([0, -6], [20 + i, 800 + 137 * i]) : (t) => Math.min(goal, (goal * toMs(t)) / end)));
    const people = courses.map((c) => new Runner(c)), order = new RoomOrder(people, 0);
    const b = bench(racing([1, 2, 3, 4, 5, 6, 7, 8], [1, 2, 3, 4, 5, 6, 7, 8]));
    b.pass(60_500);
    const late = ends.map((_, i) => ({ i, at: 60_500 + Math.floor(rng.range(0, 4000)) })).sort((p, q) => p.at - q.at);
    let k = 0;
    for (let now = 0; now < 70 * SEC; now++) {
      people.forEach((p, i) => p.reach(Math.min(now, ends[i] === null ? (20 + i) * SEC : 60 * SEC)));
      for (; late[k] && late[k]!.at <= toMs(now); k++) {
        const { i, at } = late[k]!, ms = ends[i]!;
        b.pass(T0 + at - b.now);
        if (ms === null) {
          people[i]!.away = true;
          b.say(i + 1, { t: 'stop', distance: courses[i]!(Infinity) });
        } else {
          people[i]!.ms = ms;
          b.say(i + 1, { t: 'finish', ms, bestLapMs: 30_000 });
        }
      }
      order.update(now);
    }
    expect(b.view().phase).toBe('results');
    // 똑같은 기록끼리는 줄의 차례가 다를 수 있어 순위 숫자를 견준다
    expect(new Map(people.map((_, i) => [i + 1, order.rankOf(i)]))).toEqual(new Map(b.view().results!.map((row) => [row.id, row.rank])));
  });
});

describe('기록이 오지 않는 사람', () => {
  it('멈춘 사람은 기다리지 않는다. 마지막 거리에 서 있고, 지나가도 추월로 알리지 않는다', () => {
    const r = run([cruise(-60, 60), cruise(0, 60), cruise(-300, 60)]);
    r.to(10 * SEC);
    r.people[1]!.away = true;
    r.to(10.9 * SEC);
    expect(r.ranks).toEqual([2, 1, 3]);
    r.to(12 * SEC);
    expect(r.ranks).toEqual([1, 2, 3]);
    expect(r.order.tick).toBe(12 * SEC);
    r.to(16 * SEC);
    expect(r.ranks).toEqual([1, 3, 2]);
    expect(r.passed).toEqual([]);
  });

  it('소식이 끊긴 친구는 제 PC에서 계속 달린다: 10초까지 그 사람과의 앞뒤만 그대로 두고, 나머지끼리는 계속 바뀐다', () => {
    // 셋째는 13.2초에 나를 앞지른다. 첫째 친구의 소식은 10초에 끊긴다
    const r = run([cruise(-60, 60), cruise(0, 60), cruise(-125, 65), cruise(-300, 60)]);
    r.to(10 * SEC);
    r.people[1]!.silent = true;
    r.to(13 * SEC, () => expect(r.ranks).toEqual([2, 1, 3, 4]));
    r.to(20 * SEC, (now) => { if (now >= 13.4 * SEC) expect(r.ranks).toEqual([3, 1, 2, 4]); });
    expect(r.order.gapMs(0)).toBeUndefined();
    // 더 오래 소식이 없으면 마지막 거리에 서 있는 것으로 친다
    r.to(20.2 * SEC);
    expect(r.ranks).toEqual([2, 4, 1, 3]);
    r.people[1]!.silent = false;
    r.to(20.4 * SEC);
    expect(r.ranks).toEqual([3, 1, 2, 4]);
    expect(r.passed).toEqual([]);
  });

  it('뒤에서 소식이 끊긴 친구의 간격은 모른다', () => {
    const r = run([cruise(0, 60), cruise(-60, 60), cruise(-120, 60)]);
    r.to(10 * SEC);
    r.people[1]!.silent = true;
    r.to(13 * SEC);
    expect(r.ranks).toEqual([1, 2, 3]);
    expect([r.order.gapMs(1), r.order.aheadGapMs(1)]).toEqual([undefined, undefined]);
    expect(r.order.gapMs(2)).toBeCloseTo(2000, 0);
  });

  /** 친구들의 기록이 닿은 틱을 손으로 정하고 now까지 민다. */
  const late = (courses: Course[], lasts: (number | undefined)[]) => {
    const people = courses.map((c) => new Runner(c)), order = new RoomOrder(people, 0);
    return {
      order,
      ranks: () => people.map((_, i) => order.rankOf(i)),
      at: (now: number) => {
        people.forEach((p, i) => p.reach(Math.min(now, lasts[i] ?? now)));
        order.update(now);
        return order.tick;
      },
      lasts,
    };
  };

  it.each([true, false])('한 번도 소식이 없는 사람은 기다리지 않고, 뒤에 둔다(불러오는 중이라고 알렸나: %s)', (away) => {
    const me = new Runner(cruise(-6, 60)), order = new RoomOrder([{ log: new LivePoseBuffer(), ms: null, away }, me], 1);
    me.reach(SEC);
    order.update(SEC);
    expect(order.tick).toBe(SEC);
    expect([order.rankOf(0), order.rankOf(1)]).toEqual([2, 1]);
    expect([order.gapMs(0), order.gapMs(1)]).toEqual([undefined, 0]);
    expect(order.passed).toEqual([]);
  });

  it('한 친구가 늦으면 2초까지는 모두의 순위를 세워 두고 기다린다', () => {
    const r = late([cruise(-60, 60), cruise(0, 60), cruise(-300, 60)], [undefined, 1200, undefined]);
    for (let now = 0; now <= 1440; now++) r.at(now);
    expect(r.order.tick).toBe(1200);
    expect(r.at(1448)).toBe(1448);
  });

  it('친구 모두가 함께 멎었으면(내 인터넷일 수 있다) 앞질렀다고 하지 않고 10초까지 기다린다', () => {
    for (const lasts of [[undefined, 1200], [undefined, 1200, 1192, 1200]]) {
      const r = late([cruise(-60, 60), cruise(0, 60), cruise(-90, 60), cruise(-120, 60)].slice(0, lasts.length), lasts);
      for (let now = 0; now <= 2392; now++) r.at(now);
      expect(r.order.tick).toBeLessThanOrEqual(1200);
      expect(r.ranks()[0]).toBe(2);
      for (let now = 2393; now < 2420; now++) r.at(now);
      expect(r.ranks()[0]).toBe(1);
    }
  });

  it('내 화면이 멎었다 돌아온 순간, 밀린 기록이 다 닿기 전에 앞질렀다고 하지 않는다', () => {
    const r = late([cruise(-60, 60), cruise(0, 60), cruise(-90, 60)], [undefined, 1200, 1200]);
    for (let now = 0; now <= 1200; now++) r.at(now);
    // 5초 뒤 첫 프레임: 밀린 묶음이 보낸 차례대로 닿는다
    for (let tick = 1200; tick <= 1800; tick += 24) {
      r.lasts[1] = tick;
      r.at(1800);
      expect(r.ranks()).toEqual([2, 1, 3]);
      r.lasts[2] = tick;
      r.at(1800);
      expect(r.ranks()).toEqual([2, 1, 3]);
    }
    expect(r.order.tick).toBe(1800);
  });

  it('오래 가린 창에서 돌아오면 마지막 10초만 견준다', () => {
    const asked: number[] = [];
    const people = [cruise(0, 60), cruise(-30, 60)].map((c) => new Runner(c)), order = new RoomOrder(people, 0);
    for (const { log } of people) {
      const read = log.distanceAt.bind(log);
      log.distanceAt = (tick) => { asked.push(tick); return read(tick); };
    }
    for (const p of people) p.reach(6000);
    order.update(6000);
    expect(order.tick).toBe(6000);
    expect(Math.min(...asked)).toBeGreaterThanOrEqual(4800);
  });
});

describe('추월 알림', () => {
  it('내가 앞지른 사람만 한 번 알린다', () => {
    const r = run([cruise(-20, 70), cruise(0, 60), cruise(-10, 80), cruise(-200, 60)]);
    r.to(20 * SEC);
    expect(r.ranks).toEqual([2, 3, 1, 4]);
    expect(r.passed).toEqual([1]);
  });

  it('같은 사람과 주고받으면 5초 안에는 다시 알리지 않는다(순위 숫자는 바뀐다)', () => {
    // 뒤에서 시작해 2초마다 앞뒤가 바뀐다. 4초마다 앞지르므로 하나 걸러 알린다
    const r = run([(t) => cruise(0, 60)(t) - 5 * Math.cos((Math.PI * t) / (2 * SEC)), cruise(0, 60)]);
    const seen: number[] = [];
    r.to(12 * SEC, () => { if (seen.at(-1) !== r.ranks[0]) seen.push(r.ranks[0]!); });
    expect(seen).toEqual([1, 2, 1, 2, 1, 2, 1, 2]);
    expect(r.passed).toEqual([1, 1]);
  });

  it('1초 넘게 지난 추월은 알리지 않는다(순위만 바뀐다)', () => {
    // 256틱에 앞지르는데, 친구의 기록은 멎었다가 한꺼번에 닿는다
    for (const [until, told] of [[376, [1]], [377, []]] as const) {
      const people = [cruise(-20, 70), cruise(0, 60)].map((c) => new Runner(c)), order = new RoomOrder(people, 0);
      for (let now = 0; now < until; now++) {
        people[0]!.reach(now);
        order.update(now);
      }
      expect(order.rankOf(0)).toBe(1);
      for (const p of people) p.reach(until);
      order.update(until);
      expect(order.rankOf(0)).toBe(1);
      expect(order.passed, `${until}틱`).toEqual(told);
    }
  });

  it.each([3, 6])('%i초 멎었다 돌아온 사람을 그사이 앞지른 것은 알리지 않고, 돌아온 뒤 다시 앞지르면 알린다', (stall) => {
    // 멎자마자 앞지르고, 돌아온 뒤 한 번 내주었다가(1.5초) 되찾는다(2.5초)
    const back = 10 + stall, me = cruise(0, 60);
    const lead = via([0, 12], [10, 12], [12, -12], [back + 0.5, -12], [back + 1.5, 5], [back + 2.5, -5]);
    const r = run([me, (t) => me(t) + lead(t), cruise(-300, 60)]);
    r.to(10 * SEC);
    r.people[1]!.silent = true;
    r.to(back * SEC);
    expect(r.ranks).toEqual([2, 1, 3]);
    r.people[1]!.silent = false;
    r.to((back + 0.4) * SEC);
    expect([r.ranks, r.passed]).toEqual([[1, 2, 3], []]);
    r.to((back + 1.5) * SEC);
    expect([r.ranks, r.passed]).toEqual([[2, 1, 3], []]);
    r.to((back + 2.5) * SEC);
    expect([r.ranks, r.passed]).toEqual([[1, 2, 3], [1]]);
  });

  it('멎었다 돌아왔을 때 아직 앞에 있던 사람은, 그 뒤에 앞지르면 알린다', () => {
    const me = cruise(0, 60), lead = via([0, 12], [13.5, 12], [14, -12]);
    const r = run([me, (t) => me(t) + lead(t), cruise(-300, 60)]);
    r.to(10 * SEC);
    r.people[1]!.silent = true;
    r.to(13 * SEC);
    r.people[1]!.silent = false;
    r.to(14 * SEC);
    expect([r.ranks, r.passed]).toEqual([[1, 2, 3], [1]]);
  });

  it('알림은 그 판정이 난 부름에만 있다', () => {
    const r = run([cruise(-20, 70), cruise(0, 60)]);
    let calls = 0;
    r.to(5 * SEC, () => { calls += r.order.passed.length; });
    expect(calls).toBe(1);
    r.order.update(5 * SEC);
    expect(r.order.passed).toEqual([]);
  });
});

describe('간격', () => {
  it('뒤차가 지금 있는 거리를 앞차가 지난 때부터의 시간이다(선두와 · 바로 앞사람과)', () => {
    const r = run([cruise(0, 60), cruise(-60, 60), cruise(-90, 60)], 2);
    r.to(10 * SEC);
    expect(r.order.gapMs(0)).toBe(0);
    expect(r.order.gapMs(1)).toBeCloseTo(1000, 0);
    expect(r.order.gapMs(2)).toBeCloseTo(1500, 0);
    expect(r.order.aheadGapMs(2)).toBeCloseTo(500, 0);
    expect(r.order.aheadGapMs(0)).toBeUndefined();
  });

  it('나와의 차이: 앞이든 뒤든 뒤선 쪽이 앞선 쪽을 따라잡는 데 걸리는 시간이고, 내 것은 없다', () => {
    // 셋째는 뒤늦게 빨라진다: 선두를 기준으로 한 두 간격의 뺄셈으로는 나오지 않는다.
    const r = run([cruise(0, 60), cruise(-60, 60), via([0, -300], [8, 60], [10, 300])], 1);
    r.to(10 * SEC);
    expect(r.ranks).toEqual([1, 2, 3]);
    expect(r.order.apartMs(0)).toBeCloseTo(1000, 0);
    expect(r.order.apartMs(1)).toBeUndefined();
    expect(r.order.apartMs(2)).toBeCloseTo(4000, 0);
    r.people[2]!.silent = true;
    r.to(14 * SEC);
    expect(r.order.apartMs(2)).toBeUndefined();
    expect(r.order.apartMs(0)).toBeCloseTo(1000, 0);
  });

  it('나와의 시간 차는 순위를 거스르지 않는다: 앞의 둘이 막 자리를 바꿨어도 더 앞선 사람이 더 멀다', () => {
    // 둘이 자리를 바꾼 직후, 뒤처진 사람은 내가 지금 선 자리를 더 일찍 지났다(느려진 것은 그 뒤의 일이다)
    const swap = [via([0, 300], [10, 700], [30, 1100]), via([0, 200], [10, 640], [30, 1900])];
    const r = run([...swap, cruise(0, 50)], 2);
    let turned = 0;
    r.to(20 * SEC, () => {
      const [first, second] = r.order.order, far = r.order.apartMs(first!), near = r.order.apartMs(second!);
      if (far === undefined || near === undefined) return; // 아직 출발선 앞
      expect(far).toBeGreaterThanOrEqual(near);
      if (first === 1) turned++;
    });
    expect(turned).toBeGreaterThan(SEC);
  });

  it('세워 두면(hold) 순위도 시간 차도 그대로이고 앞질렀다고 하지 않는다. 풀면 그 뒤를 이어 견준다', () => {
    const r = run([cruise(20, 60), cruise(0, 60)], 1);
    r.to(5 * SEC);
    const gap = r.order.apartMs(0);
    r.people[0]!.silent = true;
    for (let t = 5 * SEC; t <= 25 * SEC; t++) {
      r.people[1]!.reach(t);
      r.order.update(t, true);
      expect([r.order.rankOf(1), r.order.apartMs(0), r.order.passed.length]).toEqual([2, gap, 0]);
    }
    r.people[0]!.reach(25 * SEC);
    r.order.update(25 * SEC);
    expect([r.order.rankOf(1), r.order.passed.length]).toEqual([2, 0]);
    expect(r.order.apartMs(0)).toBeCloseTo(gap!, 0);
  });

  it('출발선을 지나기 전에는 모르고, 앞섰어도 1m 안이라 순위가 그대로인 동안은 0이다', () => {
    const r = run([cruise(0, 60), via([0, -30], [1, -5], [2, 120.5], [3, 180.5])]);
    r.to(SEC);
    expect(r.order.gapMs(1)).toBeUndefined();
    r.to(2.5 * SEC);
    expect(r.ranks).toEqual([1, 2]);
    expect(r.order.gapMs(1)).toBe(0);
  });

  it('선두가 들어온 뒤에도 달리는 사람의 간격은 이어지고, 들어오면 기록의 차다', () => {
    const r = run([cruise(0, 60), cruise(-60, 60)], 1);
    r.to(20 * SEC);
    r.people[0]!.ms = 20_000;
    r.to(20.5 * SEC);
    expect(r.order.gapMs(1)).toBeCloseTo(1000, 0);
    r.to(21 * SEC);
    r.people[1]!.ms = 21_002.5;
    r.to(21.1 * SEC);
    expect(r.order.gapMs(1)).toBe(1002.5);
  });
});
