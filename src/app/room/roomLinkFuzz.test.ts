import { describe, expect, it } from 'vitest';
import { createRng } from '../../core/rng';
import { AccountState } from '../../online/account';
import type { ApiResult } from '../../online/api';
import { FakeClock, HostWire } from '../../online/room/clientTestKit';
import { readHello } from '../../online/room/hello';
import { BUDGET, RoomHost } from '../../online/room/roomHost';
import { T0 } from '../../online/room/roomTestKit';
import type { Conn, RoomCore } from '../../online/room/state';
import type { RoomAnswer, RoomEntryAnswer, RoomRequest } from '../../online/types';
import { SaveStore } from '../../save/store';
import { RoomLink } from './roomLink';

/**
 * RoomLink를 진짜 방 규칙에 이어 무작위로 두드린다: 두 방을 오가고 나가는 사이에 차고 · 불러오기 · 끊김 · 로그아웃을 섞은 뒤 가라앉히고 본다.
 * 고정 시험(roomLink.test)은 가짜 소켓이라 방에 무엇이 남는지 보지 못한다.
 * 실패하면 시드와 마지막 일들이 나온다.
 */
const SEEDS = 300, STEPS = 40;
const CARS = ['mazda-rx7', 'audi-r8-v10', 'lamborghini-aventador-svj', 'bmw-m4-csl'];
/** 두 방의 방장, 오가는 사람, 그 창에 로그인하는 다른 계정. */
const A = 1, Z = 9, ME = 2, OTHER = 3;

/** 방 여럿과 거기 들어가는 사람들. 모두 한 시계로 돈다. */
function world(lag: number) {
  const clock = new FakeClock();
  const rooms = new Map<string, { host: RoomHost; core(): RoomCore | null }>();
  /** 방의 코드와 만든 사람. */
  const made = new Map<string, number>();
  let serial = 0;

  function roomOf(code: string): RoomHost {
    const old = rooms.get(code);
    if (old) return old.host;
    let core: RoomCore | null = null, stop = (): void => {};
    const host = new RoomHost({
      load: () => core, save: (c) => { core = c; }, wipe: () => void rooms.delete(code),
      wake(at) {
        stop();
        if (at !== null) stop = clock.later(() => host.alarm(), Math.max(0, at - T0 - clock.now()));
      },
      sockets: () => [], now: () => T0 + clock.now(), seed: () => 7, budget: () => BUDGET.open,
    });
    rooms.set(code, { host, core: () => core });
    return host;
  }

  function player(id: number, apiLag: number) {
    const account = new AccountState(null);
    account.set({ id, nickname: `p${id}` });
    const save = new SaveStore(null);
    const wires: HostWire[] = [];
    let offline = false, timers = 0;

    const enterRoom = (want: RoomRequest, who: number): Promise<ApiResult<RoomEntryAnswer>> => new Promise((done) => {
      clock.later(() => {
        if (offline) return done({ ok: false, error: 'offline' });
        const code = 'code' in want ? want.code : String(100_000 + made.size);
        if (!('code' in want)) made.set(code, who);
        const use = made.get(code) === who ? 'create' : 'join';
        done({ ok: true, value: { code, url: 'wss://room.test', ticket: JSON.stringify({ id: who, code, use, iat: T0 + ++serial }) } });
      }, apiLag);
    });

    const room = (code: string): Promise<ApiResult<RoomAnswer>> => new Promise((done) => {
      clock.later(() => done(offline ? { ok: false, error: 'offline' } : { ok: true, value: rooms.has(code) ? { room: { host: `p${made.get(code)}` } } : {} }), apiLag);
    });

    const link = new RoomLink({ enterRoom, room }, account, save, {
      now: clock.now, random: () => 0.5,
      later(fn, ms) {
        let on = true;
        const end = (): void => {
          if (on) timers--;
          on = false;
        };
        timers++;
        const stop = clock.later(() => { end(); fn(); }, ms);
        return () => { end(); stop(); };
      },
      open(url) {
        const q = new URL(url).searchParams;
        const resume = q.get('resume');
        const ticket = resume === null ? JSON.parse(q.get('ticket')!) as { id: number; code: string; use: 'create' | 'join'; iat: number } : null;
        let host: RoomHost | null = null;
        const soon = (fn: () => void): void => void clock.later(fn, lag);
        const wire: HostWire = new HostWire((data) => soon(() => host?.message(wire.host, data)), soon, () => soon(() => host?.closed(wire.host)));
        wires.push(wire);
        if (offline) clock.later(() => wire.cut(), 5);
        else soon(() => {
          const n = ++serial;
          host = roomOf(ticket?.code ?? q.get('code')!);
          host.enter(wire.host, {
            hello: readHello(q.get('hello')!), resume: { token: `${n}`, hash: `hash-${n}` },
            pass: ticket ? { v: 1, aud: 'room', nick: `p${id}`, exp: T0 + 1e9, ...ticket } : { hash: `hash-${resume}` },
          });
        });
        return wire;
      },
    });
    return {
      account, save, link, wires, timers: () => timers,
      setOffline(on: boolean): void {
        offline = on;
        if (on) for (const w of wires) if (w.readyState < 2) w.cut();
      },
    };
  }
  return { clock, rooms, player };
}

