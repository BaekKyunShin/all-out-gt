import { describe, expect, it } from 'vitest';
import { RoomClient } from './client';
import type { RoomSocket } from './client';
import { readHello } from './hello';
import type { RoomView } from './protocol';
import { BUDGET, RoomHost } from './roomHost';
import type { HostSocket } from './roomHost';
import { CONFIG, SEC, T0 } from './roomTestKit';
import type { Conn, RoomCore } from './state';

/** 방 클라이언트를 진짜 방 운전기에 붙여, 사람이 빠르게 눌러도 방의 한도에 걸리지 않고 마지막 값으로 맞춰지는지 본다. */

const CODE = '482913';
const HOST = 1, GUEST = 2;
const PICK = { carId: 'car-a', paint: null, carClass: 'S' };
const carAt = (k: number) => ({ t: 'car', carId: `car-${k}`, paint: null, carClass: 'S' }) as const;

/** 두 끝을 잇는 줄. 가는 데 `lag()`ms가 걸리고, 보낸 차례대로 닿는다. */
class Wire implements RoomSocket {
  binaryType = 'blob';
  bufferedAmount = 0;
  readyState = 0;
  code: number | null = null;
  readonly host: HostSocket;
  private readonly listeners: Record<string, ((e: never) => void)[]> = {};
  private readonly up: (data: string) => void;

