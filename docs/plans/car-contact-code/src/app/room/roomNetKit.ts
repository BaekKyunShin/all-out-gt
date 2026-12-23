import { createRng, type Rng } from '../../core/rng';
import { trackById } from '../../data/tracks';
import { LINE, SheetBook } from '../../online/room/sheet';
import { encodeBatch, encodeBook, encodeNews, openBatch, openBook, openNews } from '../../online/room/sheetCodec';
import { keyboardDriver } from '../../sim/ai/keyboardDriver';
import { keysOf } from '../../sim/room/keys';
import { worldOn } from '../../sim/room/worldTestKit';
import { SIM_HZ, TICK_MS } from '../../sim/step';
import type { AssistLevel } from '../../sim/vehicle/assistLevels';
import { emptyInput, type DriverInput } from '../../sim/vehicle/types';
import type { Vehicle } from '../../sim/vehicle/vehicle';
import { DistanceBook } from './distanceBook';
import { KeySender } from './keySender';
import { ORDER_TICKS } from './roomOrder';
import { RoomRewind } from './roomRewind';

/**
 * 시험 도구: 흉내 낸 인터넷 위에서 PC 여러 대가 방의 장부 하나로 달린다. 화면과 소켓만 없고 장부 · 바이트 · 되감기는 진짜다.
 * PC마다 60Hz로 화면을 그리고, 시계가 조금씩 다르고, 이따금 화면이 멎는다. 사람은 바짝 붙어 달리며 옆 차로 꺾는 각본 운전자다.
 */
export interface NetCase {
  track?: string;
  people?: number;
  ai?: number;
  seconds?: number;
  laps?: number;
  grip?: number;
  bump?: boolean;
  /** 한 방향 지연과 흔들림(ms). */
  lag?: number;
  jitter?: number;
  /** 방이 버리는 묶음의 몫. */
  drop?: number;
  /** 이 사람 수만큼은 5초마다 0.15~1.5초씩 멎는다 / 12초마다 2~6초씩 끊긴다(앞 번호부터). */
  stalls?: number;
  cuts?: number;
  /** 이때(초) 방 서버가 다시 시작한다 / 마지막 사람을 그만두게 한다 / 0번이 이때 들어온다. */
  restartAt?: number;
  quitAt?: number;
  lateBy?: number;
}

export interface NetResult {
  /** 두 PC가 함께 확정한 거리를 견준 수와 다른 수. */
  compared: number;
  differ: number;
  /** 판이 닫힌 뒤 모든 PC의 지문이 같은가. */
  sameEnd: boolean;
  split: boolean;
  /** 인터넷이 멀쩡한 사람의 차가 고쳐진 거리(m). */
  fixes: number[];
  /** 한 사람이 1초에 보낸 묶음. */
  perSecond: number;
  /** 결승 기록(ms). */
  finish: (number | null)[];
}

type Span = readonly [number, number];
const inside = (spans: readonly Span[], t: number): Span | undefined => spans.find(([a, b]) => t >= a && t < b);
const ticks = (ms: number): number => ms / TICK_MS;

/** 한 방향의 회선: 차례를 지키고, 멎은 동안 보낸 것은 풀릴 때 한꺼번에 닿는다. */
class Lane {
  private queue: { at: number; bytes: Uint8Array }[] = [];
  private last = 0;
  private readonly delay: () => number;
  private readonly stalls: readonly Span[];
  constructor(delay: () => number, stalls: readonly Span[]) {
    this.delay = delay;
    this.stalls = stalls;
  }
  send(now: number, bytes: Uint8Array): void {
    this.last = Math.max(this.last, (inside(this.stalls, now)?.[1] ?? now) + Math.max(1, this.delay()));
    this.queue.push({ at: this.last, bytes });
  }
  take(now: number): Uint8Array[] {
    const due = this.queue.filter((m) => m.at <= now);
    this.queue = this.queue.slice(due.length);
    return due.map((m) => m.bytes);
  }
  clear(): void {
    this.queue = [];
  }
}

