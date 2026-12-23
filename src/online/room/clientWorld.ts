import { RoomClient } from './client';
import { HostWire, settle } from './clientTestKit';
import { readHello } from './hello';
import type { RoomConfig, RoomView } from './protocol';
import { BUDGET, RoomHost } from './roomHost';
import { CONFIG, T0 } from './roomTestKit';
import type { RoomCore } from './state';

/** 진짜 방(RoomHost)에 모인 진짜 클라이언트들(시험에서만 가져온다). 사람마다 인터넷이 따로 끊긴다. 진짜 시간은 기다리지 않는다. */

/** 사람 하나의 인터넷. down = 끊긴 것을 브라우저도 안다(있던 소켓이 닫히고 새 소켓은 바로 실패한다) · stuck = 회선만 멎었다(아무 소식이 없고, 그때 있던 소켓은 풀려도 되살아나지 않는다). */
type Net = 'ok' | 'down' | 'stuck';

export interface Person {
  client: RoomClient;
  room(): RoomView;
  net(to: Net): void;
  /** 회선이 느려진다: 왕복이 이만큼(ms) 늘고, 새 연결은 환영까지 세 번 오간다. */
  slow(rttMs: number): void;
  /** 방까지 닿은 소켓의 수(들어온 것과 다시 이은 것). */
  knocks(): number;
  /** 노트북이 잠든다: 깨울 때까지 제 시계와 타이머가 서고, 그사이 온 것은 깬 뒤에 들린다. */
  sleep(): void;
  wake(): void;
  asleep(): boolean;
  /** 창이 닫힌다(새로 고침의 앞쪽 절반). 소켓이 끊기고 그 뒤로는 아무 일도 하지 않는다. */
  shut(): void;
}

/** 사람 하나의 컴퓨터. slept = 여태 잔 시간, since = 지금 자고 있으면 잠든 때. */
interface Pc { slept: number; since: number | null; shut: boolean }
/** 때가 되면 할 일. pc = 그 컴퓨터가 깨어 있어야 하는 일, timer = 그 컴퓨터의 타이머(자는 동안에는 가지 않는다). */
interface Job { at: number; n: number; fn: () => void; pc?: Pc | undefined; timer?: boolean }

/** 진짜 방 하나와 거기 모인 클라이언트들. 모두 한 시계로 돌고, 무엇이든 닿는 데 20ms가 걸린다. */
export function roomWorld(random: () => number = () => 0.5, config: RoomConfig = CONFIG) {
  const LAG = 20;
  const code = '482913';
  let now = 0, serial = 0, order = 0, core: RoomCore | null = null;
  /** 이 시각까지는 아무것도 방에 닿지 않는다(망이 멎었다가, 밀린 것이 한꺼번에 닿는다). */
  let stuckUntil = 0;
  /** 방에 닿은 글자 메시지의 시각(핑은 빼고). */
  const landed: number[] = [];
  const jobs = new Set<Job>();
  const later = (fn: () => void, ms: number, of: Pick<Job, 'pc' | 'timer'> = {}): (() => void) => {
    const job: Job = { at: now + ms, n: order++, fn, ...of };
    jobs.add(job);
    return () => void jobs.delete(job);
  };
  const wires: HostWire[] = [];
  let stopAlarm = (): void => {};
  const host = new RoomHost({
    load: () => core, save: (c) => { core = c; }, wipe: () => { core = null; },
    wake(at) {
      stopAlarm();
      stopAlarm = at === null ? () => {} : later(() => host.alarm(), Math.max(0, at - T0 - now));
    },
    sockets: () => [], now: () => T0 + now, seed: () => 7, budget: () => BUDGET.open,
  });

  /** 처음 들어온 사람이 방을 만든다. 같은 번호로 또 들어오면 그 사람의 새 창이다. */
  async function enter(id: number): Promise<Person> {
    const use = wires.length === 0 ? 'create' : 'join';
    let net: Net = 'ok', knocks = 0, rtt = 0;
    const mine: HostWire[] = [];
    const pc: Pc = { slept: 0, since: null, shut: false };
    let win: number | undefined = (wires.length + 1) / 100; // 창의 번호는 창마다 다르다
    /** 아무것도 오가지 않는 소켓. */
    const dead = new Set<HostWire>();
    const open = (url: string): HostWire => {
      const n = ++serial;
      const query = new URL(url).searchParams;
      const reach = (fn: () => void, ms = LAG + rtt / 2, to?: Pc): void => void later(() => { if (!dead.has(wire)) fn(); }, ms, { pc: to });
      const wire: HostWire = new HostWire((data) => reach(() => {
        if (typeof data === 'string' && data !== 'p') landed.push(now);
        host.message(wire.host, data);
      }, Math.max(LAG + rtt / 2, stuckUntil - now)), (fn) => reach(fn, undefined, pc), () => reach(() => host.closed(wire.host)));
      wires.push(wire);
      mine.push(wire);
      if (net !== 'ok') dead.add(wire);
      if (net === 'down') later(() => wire.cut(), LAG, { pc });
      reach(() => {
        knocks++;
        const token = query.get('resume');
        host.enter(wire.host, {
          pass: token === null ? { v: 1, aud: 'room', id, nick: `p${id}`, code, use, iat: T0 + n, exp: T0 + 60_000 } : { hash: token.replace('token', 'hash') },
          hello: readHello(query.get('hello')!), resume: { token: `token-${n}`, hash: `hash-${n}` },
        });
      }, LAG + rtt * 2.5);
      return wire;
    };
    const client = new RoomClient({
      want: { create: true }, build: '3.1', car: { carId: 'car-a', paint: null, carClass: 'S' }, config,
      enter: async () => (net === 'ok' ? { ok: true, value: { code, url: 'wss://room.test', ticket: 'x' } } : { ok: false, error: 'offline' }),
      open, now: () => now - pc.slept, wall: () => T0 + now, later: (fn, ms) => later(fn, ms, { pc, timer: true }),
      random() {
        const first = win;
        win = undefined;
        return first ?? random();
      },
    });
    await pass(100);
    return {
      client, room: () => client.state().room!, knocks: () => knocks,
      slow(rttMs) { rtt = rttMs; },
      net(to) {
        net = to;
        if (to === 'down') for (const wire of mine) wire.cut();
        if (to === 'stuck') for (const wire of mine) dead.add(wire);
      },
      sleep() { pc.since = now; },
      wake() {
        const ms = now - pc.since!;
        pc.since = null;
        pc.slept += ms;
        for (const job of jobs) if (job.pc === pc && job.timer) job.at += ms;
      },
      asleep: () => pc.since !== null,
      shut() {
        pc.shut = true;
        for (const wire of mine) wire.cut();
      },
    };
  }

  async function pass(ms: number): Promise<void> {
    const end = now + ms;
    for (;;) {
      await settle();
      const [next] = [...jobs].filter((j) => j.at <= end && (j.pc?.since ?? null) === null).sort((a, b) => a.at - b.at || a.n - b.n);
      if (!next) break;
      now = Math.max(now, next.at);
      jobs.delete(next);
      if (!next.pc?.shut) next.fn();
    }
    now = end;
  }
  return {
    enter, pass, landed,
    /** 지금(서버 시각). */
    now: (): number => T0 + now,
    codes: () => wires.map((w) => w.code),
    /** ms 동안 망이 멎는다. 풀리는 시각을 준다. */
    stick: (ms: number): number => (stuckUntil = now + ms),
  };
}