/** 한 판. 지나간 연결 모습을 seen에 적는다. */
async function play(seed: number, seen: Set<string>): Promise<void> {
  const rng = createRng(seed);
  const w = world(rng.int(10, 200));
  const hosts = [w.player(A, 50), w.player(Z, 50)];
  for (const h of hosts) h.link.create();
  await w.clock.pass(1000);
  const [a, z] = hosts.map((h) => h.link.view()!.code!) as [string, string];

  const me = w.player(ME, rng.int(20, 400));
  const { link, account } = me;
  link.subscribe((v) => seen.add(!v ? 'null' : v.link.at === 'off' ? v.link.why : v.link.at));
  let garage = false, visible = true, offline = false, loading = false, pct = 0;
  const steps: readonly (readonly [weight: number, name: string, run: () => void])[] = [
    [12, 'A로', () => link.enter(a)], [8, 'Z로', () => link.enter(z)], [5, '새 방', () => link.create()], [7, '나감', () => link.leave()], [10, '다시', () => link.retry()],
    [10, '차고', () => link.setGarage((garage = !garage))],
    [10, '차', () => me.save.update((d) => { d.last.carId = rng.pick(CARS); })],
    [8, '불러오기', () => link.setLoading((loading = rng.chance(0.6)), (pct = rng.int(0, 99)))],
    [6, '창', () => link.setVisible((visible = !visible))],
    [10, '인터넷', () => me.setOffline((offline = !offline))], [4, '끊김', () => me.wires.at(-1)?.cut()],
    [4, '로그아웃', () => account.clear()], [3, '다른 계정', () => account.set({ id: OTHER, nickname: 'other' })], [3, '로그인', () => account.set({ id: ME, nickname: 'me' })],
  ];
  const bag = steps.flatMap(([weight, name, run]) => Array.from({ length: weight }, () => ({ name, run })));
  const log: string[] = [];
  for (let k = 0; k < STEPS; k++) {
    const { name, run } = rng.pick(bag);
    log.push(name);
    run();
    await w.clock.pass(rng.chance(0.05) ? 120_000 : Math.floor(rng.next() ** 3 * 8000)); // 대개 바로 잇달아, 가끔 몇 초 뒤. 아주 가끔은 다시 잇기를 그칠 만큼 뒤
  }

  // 가라앉힌다: 인터넷과 로그인이 돌아오고 차고에서 나와, 방이 없으면 들어간다
  me.setOffline(false);
  link.setGarage(false);
  if (account.id === undefined) account.set({ id: ME, nickname: 'me' });
  const last = link.view();
  if (!last || last.link.at === 'off') link.enter(last?.code && w.rooms.has(last.code) ? last.code : a);
  await w.clock.pass(100_000);

  const at = `시드 ${seed}: … ${log.slice(-8).join(' · ')}`;
  const view = link.view()!;
  expect(view.link, at).toEqual({ at: 'on' });
  const seats = [...w.rooms].flatMap(([code, { core }]) => core()!.seats.filter((s) => (s.id === ME || s.id === OTHER) && s.lostAt === null).map((s) => ({ code, id: s.id, carId: s.carId })));
  expect(seats, at).toEqual([{ code: view.code, id: account.id, carId: me.save.data.last.carId }]);
  const open = me.wires.filter((x) => x.readyState < 2);
  expect(open.length, at).toBe(1);
  expect(open[0]!.host.attachment as Conn, at).toMatchObject({ away: loading ? 'loading' : null, pct: loading ? pct : null, visible });
  link.leave();
  expect(me.timers(), at).toBe(0);
}

describe('무작위 순서', () => {
  it(`시드 ${SEEDS}개: 가라앉으면 방 하나에 한 번만 앉아 있고 방은 마지막 차 · 자리 비움 · 퍼센트를 안다. 나가면 소켓도 타이머도 남지 않는다`, async () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= SEEDS; seed++) await play(seed, seen);
    expect([...seen].sort(), '지나가 보지 못한 모습이 있다').toEqual(['account', 'again', 'entering', 'login', 'null', 'offline', 'on']);
  }, 30_000);
});