/** 바짝 붙어 달리는 사람: 앞이 막히면 떼고, 이따금 옆 차로 꺾는다. */
export function racer(track: Parameters<typeof keyboardDriver>[0], grip: number, corner: number, rng: Rng): (me: Vehicle, others: readonly Vehicle[], tick: number, out: DriverInput) => void {
  let of: Vehicle | undefined, base: ReturnType<typeof keyboardDriver>, side = 0, until = 0;
  return (me, others, tick, out) => {
    if (me !== of) base = keyboardDriver(track, (of = me), grip, { corner }); // 되감으면 판의 차가 다른 물체로 바뀐다
    base(tick, out);
    const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
    for (const v of others) {
      const dx = v.x - me.x, dz = v.z - me.z, along = dx * sin + dz * cos, across = dx * cos - dz * sin, closing = me.speed - (v.vx * sin + v.vz * cos);
      if (along > 3 && along < 6 + closing * 0.6 && Math.abs(across) < 1.8 && closing > 2) Object.assign(out, { throttle: 0, nitro: false, brake: closing > 5 ? 1 : 0 });
      if (tick <= until || Math.abs(along) > 5 || Math.abs(across) > 5) continue;
      side = rng.next() < 0.35 ? -Math.sign(across) : 0;
      until = tick + 40 + rng.next() * 160;
    }
    if (side !== 0 && until - tick > 100) out.steer = side;
  };
}