  constructor(up: (data: string) => void, down: (fn: () => void) => void) {
    this.up = up;
    let held: Conn | null = null;
    this.host = {
      send: (data) => down(() => this.fire('message', { data })),
      close: (code) => down(() => {
        this.code = code;
        this.readyState = 3;
        this.fire('close', { code });
      }),
      pingedAt: null,
      get attachment(): unknown { return held; },
      set attachment(conn: Conn | null) { held = conn; },
    };
  }
  addEventListener(type: string, fn: (e: never) => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  send(data: string | Uint8Array): void {
    if (typeof data === 'string') this.up(data);
  }
  close(): void {
    this.readyState = 2;
  }
  private fire(type: string, e: object): void {
    if (type === 'message') this.readyState = 1;
    for (const fn of this.listeners[type] ?? []) fn(e as never);
  }
}

/** 진짜 방 하나와 거기 들어온 클라이언트들. 모두 한 시계로 돈다. */
function world() {
  let now = 0, serial = 0, order = 0, core: RoomCore | null = null;
  /** 이 시각까지는 아무것도 방에 닿지 않는다(망이 멎었다). */
  let stuckUntil = 0;
  /** 방에 닿은 글자 메시지의 시각(핑은 빼고). */
  const landed: number[] = [];
  const jobs = new Set<{ at: number; n: number; fn: () => void }>();
  const later = (fn: () => void, ms: number): (() => void) => {
    const job = { at: now + ms, n: order++, fn };
    jobs.add(job);
    return () => void jobs.delete(job);
  };
  const wires: Wire[] = [];
  const host = new RoomHost({
    load: () => core, save: (c) => { core = c; }, wipe: () => { core = null; }, wake: () => {},
    sockets: () => wires.filter((w) => w.code === null).map((w) => w.host),
    now: () => T0 + now, seed: () => 7, budget: () => BUDGET.open,
  });

  async function enter(id: number): Promise<{ client: RoomClient; wire: Wire; room: () => RoomView }> {
    const use = id === HOST ? 'create' : 'join';
    const client = new RoomClient({
      want: { create: true }, build: '3.1', car: PICK, config: CONFIG,
      enter: async () => ({ ok: true, value: { code: CODE, url: 'wss://room.test', ticket: 'x' } }),
      open: (url) => {
        const n = ++serial;
        const wire: Wire = new Wire((data) => void later(() => {
          if (data !== 'p') landed.push(now);
          host.message(wire.host, data);
        }, Math.max(20, stuckUntil - now)), (fn) => void later(fn, 20));
        wires.push(wire);
        later(() => host.enter(wire.host, {
          pass: { v: 1, aud: 'room', id, nick: `p${id}`, code: CODE, use, iat: T0 + n, exp: T0 + 60_000 },
          hello: readHello(new URL(url).searchParams.get('hello')!), resume: { token: `token-${n}`, hash: `hash-${n}` },
        }), 20);
        return wire;
      },
      now: () => now, later, random: () => 0.5,
    });
    await pass(100);
    expect(client.state().link).toEqual({ at: 'on' });
    return { client, wire: wires.at(-1)!, room: () => client.state().room! };
  }

  async function pass(ms: number): Promise<void> {
    const end = now + ms;
    for (;;) {
      for (let k = 0; k < 8; k++) await null;
      const [next] = [...jobs].filter((j) => j.at <= end).sort((a, b) => a.at - b.at || a.n - b.n);
      if (!next) break;
      now = Math.max(now, next.at);
      jobs.delete(next);
      next.fn();
    }
    now = end;
  }
  return {
    enter, pass, codes: () => wires.map((w) => w.code), landed,
    /** ms 동안 망이 멎는다. 풀리는 시각을 준다. */
    stick: (ms: number): number => (stuckUntil = now + ms),
  };
}

describe('빠르게 눌러도', () => {
  it('차고에서 차 30대를 6초에 넘기고 나와 준비하면, 방에는 마지막 차와 준비가 남는다', async () => {
    const w = world();
    await w.enter(HOST);
    const guest = await w.enter(GUEST);
    guest.client.send({ t: 'away', what: 'garage' });
    for (let k = 1; k <= 30; k++) {
      guest.client.send(carAt(k));
      await w.pass(200);
    }
    guest.client.send({ t: 'away', what: null });
    guest.client.send({ t: 'ready', on: true });
    await w.pass(5 * SEC);
    expect(guest.room().seats.find((s) => s.id === GUEST)).toMatchObject({ carId: 'car-30', away: null, ready: true });
    expect(w.codes()).toEqual([null, null]);
  });

  it('방장이 설정을 초당 30번씩 10초 동안 바꿔도 쫓겨나지 않고 마지막 설정이 남는다', async () => {
    const w = world();
    const host = await w.enter(HOST);
    const guest = await w.enter(GUEST);
    for (let k = 0; k < 300; k++) {
      host.client.send({ t: 'config', config: { ...CONFIG, laps: 1 + (k % 5) } });
      await w.pass(SEC / 30);
    }
    expect(host.client.send({ t: 'config', config: { ...CONFIG, laps: 4, weather: 'rain' } })).toBe(true);
    await w.pass(2 * SEC);
    expect(guest.room().config).toEqual({ ...CONFIG, laps: 4, weather: 'rain' });
    expect(w.codes()).toEqual([null, null]);
  });

  it('트랙을 받으며 퍼센트를 초마다 보내는 방장도 설정 · AI · 채팅 · 출발이 첫 번에 되고, 다 받으면 자리에 있다', async () => {
    const w = world();
    const host = await w.enter(HOST);
    const guest = await w.enter(GUEST);
    const press: Parameters<RoomClient['send']>[0][] = [
      ...[1, 2, 3, 4, 5, 1, 2, 3].map((laps) => ({ t: 'config', config: { ...CONFIG, laps } }) as const),
      ...Array.from({ length: 4 }, () => ({ t: 'ai', add: true }) as const), { t: 'chat', text: '간다' }, { t: 'start', without: [] },
    ];
    for (const [k, msg] of press.entries()) {
      if (msg.t === 'chat') guest.client.send({ t: 'ready', on: true });
      expect(host.client.send({ t: 'away', what: 'loading', pct: k })).toBe(true);
      expect(host.client.send(msg), msg.t).toBe(true);
      await w.pass(1000);
    }
    expect(guest.room()).toMatchObject({ phase: 'race', ai: [0, 1, 2, 3], config: { laps: 3 } });
    host.client.send({ t: 'away', what: null });
    await w.pass(1000);
    expect(guest.room().seats.find((s) => s.id === HOST)).toMatchObject({ away: null, pct: null });
    expect(w.codes()).toEqual([null, null]);
  });

  it('망이 10초 멎었다가 한꺼번에 닿아도 방이 받아 주는 20개를 넘지 않는다', async () => {
    const w = world();
    await w.enter(HOST);
    const guest = await w.enter(GUEST);
    await w.pass(15 * SEC); // 이어진 직후의 시각 묻기가 끝나고 통이 다시 찬다
    const freed = w.stick(10 * SEC);
    for (let k = 1; k <= 100; k++) {
      guest.client.send(carAt(k));
      await w.pass(100);
    }
    guest.client.send({ t: 'ready', on: true });
    await w.pass(5 * SEC);
    expect(w.landed.filter((at) => at === freed).length).toBeLessThanOrEqual(20);
    expect(guest.room().seats.find((s) => s.id === GUEST)).toMatchObject({ carId: 'car-100', ready: true });
    expect(w.codes()).toEqual([null, null]);
  });
});