export function runNet(c: NetCase, seed: number): NetResult {
  const { track: id = 'coast', people = 4, ai = 0, seconds = 30, laps = 9, grip = 1, bump = true, lag = 40, jitter = 15, drop = 0.01, stalls = 0, cuts = 0, restartAt, quitAt, lateBy = 0 } = c;
  const end = seconds * SIM_HZ, net = createRng(seed + 99), start = worldOn(trackById(id)!, people, ai, { seed, gripScale: grip, laps, bump });
  const spans = (every: number, lo: number, hi: number): Span[] => {
    const out: Span[] = [];
    for (let t = 400; t < end; ) {
      const from = t + every * SIM_HZ * net.range(0.5, 1.5);
      out.push([from, (t = from + net.range(lo, hi) * SIM_HZ)]);
    }
    return out;
  };
  const delay = (): number => ticks(lag + net.range(-jitter, jitter));
  let book = new SheetBook(0, people, 0), now = 0;

  const pcs = Array.from({ length: people }, (_, me) => {
    const world = start.copy(), rng = createRng(seed * 31 + me), stalled = me < stalls ? spans(5, 0.15, 1.5) : [];
    const distances = world.progress.map((p) => new DistanceBook(p.distance));
    const rewind = new RoomRewind(world, me, (me % 3) as AssistLevel, (w) => distances.forEach((d, i) => d.write(w.tick, w.progress[i]!.distance)));
    const up = new Lane(delay, stalled), down = new Lane(delay, stalled);
    const pc = {
      rewind, distances, up, down, on: true, sent: 0, keys: 0, ended: false, finish: null as number | null, fixes: [] as number[],
      cuts: me < cuts ? spans(12, 2, 6) : [], hitches: spans(6, 0.05, 0.15), clock: Math.round(ticks(net.range(-20, 20))),
      drive: racer(world.rules.track, grip, rng.range(0.72, 0.86), rng), rng,
      sender: new KeySender((batch) => {
        if (!pc.on) return false;
        pc.sent++;
        up.send(now, encodeBatch(batch));
        return true;
      }, people),
    };
    return pc;
  });
  type Pc = (typeof pcs)[number];

  const cast = (bytes: Uint8Array): void => pcs.forEach((pc) => pc.on && pc.down.send(now, bytes));
  const hang = (pc: Pc): void => {
    pc.on = false;
    pc.up.clear();
    pc.down.clear();
  };
  const connect = (pc: Pc): void => {
    pc.on = true;
    pc.down.send(now, encodeBook(book));
  };
  const hear = (pc: Pc): void => {
    for (const bytes of pc.down.take(now)) {
      const whole = openBook(bytes);
      if (!whole) pc.rewind.hear(openNews(bytes)!);
      else if (!pc.rewind.renew(whole)) pc.up.send(now, encodeBook(pc.rewind.book));
    }
  };

  /** 방이 받은 것 하나. */
  const receive = (pc: Pc, runner: number, bytes: Uint8Array): void => {
    const whole = openBook(bytes), ms = now * TICK_MS;
    if (whole) {
      if (book.restore(whole, ms)) cast(encodeBook(book));
      else if (!book.gathering) pc.down.send(now, encodeBook(book));
    } else if (net.next() >= drop) {
      const news = book.take(runner, openBatch(bytes)!, ms);
      if (news) cast(encodeNews(news));
    }
  };

  /** 화면 한 장. */
  const frame = (pc: Pc, me: number): void => {
    const { rewind, distances, rng } = pc, tick = rewind.world.tick, goal = now + 2 + pc.clock;
    if (goal <= tick) return;
    hear(pc);
    rewind.guess(42 + ticks(lag + 30));
    const { x, z } = rewind.world.cars[me]!;
    if (rewind.settle(() => true)) pc.fixes.push(Math.hypot(rewind.world.cars[me]!.x - x, rewind.world.cars[me]!.z - z));
    distances.forEach((d, i) => d.settle(rewind.known(i)));
    rewind.tidy();
    if (!pc.ended) {
      const input = emptyInput(), ms = rewind.world.ms[me]!;
      if (goal - tick <= 30) pc.drive(rewind.world.cars[me]!, rewind.world.cars.filter((_, i) => i !== me), tick, input);
      if (ms !== null && ticks(ms) <= rewind.known(me)) {
        pc.ended = true;
        pc.finish = ms;
        rewind.write(LINE.end);
      } else {
        const keys = keysOf(input);
        if (keys !== pc.keys) rewind.write(LINE.keys, (pc.keys = keys));
        if (rng.next() < 0.004) rewind.write(LINE.boost, Math.floor(rng.range(5, 60)));
        if (tick > 600 && rng.next() < 0.0005) rewind.write(LINE.recover);
      }
    }
    while (rewind.world.tick < goal) rewind.advance();
    const { cars } = rewind.world, mine = cars[me]!;
    const close = cars.slice(0, people).some((v, i) => i !== me && Math.hypot(v.x - mine.x, v.z - mine.z) < 25);
    pc.sender.flush(rewind.world.tick, rewind.mine, rewind.book.sheets[me]!, rewind.mark, close);
    rewind.mark = null;
  };

  const restart = restartAt === undefined ? -1 : restartAt * SIM_HZ;
  for (now = 0; now < end; now++) {
    if (now === restart) {
      book = new SheetBook(0, people, now * TICK_MS);
      pcs.forEach(hang);
    }
    pcs.forEach((pc, i) => {
      const cut = inside(pc.cuts, now) || (now >= restart && now < restart + 60 + 40 * i);
      if (cut && pc.on) hang(pc);
      if (!cut && !pc.on) connect(pc);
      for (const bytes of pc.up.take(now)) receive(pc, i, bytes);
    });
    if (quitAt !== undefined && now === quitAt * SIM_HZ) cast(encodeNews(book.quit(people - 1, now * TICK_MS)!));
    pcs.forEach((pc, i) => {
      if (now % 2 === 0 && !inside(pc.hitches, now) && !(i === 0 && now < lateBy * SIM_HZ)) frame(pc, i);
    });
  }

  // 판이 닫힌다: 모두 이어져 남은 소식을 듣고, 방이 받은 데까지로 끝까지 돈다
  book.gathering = false;
  for (const pc of pcs) {
    if (!pc.on) connect(pc);
    pc.up.clear();
  }
  now += 5 * SIM_HZ;
  const until = Math.max(...pcs.map((pc) => pc.rewind.world.tick)) + 5 * SIM_HZ;
  const ends = pcs.map((pc) => {
    const { rewind } = pc;
    hear(pc);
    rewind.close();
    while (rewind.world.tick < until) rewind.advance();
    rewind.settle(() => true);
    return rewind.world.printAll();
  });

  let compared = 0, differ = 0;
  for (const [a, one] of pcs.entries()) for (const two of pcs.slice(a + 1)) one.distances.forEach((d, i) => {
    const other = two.distances[i]!;
    for (let t = 0; t <= Math.min(d.lastTick, other.lastTick); t += ORDER_TICKS, compared++) if (d.distanceAt(t) !== other.distanceAt(t)) differ++;
  });
  return {
    compared, differ, sameEnd: ends.every((p) => p === ends[0]), split: pcs.some((pc) => pc.rewind.split),
    fixes: pcs.slice(stalls + cuts).flatMap((pc) => pc.fixes), perSecond: pcs.reduce((n, pc) => n + pc.sent, 0) / people / seconds, finish: pcs.map((pc) => pc.finish),
  };
}
