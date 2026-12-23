import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api';
import type { RoomEntryAnswer, RoomRequest } from '../types';
import { RoomClient } from './client';
import type { RoomNews, RoomState } from './client';
import { FakeClock, FakeSocket, settle } from './clientTestKit';
import { readHello } from './hello';
import { CLOSE, ROOM_PROTOCOL } from './protocol';
import type { ClientMsg, RaceView, RoomConfig, RoomView, RunnerView, SeatView } from './protocol';
import { LINE } from './sheet';
import type { Batch, Book, News } from './sheet';
import { encodeBook, encodeNews, openBatch, openBook } from './sheetCodec';

/** 방 클라이언트: 가짜 소켓 · 가짜 시계로 끊김과 다시 잇기를 본다(진짜 시간은 기다리지 않는다). */

/** 등급 제한이 있는 방: 소식마다 새 목록이 오므로, 참조로 견주면 설정이 언제나 바뀐 것처럼 보인다. */
const CONFIG: RoomConfig = { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: ['A', 'B'], bump: true };
const CAR = { carId: 'car-a', paint: null, carClass: 'S' };
const CAR_B = { carId: 'car-b', paint: 0x2366c4, carClass: 'A' };
const ME = 7, HOST = 3;
/** 서버 시각의 시작. 내 시계는 1000에서 시작한다. */
const S0 = 1_800_000_000_000;

const seat = (id: number, more: Partial<SeatView> = {}): SeatView =>
  ({ id, nick: `p${id}`, slot: id - 1, ...CAR, wins: 0, ready: false, away: null, pct: null, lost: false, build: '3.1', ...more });
const runner = (id: number, more: Partial<RunnerView> = {}): RunnerView =>
  ({ id, nick: `p${id}`, carId: 'car-a', paint: null, laps: 0, ms: null, bestLapMs: null, out: false, ...more });
/** 방(방장과 나). mine은 내 줄에서 다른 칸. */
const lobby = (more: Partial<RoomView> = {}, mine: Partial<SeatView> = {}): RoomView =>
  ({ code: '048291', hostId: HOST, phase: 'lobby', raceNo: 0, config: CONFIG, seats: [seat(HOST), seat(ME, mine)], grid: [HOST, ME], ai: [], race: null, results: null, resultsUntil: null, ...more });
const GO = S0 + 7000;
const raceOf = (mine: Partial<RunnerView> | null = {}, goAt = GO): RaceView =>
  ({ goAt, seed: 9, ai: [], aiClass: 'S', deadlineMs: null, runners: [runner(HOST), ...(mine ? [runner(ME, mine)] : [])] });
const racing = (mine: Partial<RunnerView> | null = {}, goAt = GO): RoomView => lobby({ phase: 'race', raceNo: 1, race: raceOf(mine, goAt) });

/** 장부에 이어진 조각. cov로 서로 가린다. */
const newsOf = (cov: number, r = 0): News => ({ runner: r, at: cov + 5, from: 0, cov, assists: 0, mark: null, late: false, lines: [{ tick: 0, kind: LINE.keys, value: 4 }] });
const bookOf = (seq: number, gathering = false): Book =>
  ({ seq, at: 50, gathering, sheets: [0, 1].map(() => ({ cov: 40, assists: 0, lines: [], spans: [] })) });
const BATCH: Batch = { from: 0, cov: 12, assists: 2, mark: { tick: 12, hash: 0x1234abcd }, lines: [{ tick: 3, kind: LINE.keys, value: 4 }] };

type Enter = ApiResult<RoomEntryAnswer>;
const OFFLINE: Enter = { ok: false, error: 'offline' };

/** answers = 다음 입장권 답들(비면 새 입장권). 첫 답은 만들자마자 가져간다. */
function bench({ want = { create: true } as RoomRequest, random = 0.5, answers = [] as (Enter | (() => never))[] } = {}) {
  let tickets = 0, tokens = 0, slept = 0;
  const clock = new FakeClock();
  const sockets: FakeSocket[] = [];
  const asked: RoomRequest[] = [];
  const rig = { openThrows: false };
  /** 맞춘 타이머들의 길이. */
  const waits: number[] = [];
  const client = new RoomClient({
    want, build: '3.1', car: CAR, config: CONFIG,
    enter: async (w) => {
      asked.push(w);
      const next = answers.shift();
      if (typeof next === 'function') return next();
      return next ?? { ok: true, value: { code: '048291', url: 'wss://room.test', ticket: `ticket-${++tickets}` } };
    },
    open: (url) => {
      if (rig.openThrows) throw new Error(`열 수 없는 주소 ${url}`);
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    now: clock.now,
    wall: () => S0 + slept + clock.now(),
    later: (fn, ms) => {
      waits.push(ms);
      return clock.later(fn, ms);
    },
    random: () => random,
  });
  const states: RoomState[] = [];
  const news: RoomNews[] = [];
  client.subscribe((s) => states.push(s));
  client.on((n) => news.push(n));

  const b = {
    client, sockets, asked, states, news, rig, waits,
    get socket(): FakeSocket { return sockets.at(-1)!; },
    get link() { return client.state().link; },
    get timers() { return clock.waiting; },
    get now() { return clock.now(); },
    /** 지금 서버 시각. */
    get server() { return S0 + slept + clock.now() - 1000; },
    pass: (ms: number): Promise<void> => clock.pass(ms),
    stall: (ms: number): void => clock.stall(ms),
    /** 노트북이 잠든다: 내 시계와 타이머가 함께 서 있고 벽시계와 방의 시각만 간다. */
    sleep(ms: number): void { slept += ms; },
    /** 방이 받아 준다. */
    welcome(room: RoomView = lobby()): void {
      b.socket.readyState = 1;
      b.socket.say({ t: 'welcome', you: ME, resume: `token-${++tokens}`, now: b.server, room });
    },
    /** 들어가서 방에 선다. */
    async enter(room?: RoomView): Promise<void> {
      await settle();
      b.welcome(room);
    },
    /** 인터넷이 끊겼다가 다음 다시 잇기에서 소켓이 열린다(아직 방의 답은 없다). 끊긴 동안 할 일은 meanwhile. */
    async cut(meanwhile: () => void = () => {}): Promise<void> {
      b.socket.shut();
      meanwhile();
      const { link } = b;
      if (link.at === 'again') await b.pass(link.nextAt! - b.now);
    },
  };
  return b;
}

const params = (s: FakeSocket): Record<string, string> => Object.fromEntries([...s.url.searchParams].filter(([k]) => k !== 'hello'));
const helloOf = (s: FakeSocket) => readHello(s.url.searchParams.get('hello')!);

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => {
  // 입장권과 토큰은 어떤 길로도 찍히지 않는다
  expect(JSON.stringify(errors.mock.calls.map((c: unknown[]) => c.map(String)))).not.toMatch(/ticket|token/);
  errors.mockRestore();
});

describe('들어가기', () => {
  it('입장권을 받아 소켓을 열고, 방의 환영을 받으면 이어진 것이다', async () => {
    const b = bench();
    expect(b.client.state()).toStrictEqual({ link: { at: 'entering' }, you: null, room: null });
    await settle();
    expect(b.asked).toEqual([{ create: true }]);
    expect(b.sockets).toHaveLength(1);
    expect(`${b.socket.url.host}${b.socket.url.pathname}`).toBe('room.test/ws');
    expect(params(b.socket)).toEqual({ ticket: 'ticket-1' });
    expect(helloOf(b.socket)).toStrictEqual({ v: ROOM_PROTOCOL, build: '3.1', car: CAR, config: CONFIG, win: '0.5', again: false });
    expect(b.socket.binaryType).toBe('arraybuffer');
    expect(b.states).toHaveLength(0);

    b.welcome();
    expect(b.client.state()).toStrictEqual({ link: { at: 'on' }, you: ME, room: lobby() });
    expect(b.states).toEqual([b.client.state()]);
    expect(b.socket.said).toEqual([]);
  });

  it.each([
    ['방 없음', { ok: true, value: {} }, { at: 'off', why: 'missing' }],
    ['로그인 풀림', { ok: false, error: 'auth' }, { at: 'off', why: 'login' }],
    ['다른 탭이 다른 계정으로 로그인', { ok: false, error: 'account' }, { at: 'off', why: 'account' }],
    ['한도', { ok: false, error: 'limited', retryAfterSec: 40 }, { at: 'off', why: 'limited', retryAfterSec: 40 }],
    ['방 서버를 꺼 둠', { ok: false, error: 'server', detail: 'room' }, { at: 'off', why: 'server' }],
    ['서버 오류', { ok: false, error: 'server', detail: 'http 500' }, { at: 'off', why: 'server' }],
  ] satisfies [string, Enter, object][])('입장권을 받지 못하면 까닭을 남기고 그친다: %s', async (_, answer, link) => {
    const b = bench({ answers: [answer] });
    await settle();
    expect(b.link).toStrictEqual(link);
    expect(b.states).toHaveLength(1);
    await b.pass(600_000);
    expect([b.asked.length, b.sockets.length, b.timers]).toEqual([1, 0, 0]);
  });

  it('인터넷이 끊겨 입장권을 못 받으면 다시 해 본다', async () => {
    const b = bench({ answers: [OFFLINE] });
    await settle();
    expect(b.link).toStrictEqual({ at: 'again', tries: 1, nextAt: 2000 });
    await b.pass(1000);
    expect(b.link).toStrictEqual({ at: 'again', tries: 1, nextAt: null });
    await b.enter();
    expect(b.link).toStrictEqual({ at: 'on' });
  });

  it('방을 만든 뒤에 소켓이 끊기면 새 방이 아니라 그 코드로 다시 들어간다', async () => {
    const b = bench();
    await settle();
    await b.cut();
    expect(b.asked).toEqual([{ create: true }, { code: '048291' }]);
    expect(params(b.socket)).toEqual({ ticket: 'ticket-2' });
  });

  it('입장권 받기가 던지거나 주소를 열 수 없어도 멈춰 서지 않는다', async () => {
    const b = bench({ answers: [() => { throw new Error('버그'); }] });
    await settle();
    expect(b.link).toMatchObject({ at: 'again', tries: 1 });
    expect(errors).toHaveBeenCalledTimes(1);
    b.rig.openThrows = true;
    await b.pass(1000);
    expect(b.link).toMatchObject({ at: 'again', tries: 2 });
    b.rig.openThrows = false;
    await b.pass(2000);
    await b.enter();
    expect(b.link).toStrictEqual({ at: 'on' });
  });
});

describe('방이 닫음', () => {
  const FINAL = Object.entries(CLOSE).filter(([why]) => why !== 'retry');

  it.each(FINAL)('%s: 까닭을 남기고 다시 잇지 않는다', async (why, code) => {
    for (const inside of [false, true]) {
      const b = bench();
      await settle();
      if (inside) b.welcome();
      b.socket.shut(code);
      expect(b.link).toStrictEqual({ at: 'off', why });
      await b.pass(600_000);
      b.client.retryNow();
      await settle();
      expect([b.sockets.length, b.timers]).toEqual([1, 0]);
    }
  });

  it('모르는 4000번대(새 방 서버)도 다시 잇지 않는다', async () => {
    const b = bench();
    await b.enter();
    b.socket.shut(4099);
    expect(b.link).toStrictEqual({ at: 'off', why: 'server' });
  });

  it.each([1000, 1001, 1006, 1011, 3000, CLOSE.retry])('%i이면 다시 잇는다', async (code) => {
    const b = bench();
    await b.enter();
    b.socket.shut(code);
    expect(b.link).toStrictEqual({ at: 'again', tries: 1, nextAt: 2000 });
    expect(b.client.state().room).toStrictEqual(lobby()); // 보던 방은 그대로 보인다
  });

  it('끊긴 소켓이 코드를 주지 않아도 다시 잇는다', async () => {
    const b = bench();
    await b.enter();
    b.socket.shut(undefined);
    expect(b.link).toMatchObject({ at: 'again' });
  });
});

describe('다시 잇기', () => {
  /** 잇는 족족 끊긴다. 기다린 시간들. */
  async function waits(random: number, room?: RoomView) {
    const b = bench({ random });
    await b.enter(room);
    b.socket.shut();
    const got: number[] = [];
    while (b.link.at === 'again') {
      expect(b.link.tries).toBe(got.length + 1);
      const wait = b.link.nextAt! - b.now;
      got.push(wait / 1000);
      await b.pass(wait);
      b.socket.shut();
    }
    return { b, got };
  }

  it('1 · 2 · 4 … 30초로 늘려 열 번 해 보고 그친다', async () => {
    const { b, got } = await waits(0.5);
    expect(got).toEqual([1, 2, 4, 8, 16, 30, 30, 30, 30, 30]);
    expect(b.link).toStrictEqual({ at: 'off', why: 'offline' });
    expect(b.timers).toBe(0);
    expect(b.asked).toHaveLength(1); // 재입장 토큰이 거절된 적이 없으니 입장권은 쓰지 않았다
  });

  it('여럿이 한꺼번에 끊겨도 겹쳐 두드리지 않게 20%까지 흔든다', async () => {
    expect((await waits(0)).got[2]).toBeCloseTo(3.2);
    expect((await waits(1)).got[2]).toBeCloseTo(4.8);
  });

  it('그친 뒤에도 사람이 부르면 처음부터 다시 센다', async () => {
    const { b } = await waits(0.5);
    b.client.retryNow();
    expect(b.link).toStrictEqual({ at: 'again', tries: 1, nextAt: null });
    b.socket.shut();
    expect(b.link).toMatchObject({ at: 'again', tries: 2 });
    b.client.retryNow();
    await b.enter();
    expect(b.link).toStrictEqual({ at: 'on' });
  });

  describe('내가 달리는 동안', () => {
    it('인터넷이 돌아온 것을 늦게 알지 않게 2초마다 해 본다. 그치기까지는 대기실만큼 버틴다', async () => {
      const { b, got } = await waits(0.5, racing());
      expect(got).toEqual([1, ...Array<number>(90).fill(2)]);
      expect(b.link).toStrictEqual({ at: 'off', why: 'offline' });
      const sum = (list: number[]) => list.reduce((x, y) => x + y, 0);
      expect(sum(got)).toBe(sum((await waits(0.5)).got));
      expect(b.asked).toHaveLength(1);
    });

    it('흔들기는 그대로다', async () => {
      expect((await waits(0, racing())).got[5]).toBeCloseTo(1.6);
      expect((await waits(1, racing())).got[5]).toBeCloseTo(2.4);
    });

    it('결승한 뒤에도 판이 끝날 때까지 그렇다', async () => {
      expect((await waits(0.5, racing({ ms: 90_000 }))).got).toHaveLength(91);
    });

    it.each([
      ['남들이 달리는 동안 대기실에 있다', racing(null)], ['포기했다', racing({ out: true })],
      ['결과를 본다', { ...racing(), phase: 'results' as const, results: [] }],
    ])('%s: 대기실의 간격이다', async (_, room) => {
      expect((await waits(0.5, room)).got).toEqual([1, 2, 4, 8, 16, 30, 30, 30, 30, 30]);
    });

    it('토큰이 거절되어 시도마다 입장권을 받아야 하면 대기실의 간격으로 처음부터 센다(입장권은 10분에 30장이다)', async () => {
      const answers: Enter[] = [];
      const b = bench({ answers });
      await b.enter(racing());
      b.socket.shut();
      for (let k = 0; k < 20; k++) {
        await b.pass(2000);
        b.socket.shut();
      }
      expect(b.link).toMatchObject({ at: 'again', tries: 21 });
      await b.pass(2000);
      answers.push(...Array<Enter>(20).fill(OFFLINE));
      b.socket.shut(CLOSE.auth);
      await settle();
      const got: number[] = [];
      while (b.link.at === 'again') {
        got.push((b.link.nextAt! - b.now) / 1000);
        await b.pass(b.link.nextAt! - b.now);
      }
      expect(got).toEqual([1, 2, 4, 8, 16, 30, 30, 30, 30, 30]);
    });

    it('오래 끊겼다 이어 보니 판이 끝나 있었다: 곧 또 끊겨도 그치지 않고 처음부터 센다', async () => {
      const b = bench();
      await b.enter(racing());
      for (let k = 0; k < 30; k++) await b.cut();
      b.welcome(lobby({ raceNo: 1 }));
      await b.pass(3000);
      b.socket.shut();
      expect(b.link).toStrictEqual({ at: 'again', tries: 1, nextAt: b.now + 1000 });
    });

    /** 지금 나선 시도가 환영을 기다리다 그칠 때까지(ms). */
    async function patience(b: ReturnType<typeof bench>): Promise<number> {
      const { socket, now } = b;
      while (!socket.closed) await b.pass(100);
      return b.now - now;
    }

    it('환영은 5초만 기다리되, 셋째마다 대기실만큼 10초를 기다린다(새 연결에 5초가 넘게 드는 느린 회선도 이어지게)', async () => {
      const b = bench();
      await b.enter(racing());
      b.socket.shut();
      const got: number[] = [];
      for (let k = 0; k < 7; k++) {
        if (b.link.at === 'again') await b.pass(b.link.nextAt! - b.now);
        got.push(await patience(b));
      }
      expect(got).toEqual([5000, 5000, 10_000, 5000, 5000, 10_000, 5000]);
    });

    it('retryNow로 나선 시도는 늘 10초를 기다린다: 잇는 중에 부른 것 · 기다리다 부른 것 · 그친 뒤에 부른 것', async () => {
      const b = bench();
      await b.enter(racing());
      await b.cut();
      b.client.retryNow();
      expect(await patience(b)).toBe(5000); // 이미 나선 것은 그대로 두고
      expect(await patience(b)).toBe(10_000); // 둘째를 바로
      await b.pass(2000);
      expect(await patience(b)).toBe(10_000);
      b.client.retryNow();
      expect(await patience(b)).toBe(10_000); // 넷째
      await b.pass(2000);
      expect(await patience(b)).toBe(5000); // 그다음부터는 원래대로
      const { b: off } = await waits(0.5, racing());
      off.client.retryNow();
      expect(await patience(off)).toBe(10_000);
    });

    it.each([
      ['1등이 들어와 정해진 마감 + 5초', 40_000, 45_000], ['1등이 없으면 판의 최대 길이(2랩이면 8분)', null, 480_000],
    ])('끊긴 채로 판이 끝났을 때가 지나면(%s) 대기실의 간격으로 처음부터 센다', async (_, deadlineMs, overAt) => {
      const b = bench();
      await b.enter(racing());
      b.socket.say({ t: 'room', room: { ...racing(), race: { ...raceOf(), deadlineMs } } });
      while (b.server < GO + overAt - 30_000) { // 끝나기 30초 전까지는 이어져 있다
        await b.pass(1000);
        b.socket.text('q');
      }
      b.socket.shut();
      const got: number[] = [];
      while (b.link.at === 'again') {
        const wait = b.link.nextAt! - b.now;
        if (b.server >= GO + overAt) got.push(wait / 1000);
        else expect(wait).toBeLessThanOrEqual(2000);
        await b.pass(wait);
        b.socket.shut();
      }
      expect(got).toEqual([1, 2, 4, 8, 16, 30, 30, 30, 30, 30]);
    });

    it('retryNow(인터넷이 돌아옴)는 기다리는 중이면 바로, 잇는 중이면 그것이 실패하자마자 한 번 더 한다', async () => {
      const b = bench();
      await b.enter(racing());
      for (let k = 0; k < 20; k++) await b.cut();
      b.socket.shut();
      b.client.retryNow();
      expect([b.sockets.length, b.link]).toEqual([22, { at: 'again', tries: 21, nextAt: null }]);
      b.client.retryNow();
      await b.pass(10_000);
      expect([b.sockets.length, b.link]).toEqual([23, { at: 'again', tries: 22, nextAt: null }]);
      b.welcome(racing());
      expect(b.link).toStrictEqual({ at: 'on' });
    });
  });

  it('재입장 토큰으로 잇고, 토큰은 환영을 받을 때마다 새것으로 바뀐다', async () => {
    const b = bench();
    await b.enter();
    b.socket.say({ t: 'room', room: lobby({ config: { ...CONFIG, laps: 5 } }) });
    await b.cut();
    expect(params(b.socket)).toEqual({ code: '048291', resume: 'token-1' });
    expect(helloOf(b.socket)).toMatchObject({ config: { laps: 5 } }); // 그사이 방이 사라졌으면 마지막으로 본 설정으로 다시 짓는다
    b.welcome();
    await b.pass(10_000);
    await b.cut();
    expect(params(b.socket)).toEqual({ code: '048291', resume: 'token-2' });
    expect(b.asked).toHaveLength(1);
  });

  it.each([['auth', CLOSE.auth], ['missing', CLOSE.missing]])('토큰이 거절되면(%s) 기다리지 않고 새 입장권으로 한 번 더 해 본다', async (why, code) => {
    const b = bench();
    await b.enter();
    await b.cut();
    b.socket.shut(code);
    await settle();
    expect(b.link).toStrictEqual({ at: 'again', tries: 1, nextAt: null });
    expect(b.asked).toEqual([{ create: true }, { code: '048291' }]);
    expect(params(b.socket)).toEqual({ ticket: 'ticket-2' });
    b.socket.shut(code);
    expect(b.link).toStrictEqual({ at: 'off', why });
  });

  it('창 번호는 창마다 하나로 끝까지 같고, 한 번이라도 환영을 받은 창은 그렇다고 밝힌다(방이 어느 창의 자리인지 가린다)', async () => {
    const b = bench({ random: 0.25 });
    const seen = () => { const h = helloOf(b.socket); return typeof h === 'object' && [h.win, h.again]; };
    await settle();
    expect(seen()).toEqual(['0.25', false]);
    await b.cut();
    await settle();
    expect(seen()).toEqual(['0.25', false]); // 두 번째 시도지만 아직 들어온 적이 없다
    b.welcome();
    await b.cut();
    expect(seen()).toEqual(['0.25', true]);
    b.socket.shut(CLOSE.auth);
    await settle();
    expect([params(b.socket), seen()]).toEqual([{ ticket: 'ticket-3' }, ['0.25', true]]);
    // 그사이 다른 창이 이어받았다: 또 밀고 들어가지 않는다
    b.socket.shut(CLOSE.replaced);
    await b.pass(60_000);
    expect([b.link, b.sockets.length]).toEqual([{ at: 'off', why: 'replaced' }, 4]);
  });

  it('토큰 자리에서 받은 다른 까닭은 그대로 끝이다', async () => {
    const b = bench();
    await b.enter();
    await b.cut();
    b.socket.shut(CLOSE.kicked);
    expect(b.link).toStrictEqual({ at: 'off', why: 'kicked' });
  });

  it('이어지자마자 끊기기를 되풀이하면 계속 늘리고, 10초를 버틴 뒤의 끊김은 처음부터 센다', async () => {
    const b = bench();
    await b.enter();
    for (const tries of [1, 2, 3]) {
      b.socket.shut();
      expect(b.link).toMatchObject({ at: 'again', tries });
      await b.pass(10_000);
      b.welcome();
      await b.pass(tries < 3 ? 9000 : 10_000);
    }
    b.socket.shut();
    expect(b.link).toMatchObject({ at: 'again', tries: 1 });
  });

  it('retryNow는 기다리는 중이면 바로 잇고, 이미 잇는 중이면 겹쳐 열지 않는다', async () => {
    const b = bench();
    b.client.retryNow();
    await settle();
    b.client.retryNow();
    b.welcome();
    b.client.retryNow();
    await settle();
    expect([b.asked.length, b.sockets.length]).toEqual([1, 1]);
    b.socket.shut();
    b.client.retryNow();
    expect(b.sockets).toHaveLength(2);
    b.client.retryNow();
    await b.pass(5000); // 기다리던 타이머가 남아 또 여는 일도 없다
    expect(b.sockets).toHaveLength(2);
  });

  describe('잇는 중에 부른 retryNow(인터넷이 돌아온 바로 그때)는 그 시도가 실패하면 쓴다', () => {
    it('기다리지 않고 바로 한 번 더. 그것도 실패하면 다시 기다린다', async () => {
      const b = bench();
      await b.enter();
      await b.cut();
      b.client.retryNow();
      b.client.retryNow();
      expect(b.sockets).toHaveLength(2);
      b.socket.shut();
      expect(b.sockets).toHaveLength(3);
      expect(b.link).toStrictEqual({ at: 'again', tries: 2, nextAt: null });
      b.socket.shut();
      expect(b.link).toStrictEqual({ at: 'again', tries: 3, nextAt: b.now + 4000 });
    });

    it('열째여도 그치지 않고 한 번 더 한다', async () => {
      const b = bench();
      await b.enter();
      for (let k = 0; k < 10; k++) await b.cut();
      expect(b.link).toStrictEqual({ at: 'again', tries: 10, nextAt: null });
      b.client.retryNow();
      b.socket.shut();
      expect(b.link).toStrictEqual({ at: 'again', tries: 10, nextAt: null });
      b.socket.shut();
      expect(b.link).toStrictEqual({ at: 'off', why: 'offline' });
    });

    it('토큰이 거절되어 입장권을 받는 데까지가 한 시도다', async () => {
      const answers: Enter[] = [];
      const b = bench({ answers });
      await b.enter();
      await b.cut();
      b.client.retryNow();
      answers.push(OFFLINE);
      b.socket.shut(CLOSE.auth);
      await settle();
      expect(b.asked).toHaveLength(3);
      expect(params(b.socket)).toEqual({ ticket: 'ticket-2' });
      expect(b.link).toStrictEqual({ at: 'again', tries: 2, nextAt: null });
    });

    it('이어졌거나 끝났으면 잊는다', async () => {
      const b = bench();
      await b.enter();
      await b.cut();
      b.client.retryNow();
      b.welcome();
      await b.pass(10_000);
      b.socket.shut();
      expect(b.link).toStrictEqual({ at: 'again', tries: 1, nextAt: b.now + 1000 });

      await b.pass(1000);
      b.client.retryNow();
      b.socket.shut(CLOSE.kicked);
      b.client.retryNow();
      expect([b.link, b.sockets.length]).toEqual([{ at: 'off', why: 'kicked' }, 3]);
    });
  });

  it('10초 안에 방의 환영이 없으면(열리지 않거나, 열렸는데 말이 없으면) 버리고 다시 한다', async () => {
    const b = bench();
    await settle();
    await b.pass(9999);
    expect(b.link).toStrictEqual({ at: 'entering' });
    await b.pass(1);
    expect(b.sockets[0]!.closed).toBe(true);
    expect(b.link).toMatchObject({ at: 'again', tries: 1 });
    await b.pass(1000);
    b.socket.readyState = 1;
    b.socket.text('q'); // 핑의 자동 응답은 방이 깨어 있다는 뜻이 아니다
    await b.pass(10_000);
    expect(b.sockets[1]!.closed).toBe(true);
    expect(b.link).toMatchObject({ at: 'again', tries: 2 });
  });

  it('버린 소켓에서 늦게 온 일은 모두 무시한다', async () => {
    const b = bench();
    await settle();
    await b.pass(11_000);
    const [old, fresh] = b.sockets as [FakeSocket, FakeSocket];
    old.say({ t: 'welcome', you: ME, resume: 'token-old', now: b.server, room: lobby() });
    expect(b.client.state().room).toBeNull();
    b.welcome();
    const { states, news } = b;
    const seen = states.length, sheets: (News | Book)[] = [];
    b.client.onSheets((v) => sheets.push(v));
    old.say({ t: 'room', room: racing() });
    old.say({ t: 'chat', id: HOST, nick: 'p3', text: '늦은 말' });
    old.bytes(encodeNews(newsOf(1)));
    old.shut(CLOSE.replaced); // 새 소켓이 옛 소켓을 밀어냈다
    expect([states.length, news.length, sheets.length]).toEqual([seen, 0, 0]);
    expect(b.link).toStrictEqual({ at: 'on' });
    expect(fresh.closed).toBe(false);
  });

  it('입장권을 기다리는 사이 그만두면 늦게 온 입장권으로 소켓을 열지 않는다', async () => {
    const b = bench();
    b.client.leave();
    await settle();
    expect(b.sockets).toHaveLength(0);
  });
});

describe('살아 있는지 보기', () => {
  it('들어오자마자, 그 뒤로 10초마다 핑을 보내고, 25초 동안 아무것도 오지 않으면 끊긴 것이다', async () => {
    const b = bench();
    await b.enter();
    expect(b.socket.pings).toBe(1);
    await b.pass(24_999);
    expect(b.socket.pings).toBe(3);
    expect(b.link).toStrictEqual({ at: 'on' });
    await b.pass(1);
    expect(b.link).toMatchObject({ at: 'again', tries: 1 });
    expect(b.sockets[0]!.closed).toBe(true);
  });

  it('내가 달리는 동안에는 4초마다 묻고 12초 만에 안다. 판이 끝나면 다시 10초 · 25초다', async () => {
    const b = bench();
    await b.enter();
    const see = (room: RoomView): void => { b.socket.say({ t: 'room', room }); b.socket.text('q'); };
    see(racing());
    await b.pass(10_000); // 대기실에서 맞춰 둔 핑이 먼저 온다
    expect(b.socket.pings).toBe(2);
    b.socket.text('q');
    await b.pass(8000);
    expect(b.socket.pings).toBe(4);
    see(lobby({ raceNo: 1 }));
    await b.pass(4000); // 달리며 맞춰 둔 핑
    expect(b.socket.pings).toBe(5);
    b.socket.text('q');
    await b.pass(20_000);
    expect(b.socket.pings).toBe(7);
    await b.pass(4999);
    expect(b.link).toStrictEqual({ at: 'on' });
    see(racing());
    await b.pass(11_999);
    expect(b.link).toStrictEqual({ at: 'on' });
    await b.pass(1);
    expect(b.link).toStrictEqual({ at: 'again', tries: 1, nextAt: b.now + 1000 });
  });

  it('밀리초보다 잘게 맞추지 않는다: 브라우저는 소수를 버려, 기한 바로 앞에서 0ms 타이머로 핑을 쏟아 낸다', async () => {
    const b = bench();
    await b.enter();
    await b.pass(3000.6);
    b.socket.text('q');
    const { pings } = b.socket;
    await b.pass(25_001);
    expect(b.link).toMatchObject({ at: 'again', tries: 1 });
    expect(b.sockets[0]!.pings - pings).toBe(2);
    expect(b.waits.filter((ms) => !Number.isInteger(ms))).toEqual([]);
  });

  it('무엇이든 오면 살아 있다', async () => {
    const b = bench();
    await b.enter();
    for (let k = 0; k < 12; k++) {
      await b.pass(20_000);
      if (k % 3 === 0) b.socket.text('q');
      else if (k % 3 === 1) b.socket.text('모르는 말');
      else b.socket.bytes(new Uint8Array([9]));
    }
    expect(b.link).toStrictEqual({ at: 'on' });
    expect(b.sockets).toHaveLength(1);
  });

  it('타이머가 늦게 돈 것이면(잠든 노트북) 바로 끊지 않고 핑의 답을 기다려 본다', async () => {
    const b = bench();
    await b.enter();
    await b.pass(5000);
    b.stall(3_600_000);
    const before = b.socket.pings;
    await b.pass(1);
    expect(b.socket.pings).toBe(before + 1);
    expect(b.link).toStrictEqual({ at: 'on' });
    b.socket.text('q');
    await b.pass(20_000);
    expect(b.link).toStrictEqual({ at: 'on' });
  });

  it('그 핑에도 답이 없으면 5초 뒤 끊긴 것으로 친다', async () => {
    const b = bench();
    await b.enter();
    b.stall(3_600_000);
    await b.pass(4999);
    expect(b.link).toStrictEqual({ at: 'on' });
    await b.pass(1);
    expect(b.link).toMatchObject({ at: 'again', tries: 1 });
  });

  it('오래 가린 탭(타이머가 1분에 한 번): 답이 오는 동안은 이어져 있고, 끊긴 것도 두 번째에는 안다', async () => {
    const b = bench();
    await b.enter();
    for (let k = 0; k < 5; k++) {
      b.stall(60_000);
      await b.pass(0);
      b.socket.text('q');
      expect(b.link).toStrictEqual({ at: 'on' });
    }
    b.stall(60_000);
    await b.pass(0);
    b.stall(60_000);
    await b.pass(0);
    expect(b.link).toMatchObject({ at: 'again' });
  });

  it('heardAt은 무엇이든 마지막으로 들은 때다: 이쪽이 멈춰 있던 것은 들은 것이 아니다', async () => {
    const b = bench();
    await b.enter();
    expect(b.client.heardAt).toBe(b.now);
    for (const hear of [() => b.socket.text('q'), () => b.socket.bytes(new Uint8Array([9]))]) {
      await b.pass(3000);
      expect(b.client.heardAt).toBe(b.now - 3000);
      hear();
      expect(b.client.heardAt).toBe(b.now);
    }
    const last = b.now;
    b.stall(3_600_000);
    await b.pass(1);
    expect(b.client.heardAt).toBe(last);
  });

  it('ping()은 바로 물어보되 박자는 그대로다. 열려 있지 않으면 아무 일도 없다', async () => {
    const b = bench();
    b.client.ping();
    await settle();
    b.client.ping();
    expect(b.socket.pings).toBe(0);
    b.welcome();
    await b.pass(9000);
    b.client.ping();
    expect(b.socket.pings).toBe(2);
    await b.pass(999);
    expect(b.socket.pings).toBe(2);
    await b.pass(1);
    expect(b.socket.pings).toBe(3);
    await b.pass(14_999);
    expect(b.link).toStrictEqual({ at: 'on' });
    await b.pass(1);
    expect(b.link).toMatchObject({ at: 'again' }); // 물어본 것이 끊긴 것으로 칠 때를 미루지도 않는다
    b.client.ping();
  });
});

describe('화면이 읽는 것', () => {
  it('방이 바뀔 때만 새 객체다', async () => {
    const b = bench();
    await b.enter();
    const first = b.client.state();
    b.socket.text('q');
    b.socket.say({ t: 'time', c: b.now, s: b.server });
    b.socket.say({ t: 'chat', id: HOST, nick: 'p3', text: 'ㄱ?' });
    expect(b.client.state()).toBe(first);
    expect(b.states).toHaveLength(1);
    const next = lobby({ ai: [0] });
    b.socket.say({ t: 'room', room: next });
    expect(b.client.state()).not.toBe(first);
    expect(b.client.state()).toStrictEqual({ ...first, room: next });
    expect(b.states).toHaveLength(2);
  });

  it('한 번 일어나는 일은 받은 그대로 따로 알린다', async () => {
    const b = bench();
    await b.enter();
    const all: RoomNews[] = [
      { t: 'chat', id: HOST, nick: 'p3', text: 'ㄱ?' },
      { t: 'notice', what: 'joined', id: 9, nick: 'p9' },
      { t: 'no', why: 'class' },
      { t: 'no', why: 'chat' },
      { t: 'go', race: raceOf(), now: b.server },
      { t: 'finish', id: HOST, ms: 151_234.5, deadlineMs: 181_234.5 },
    ];
    for (const n of all) b.socket.say(n);
    expect(b.news).toStrictEqual(all);
  });

  it('해지하면 그만 듣고, 듣는 쪽이 던져도 다른 쪽과 연결은 멀쩡하다', async () => {
    const b = bench();
    const heard: string[] = [];
    const offs = [
      b.client.subscribe(() => { throw new Error('화면 버그'); }),
      b.client.subscribe((s) => heard.push(s.link.at)),
      b.client.on(() => { throw new Error('화면 버그'); }),
      b.client.on((n) => heard.push(n.t)),
    ];
    await b.enter(racing());
    offs.push(b.client.onSheets(() => { throw new Error('화면 버그'); }));
    b.socket.say({ t: 'no', why: 'alone' });
    b.socket.bytes(encodeNews(newsOf(12)));
    expect(heard).toEqual(['on', 'no']);
    expect(errors).toHaveBeenCalledTimes(3);
    for (const off of offs) off();
    b.socket.say({ t: 'room', room: lobby() });
    b.socket.say({ t: 'no', why: 'alone' });
    expect(heard).toHaveLength(2);
    expect(b.link).toStrictEqual({ at: 'on' });
  });

  it('모르는 말과 깨진 말은 무시한다(새 방 서버와 옛 탭)', async () => {
    const b = bench();
    await b.enter();
    const before = b.client.state();
    for (const text of ['', '{', 'null', '[]', '42', '{}', '{"t":"party"}', '{"t":"constructor"}', '{"t":"go"}', '{"t":"go","race":{}}', '{"t":"time"}']) b.socket.text(text);
    expect(b.client.state()).toBe(before);
    expect(b.news).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });

  it('환영보다 먼저 온 말은 듣지 않는다', async () => {
    const b = bench();
    await settle();
    b.socket.say({ t: 'room', room: racing() });
    b.socket.say({ t: 'go', race: raceOf(), now: b.server });
    expect(b.client.state()).toStrictEqual({ link: { at: 'entering' }, you: null, room: null });
    expect(b.news).toEqual([]);
  });

  it('화면이 걸어 들어가는 칸이 빠진 방은 받지 않고 보던 방을 둔다', async () => {
    const b = bench();
    await b.enter();
    const before = b.client.state();
    const whole = racing();
    for (const key of ['config', 'seats', 'grid', 'ai', 'race', 'results'] as const) b.socket.text(JSON.stringify({ t: 'room', room: { ...whole, [key]: undefined } }));
    b.socket.text(JSON.stringify({ t: 'room', room: { ...whole, seats: [null] } }));
    b.socket.text(JSON.stringify({ t: 'room', room: { ...whole, race: { ...whole.race, runners: undefined } } }));
    expect(b.client.state()).toBe(before);
    // 모르는 칸이 더 있는 것은 괜찮다
    b.socket.text(JSON.stringify({ t: 'room', room: { ...whole, mood: 'party' } }));
    expect(b.client.state().room).toMatchObject({ phase: 'race', mood: 'party' });
  });
});

describe('보내기', () => {
  it('채팅은 이어져 있을 때만 보내고, 보냈는지 답한다', async () => {
    const b = bench();
    expect(b.client.send({ t: 'chat', text: '아직' })).toBe(false);
    await b.enter();
    expect(b.client.send({ t: 'chat', text: '안녕' })).toBe(true);
    b.socket.readyState = 2; // 닫히는 중이면 브라우저는 말없이 버린다
    expect(b.client.send({ t: 'chat', text: '사라질 말' })).toBe(false);
    b.socket.shut();
    expect(b.client.send({ t: 'chat', text: '끊긴 뒤' })).toBe(false);
    await b.pass(1000);
    b.welcome();
    expect(b.sockets.map((s) => s.said)).toEqual([[{ t: 'chat', text: '안녕' }], []]);
  });

  type Say = Parameters<RoomClient['send']>[0];
  const answers = (b: ReturnType<typeof bench>, msgs: Say[]): boolean[] => msgs.map((m) => b.client.send(m));
  const CHOICES: Say[] = [{ t: 'car', ...CAR_B }, { t: 'away', what: 'loading', pct: 40 }, { t: 'visible', on: false }, { t: 'ready', on: true }];
  const ONCE: Say[] = [{ t: 'config', config: { ...CONFIG, laps: 5 } }, { t: 'chat', text: '안녕' }, { t: 'ai', add: true }, { t: 'kick', id: HOST }, { t: 'start', without: [] }];
  const REPORTS: Say[] = [{ t: 'lap', laps: 1, distance: 3300 }, { t: 'finish', ms: 151_234.5, bestLapMs: 74_799.5 }];

  it('답의 뜻은 하나다: 맡았으면 true(끊겨 있으면 이은 뒤에 간다), 아무 데도 가지 않으면 false', async () => {
    const b = bench();
    // 아직 방을 못 봤다: 준비할 설정도, 보고할 판도 없다
    expect(answers(b, CHOICES)).toEqual([true, true, true, false]);
    expect(answers(b, [...ONCE, ...REPORTS])).toEqual(Array(7).fill(false));

    await b.enter(racing(null));
    b.socket.say({ t: 'room', room: racing() });
    b.socket.readyState = 2; // 닫히는 중
    expect(answers(b, [...CHOICES, ...REPORTS])).toEqual(Array(6).fill(true));
    b.socket.shut();
    expect(answers(b, [...CHOICES, ...REPORTS])).toEqual(Array(6).fill(true));
    expect(answers(b, ONCE)).toEqual(Array(5).fill(false));
  });

  it('차고에서 누른 준비는 맡지 않는다(방도 받지 않는다)', async () => {
    const b = bench();
    await b.enter();
    b.client.send({ t: 'away', what: 'garage' });
    expect(b.client.send({ t: 'ready', on: true })).toBe(false);
    expect(b.client.send({ t: 'ready', on: false })).toBe(true);
    b.client.send({ t: 'away', what: null });
    expect(b.client.send({ t: 'ready', on: true })).toBe(true);
    expect(b.socket.said.filter((m) => m.t === 'ready')).toEqual([{ t: 'ready', on: false }, { t: 'ready', on: true }]);
  });

  it('그친 뒤에는 언제나 false다. 누른 것은 없던 일이 되지만, 자리 비움 · 보고 있음 · 판 보고는 일어난 일이라 「다시 연결」 뒤에 방이 알게 된다', async () => {
    const b = bench();
    await b.enter();
    b.client.send({ t: 'away', what: 'loading', pct: 40 });
    b.socket.say({ t: 'room', room: racing({}, GO) });
    b.socket.say({ t: 'go', race: raceOf(), now: b.server });
    while (b.link.at !== 'off') {
      b.socket.shut();
      await b.pass(40_000);
    }
    expect(b.link).toEqual({ at: 'off', why: 'offline' });
    expect(answers(b, [{ t: 'away', what: null }, { t: 'visible', on: false }, { t: 'car', ...CAR_B }, { t: 'ready', on: true }, ...ONCE, ...REPORTS])).toEqual(Array(11).fill(false));
    b.client.retryNow();
    b.welcome(racing());
    expect(b.socket.said).toEqual([REPORTS[1], { t: 'visible', on: false }]);
  });

  it('조작은 내가 달리는 판이고 밀리지 않았을 때만 보낸다(결승한 뒤에도 — 확정될 때까지는 아직 달리는 중일 수 있다)', async () => {
    const b = bench();
    expect(b.client.sendKeys(BATCH)).toBe(false);
    await b.enter();
    expect(b.client.sendKeys(BATCH)).toBe(false); // 대기실
    b.socket.say({ t: 'room', room: racing() });
    expect(b.client.sendKeys(BATCH)).toBe(true);
    expect(openBatch(b.socket.sent.at(-1) as Uint8Array)).toEqual(BATCH);
    b.socket.bufferedAmount = 512;
    expect(b.client.sendKeys(BATCH)).toBe(true);
    b.socket.bufferedAmount = 513;
    expect(b.client.sendKeys(BATCH)).toBe(false);
    expect(b.client.send({ t: 'lap', laps: 1, distance: 3300 })).toBe(true); // 보고는 밀려도 보낸다
    b.client.sendBook(bookOf(7)); // 되찾기는 3초뿐이라 밀려도 보낸다
    expect(openBook(b.socket.sent.at(-1) as Uint8Array)).toEqual(bookOf(7));
    b.socket.bufferedAmount = 0;
    for (const [room, goes] of [
      [racing({ ms: 151_234.5 }), true],
      [racing({ out: true }), false], // 포기한 사람의 조작을 방은 도배로 센다
      [racing(null), false], // 대기실에 남은 사람
      [racing(), true],
      [lobby({ phase: 'results', race: raceOf(), results: [] }), false],
    ] as const) {
      b.socket.say({ t: 'room', room });
      expect(b.client.sendKeys(BATCH)).toBe(goes);
    }
    b.socket.say({ t: 'room', room: racing() });
    const { socket } = b, sent = socket.sent.length;
    socket.shut();
    expect(b.client.sendKeys(BATCH)).toBe(false);
    b.client.sendBook(bookOf(7));
    expect(socket.sent).toHaveLength(sent);
  });
});

describe('조작 장부', () => {
  /** 출발 소식을 받은 자리. got은 처음 듣는 쪽이 받은 것. */
  async function started(mine: Partial<RunnerView> | null = {}) {
    const b = bench();
    await b.enter();
    b.socket.say({ t: 'room', room: racing(mine) });
    b.socket.say({ t: 'go', race: raceOf(mine), now: b.server });
    const got: (News | Book)[] = [];
    return { b, got, hear: () => b.client.onSheets((v) => got.push(v)), news: (...covs: number[]) => covs.forEach((c) => b.socket.bytes(encodeNews(newsOf(c)))) };
  }

  it('장면을 짓는 동안 온 소식은 모였다가 듣는 순간 온 차례대로 오고, 그 뒤로는 바로 온다', async () => {
    const { b, got, hear, news } = await started();
    news(12, 24);
    b.socket.bytes(encodeBook(bookOf(2)));
    news(36);
    hear();
    expect(got).toEqual([newsOf(12), newsOf(24), bookOf(2), newsOf(36)]);
    news(48);
    expect(got.at(-1)).toEqual(newsOf(48));
  });

  it('방이 바뀐 소식만 듣고 바로 판을 세워도 듣던 것이 끊기지 않는다: 출발 소식은 그 뒤에 온다', async () => {
    const b = bench(), got: (News | Book)[] = [];
    await b.enter();
    b.client.subscribe(({ room }) => void (room?.phase === 'race' && got.length === 0 && b.client.onSheets((v) => got.push(v))));
    b.socket.say({ t: 'room', room: racing() });
    b.socket.say({ t: 'go', race: raceOf(), now: b.server });
    b.socket.bytes(encodeNews(newsOf(12)));
    expect(got).toEqual([newsOf(12)]);
    // 다음 판도: 앞 판의 결과가 남은 방에서 바로 출발한다
    got.length = 0;
    b.socket.say({ t: 'room', room: { ...racing({}, GO + 100_000), raceNo: 2 } });
    b.socket.say({ t: 'go', race: raceOf({}, GO + 100_000), now: b.server });
    b.socket.bytes(encodeNews(newsOf(24)));
    expect(got).toEqual([newsOf(24)]);
  });

  it('다시 이으면 듣던 쪽이 장부를 통째로 받는다', async () => {
    const { b, got, hear } = await started();
    hear();
    await b.cut();
    b.welcome(racing());
    b.socket.bytes(encodeBook(bookOf(5)));
    expect(got).toEqual([bookOf(5)]);
  });

  it('새 판이 시작되면 앞 판을 듣던 쪽에는 아무것도 가지 않고, 새 판의 것은 처음부터 모인다', async () => {
    const { b, got, hear, news } = await started();
    const off = hear();
    b.socket.say({ t: 'room', room: lobby() });
    b.socket.say({ t: 'go', race: raceOf({}, GO + 100_000), now: b.server });
    news(12);
    expect(got).toEqual([]);
    const next: (News | Book)[] = [];
    b.client.onSheets((v) => next.push(v));
    off(); // 앞 판이 뒤늦게 치워져도 새 판은 듣는다
    news(24);
    expect(next).toEqual([newsOf(12), newsOf(24)]);
  });

  it('끊긴 사이에 시작된 판도 그렇다(놓친 출발은 환영으로 안다)', async () => {
    const { b, got, hear } = await started();
    hear();
    await b.cut();
    b.welcome({ ...racing({}, GO + 100_000), raceNo: 2 });
    b.socket.bytes(encodeBook(bookOf(3)));
    expect(got).toEqual([]);
    const next: (News | Book)[] = [];
    b.client.onSheets((v) => next.push(v));
    expect(next).toEqual([bookOf(3)]);
  });

  it('새로 고친 사람은 달리던 판을 이어 달리지 않으니 모으지 않는다', async () => {
    const b = bench();
    await b.enter(racing());
    b.socket.bytes(encodeBook(bookOf(9)));
    const got: (News | Book)[] = [];
    b.client.onSheets((v) => got.push(v));
    expect(got).toEqual([]);
  });

  it('내가 달리지 않는 판의 소식과, 듣는 쪽이 끊은 뒤의 소식은 모으지 않는다', async () => {
    const out = await started(null);
    out.news(12, 24);
    out.hear();
    expect(out.got).toEqual([]);
    const { got, hear, news } = await started();
    hear()();
    news(12);
    hear();
    expect(got).toEqual([]);
  });

  it('깨진 바이트는 버린다', async () => {
    const { b, got, hear } = await started();
    hear();
    const whole = [encodeNews(newsOf(12)), encodeBook(bookOf(5))];
    for (const bytes of [new Uint8Array(), new Uint8Array([9]), ...whole.flatMap((w) => [w.slice(0, -1), new Uint8Array([...w, 0])])]) b.socket.bytes(bytes);
    expect([got, b.link]).toEqual([[], { at: 'on' }]);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('보내는 속도(방의 통은 20개 · 초당 1개이고 넘치면 말없이 버린다)', () => {
  const LAPS = [1, 2, 3, 4, 5];
  const setTo = (laps: number) => ({ t: 'config', config: { ...CONFIG, laps } }) as const;
  /** 이어진 직후의 시각 묻기가 끝나고 통이 다시 찬 뒤, 채팅 열 번으로 비운다. 그 뒤로 보낸 것만 본다. */
  async function spent(room?: RoomView) {
    const b = bench();
    await b.enter(room);
    await b.pass(10_000);
    const from = b.socket.said.length + 10;
    for (let k = 0; k < 10; k++) expect(b.client.send({ t: 'chat', text: `${k}` })).toBe(true);
    return { b, sent: () => b.socket.said.slice(from) };
  }

  it('열 개까지 바로 보내고, 그 뒤로는 초당 하나씩 마지막 값만 보낸다', async () => {
    const { b, sent } = await spent();
    for (const laps of LAPS) expect(b.client.send(setTo(laps))).toBe(true); // 맡았다: 다시 부르지 않아도 간다
    expect(sent()).toEqual([]);
    await b.pass(999);
    expect(sent()).toEqual([]);
    await b.pass(1);
    expect(sent()).toEqual([setTo(5)]);
    await b.pass(5000);
    expect(sent()).toEqual([setTo(5)]);
  });

  it('밀린 것끼리의 차례는 방의 규칙을 따른다: 차 → 자리 비움 → 준비(차를 바꾸면 준비가 풀리고, 차고에서는 준비가 안 된다)', async () => {
    const { b, sent } = await spent();
    b.client.send({ t: 'away', what: 'garage' });
    b.client.send({ t: 'visible', on: false });
    b.client.send({ t: 'car', ...CAR_B });
    b.client.send({ t: 'away', what: null });
    b.client.send({ t: 'ready', on: true });
    b.client.send({ t: 'visible', on: true });
    await b.pass(10_000);
    expect(sent()).toEqual([{ t: 'car', ...CAR_B }, { t: 'away', what: null }, { t: 'visible', on: true }, { t: 'ready', on: true }]);
  });

  it('차고에 다녀온 것이 밀려 방이 모르면, 풀린 준비를 따로 알린다', async () => {
    const b = bench();
    await b.enter();
    b.client.send({ t: 'ready', on: true });
    for (let k = 0; k < 9; k++) b.client.send({ t: 'chat', text: `${k}` });
    b.client.send({ t: 'away', what: 'garage' });
    b.client.send({ t: 'away', what: null });
    await b.pass(10_000);
    expect(b.socket.said.slice(10)).toEqual([{ t: 'away', what: null }, { t: 'ready', on: false }]);
  });

  it('불러오는 퍼센트는 빈자리가 다섯 이상일 때만 보낸다: 나머지 자리는 사람이 누르는 것의 몫이다', async () => {
    const at = (pct: number) => ({ t: 'away', what: 'loading', pct }) as const;
    const b = bench();
    await b.enter();
    await b.pass(10_000);
    for (let pct = 0; pct <= 9; pct++) expect(b.client.send(at(pct))).toBe(true);
    expect(b.socket.said).toEqual([0, 1, 2, 3, 4, 5].map(at)); // 첫 것은 불러오기의 시작이다
    for (let k = 0; k < 4; k++) expect(b.client.send({ t: 'chat', text: `${k}` })).toBe(true);
    expect(b.client.send({ t: 'chat', text: '다섯째' })).toBe(false);
    b.client.send(at(10));
    await b.pass(4999);
    expect(b.socket.said).toHaveLength(10);
    await b.pass(1);
    expect(b.socket.said.slice(10)).toEqual([at(10)]);
  });

  it('불러오기의 시작과 끝은 퍼센트와 달리 첫 자리에 간다. 못 보낸 퍼센트는 끝과 함께 버린다', async () => {
    const { b, sent } = await spent();
    b.client.send({ t: 'away', what: 'loading', pct: 0 });
    b.client.send({ t: 'away', what: 'loading', pct: 30 });
    await b.pass(1000);
    expect(sent()).toEqual([{ t: 'away', what: 'loading', pct: 30 }]);
    b.client.send({ t: 'away', what: 'loading', pct: 60 });
    await b.pass(1000);
    expect(sent()).toHaveLength(1);
    b.client.send({ t: 'away', what: null });
    await b.pass(10_000);
    expect(sent()).toEqual([{ t: 'away', what: 'loading', pct: 30 }, { t: 'away', what: null }]);
  });

  it('차를 바꿨다가 되돌린 것이 밀려도 방의 준비는 풀린다(방에는 같은 차라 스스로 풀지 않는다)', async () => {
    const b = bench();
    await b.enter();
    b.client.send({ t: 'ready', on: true });
    for (let k = 0; k < 9; k++) b.client.send({ t: 'chat', text: `${k}` });
    b.client.send({ t: 'car', ...CAR_B });
    b.client.send({ t: 'car', ...CAR });
    await b.pass(10_000);
    expect(b.socket.said.slice(10)).toEqual([{ t: 'car', ...CAR }, { t: 'ready', on: false }]);
  });

  it('준비하지 않은 채 차를 바꾸거나 차고에 다녀오면 준비를 덧붙여 알리지 않는다', async () => {
    const b = bench();
    await b.enter();
    const said: ClientMsg[] = [{ t: 'car', ...CAR_B }, { t: 'away', what: 'garage' }, { t: 'away', what: null }];
    for (const m of said) b.client.send(m as Parameters<RoomClient['send']>[0]);
    expect(b.socket.said).toEqual(said);
  });

  it('밀린 준비는 누를 때 보던 설정의 것이다: 그사이 방장이 설정을 바꾸면 켜지 않는다', async () => {
    const { b, sent } = await spent();
    b.client.send({ t: 'ready', on: true });
    b.socket.say({ t: 'room', room: lobby({ config: { ...CONFIG, laps: 4 } }) });
    await b.pass(5000);
    expect(sent()).toEqual([{ t: 'ready', on: false }]);
  });

  it('밀린 준비보다 먼저 있었던 일(방이 준비를 풂 · 등급 거절)로는 풀리지 않는다', async () => {
    const { b, sent } = await spent();
    b.socket.say({ t: 'room', room: lobby({}, { ready: true }) });
    b.client.send({ t: 'ready', on: true });
    b.socket.say({ t: 'room', room: lobby() });
    b.socket.say({ t: 'no', why: 'class' });
    await b.pass(5000);
    expect(sent()).toEqual([{ t: 'ready', on: true }]);
  });

  it('채팅 · AI · 내보내기 · 출발은 통이 비었으면 보내지 않고 false(화면이 안다). 밀린 설정을 앞지르지도 않는다', async () => {
    const { b, sent } = await spent(lobby({ hostId: ME }));
    const once: ClientMsg[] = [{ t: 'chat', text: '안녕' }, { t: 'ai', add: true }, { t: 'kick', id: HOST }, { t: 'start', without: [] }];
    for (const m of once) expect(b.client.send(m as Parameters<RoomClient['send']>[0])).toBe(false);
    b.client.send(setTo(5));
    await b.pass(1000);
    expect(b.client.send({ t: 'start', without: [] })).toBe(false);
    await b.pass(1000);
    expect(b.client.send({ t: 'start', without: [] })).toBe(true);
    expect(sent()).toEqual([setTo(5), { t: 'start', without: [] }]);
  });

  it('판 보고와 나가기는 통이 비어도 바로 보낸다(보고도 통에서 뺀다)', async () => {
    const { b, sent } = await spent(racing());
    await b.pass(1000);
    const reports: ClientMsg[] = [{ t: 'lap', laps: 1, distance: 3300 }, { t: 'stop', distance: 4000 }];
    for (const m of reports) expect(b.client.send(m as Parameters<RoomClient['send']>[0])).toBe(true);
    expect(b.client.send({ t: 'chat', text: '아깝다' })).toBe(false);
    b.client.leave();
    expect(sent()).toEqual([...reports, { t: 'leave' }]);
  });

  it('시각 묻기도 통에서 빼고, 비었으면 이번 것은 건너뛴다. 밀린 것이 먼저다', async () => {
    const asks = (b: ReturnType<typeof bench>) => b.socket.all.filter((m) => m.t === 'time').length;
    const b = bench();
    await b.enter();
    await b.pass(1000);
    expect(asks(b)).toBe(1);
    for (let k = 0; k < 9; k++) expect(b.client.send({ t: 'chat', text: `${k}` })).toBe(true);
    expect(b.client.send({ t: 'chat', text: '열째' })).toBe(false); // 시각 묻기가 하나를 썼다
    b.client.send(setTo(5));
    await b.pass(1000);
    expect([asks(b), b.socket.said.at(-1)]).toEqual([1, setTo(5)]);
    await b.pass(1000);
    expect(asks(b)).toBe(2);
  });

  it('끊기면 타이머를 거두고, 밀린 것은 다시 이은 뒤 방의 값과 다른 것만 보낸다', async () => {
    const { b } = await spent();
    b.client.send({ t: 'car', ...CAR_B });
    b.client.send({ t: 'away', what: 'garage' });
    b.client.send({ t: 'away', what: null });
    b.socket.shut();
    expect(b.timers).toBe(1); // 다시 해 볼 때 하나뿐
    await b.pass(1000);
    b.welcome();
    await b.pass(10_000);
    expect(b.socket.said).toEqual([{ t: 'car', ...CAR_B }]);
    b.client.send(setTo(1));
    b.client.leave();
    expect(b.timers).toBe(0);
  });

  it('못 보낸 퍼센트는 끊긴 사이에 다 불러왔으면 다시 이은 뒤에도 보내지 않는다', async () => {
    const { b } = await spent();
    b.client.send({ t: 'away', what: 'loading', pct: 10 });
    await b.pass(1000);
    b.client.send({ t: 'away', what: 'loading', pct: 20 });
    await b.cut(() => b.client.send({ t: 'away', what: null }));
    b.welcome();
    await b.pass(10_000);
    expect(b.socket.said).toEqual([]);
  });

  it('다시 이어도 통은 새로 차지 않는다(방도 사람마다 하나로 센다)', async () => {
    const { b } = await spent();
    b.client.send({ t: 'visible', on: false });
    b.client.send({ t: 'away', what: 'loading', pct: 10 });
    await b.cut();
    b.welcome();
    expect(b.socket.said).toEqual([{ t: 'away', what: 'loading', pct: 10 }]); // 끊긴 1초 동안 찬 하나
    await b.pass(1000);
    expect(b.socket.said).toHaveLength(2);
  });

  it('밀린 설정은 다시 이은 뒤에도 내가 방장이고 방의 설정과 다를 때만 보낸다', async () => {
    for (const [room, said] of [
      [lobby({ hostId: ME }), [setTo(5)]],
      [lobby({ hostId: ME, config: setTo(5).config }), []],
      [lobby(), []],
    ] as const) {
      const { b } = await spent(lobby({ hostId: ME }));
      b.client.send(setTo(5));
      await b.cut();
      b.welcome(room);
      await b.pass(5000);
      expect(b.socket.said).toEqual(said);
    }
    // 끊긴 채 고른 설정은 맡지 않는다(false)
    const { b: late } = await spent(lobby({ hostId: ME }));
    await late.cut(() => expect(late.client.send(setTo(5))).toBe(false));
    late.welcome(lobby({ hostId: ME }));
    expect(late.socket.said).toEqual([]);
    // 이미 보낸 설정은 되풀이하지 않는다: 그 뒤로 방장이 바뀌어 다른 설정이 됐을 수 있다
    const b = bench();
    await b.enter(lobby({ hostId: ME }));
    b.client.send(setTo(5));
    await b.cut();
    b.welcome(lobby({ hostId: ME }));
    expect(b.socket.said).toEqual([]);
  });

  it('닫히는 중인 소켓에는 밀린 것을 흘리지 않는다', async () => {
    const { b } = await spent(lobby({ hostId: ME }));
    b.client.send(setTo(5));
    b.socket.readyState = 2;
    await b.pass(2000);
    await b.cut();
    b.welcome(lobby({ hostId: ME }));
    expect(b.socket.said).toEqual([setTo(5)]);
  });
});

describe('다시 이은 뒤: 바란 것', () => {
  it('방의 값과 다른 것만 다시 보낸다', async () => {
    const b = bench();
    await b.enter();
    await b.cut();
    b.welcome();
    expect(b.socket.said).toEqual([]);

    b.client.send({ t: 'car', ...CAR_B });
    b.client.send({ t: 'away', what: 'loading', pct: 40 });
    b.client.send({ t: 'visible', on: false });
    await b.cut();
    b.welcome(lobby({}, CAR_B)); // 차는 끊기기 전에 닿았다
    expect(b.socket.said).toEqual([{ t: 'away', what: 'loading', pct: 40 }, { t: 'visible', on: false }]);
  });

  it('끊긴 동안 바꾼 것도 기억했다가 보낸다', async () => {
    const b = bench();
    await b.enter();
    b.client.send({ t: 'visible', on: false });
    b.socket.shut();
    expect(b.client.send({ t: 'car', ...CAR_B })).toBe(true);
    expect(b.client.send({ t: 'away', what: 'garage' })).toBe(true);
    b.client.send({ t: 'visible', on: true });
    await b.pass(1000);
    expect(helloOf(b.socket)).toMatchObject({ car: CAR_B });
    b.welcome();
    expect(b.socket.said).toEqual([{ t: 'car', ...CAR_B }, { t: 'away', what: 'garage' }]);
  });

  it('들어가는 동안 정한 것도 환영을 받으면 보낸다', async () => {
    const b = bench();
    b.client.send({ t: 'away', what: 'loading', pct: 0 });
    await b.enter();
    expect(b.socket.said).toEqual([{ t: 'away', what: 'loading', pct: 0 }]);
  });

  /** 준비한 채로 끊겼다가 이 방으로 다시 들어온다. */
  async function readyThen(room: RoomView, before: (b: ReturnType<typeof bench>) => void = () => {}) {
    const b = bench();
    await b.enter();
    b.client.send({ t: 'ready', on: true });
    b.socket.say({ t: 'room', room: lobby({}, { ready: true }) });
    before(b);
    await b.cut();
    b.welcome(room);
    return b;
  }
  const READY = { t: 'ready', on: true };

  it('준비는 설정이 끊기기 전 그대로이고 그사이 판이 시작되지 않았을 때만 다시 보낸다', async () => {
    expect((await readyThen(lobby())).socket.said).toEqual([READY]);
    expect((await readyThen(lobby({ ai: [0], seats: [seat(HOST), seat(ME), seat(9)] }))).socket.said).toEqual([READY]);
    expect((await readyThen(lobby({ config: { ...CONFIG, trackId: 'city' } }))).socket.said).toEqual([]);
    expect((await readyThen(racing(null))).socket.said).toEqual([]);
    expect((await readyThen(lobby({ raceNo: 1 }))).socket.said).toEqual([]); // 한 판이 통째로 지나가 다시 대기실이다
    expect((await readyThen(lobby({ hostId: ME }))).socket.said).toEqual([]); // 방장에게는 준비가 없다
  });

  it('끊긴 시간은 보지 않는다: 이어진 채 자리를 비운 사람과 같고, 가린 탭은 잠깐 끊겨도 길어 보인다', async () => {
    const b = await readyThen(lobby(), (c) => c.stall(10 * 60_000));
    expect(b.socket.said).toEqual([READY]);
  });

  it('달리는 판을 보며 미리 누른 준비는 다음 판이 시작될 때까지 살아 있다', async () => {
    for (const [room, said] of [
      [racing(null), [READY]],
      [lobby({ phase: 'results', raceNo: 1, race: raceOf(null), results: [] }), [READY]],
      [lobby({ raceNo: 1 }), [READY]],
      [{ ...racing(null), raceNo: 2 }, []],
      [{ ...racing(), raceNo: 2 }, []], // 그 준비로 이미 달리고 있다
    ] as const) {
      const b = bench();
      await b.enter(racing(null));
      b.client.send({ t: 'ready', on: true });
      await b.cut();
      b.welcome(room);
      expect(b.socket.said).toEqual(said);
    }
  });

  it('방에 닿기 전에 끊긴 준비도 다시 보낸다', async () => {
    const b = bench();
    await b.enter();
    b.client.send({ t: 'ready', on: true });
    b.socket.say({ t: 'room', room: lobby({ ai: [0] }) }); // 준비보다 먼저 떠난 소식
    await b.cut();
    b.welcome();
    expect(b.socket.said).toEqual([READY]);
  });

  it('준비가 닿기 전에 설정이 바뀌었으면 되살리지 않는다(옛 설정을 보고 누른 것이다)', async () => {
    const b = bench();
    const changed = lobby({ config: { ...CONFIG, trackId: 'city' } });
    await b.enter();
    b.client.send({ t: 'ready', on: true });
    b.socket.say({ t: 'room', room: changed });
    await b.cut();
    b.welcome(changed);
    expect(b.socket.said).toEqual([]);
  });

  it('풀린 준비는 되살리지 않는다: 스스로 풂 · 방이 풂 · 차를 바꿈 · 차고(거기서 누른 것도) · 등급이 달라 거절됨', async () => {
    const undo: ((b: ReturnType<typeof bench>) => void)[] = [
      (b) => b.client.send({ t: 'ready', on: false }),
      (b) => b.socket.say({ t: 'room', room: lobby({ config: { ...CONFIG, laps: 3 } }) }),
      (b) => b.socket.say({ t: 'room', room: lobby() }),
      (b) => { b.client.send({ t: 'car', ...CAR_B }); b.client.send({ t: 'car', ...CAR }); },
      (b) => { b.client.send({ t: 'away', what: 'garage' }); b.client.send({ t: 'away', what: null }); },
      (b) => { b.client.send({ t: 'away', what: 'garage' }); b.client.send({ t: 'ready', on: true }); b.client.send({ t: 'away', what: null }); },
      (b) => b.socket.say({ t: 'no', why: 'class' }),
    ];
    for (const [k, how] of undo.entries()) {
      const b = await readyThen(lobby(k === 1 ? { config: { ...CONFIG, laps: 3 } } : {}), how);
      expect(b.socket.said, String(k)).toEqual([]);
    }
  });

  it('한 번 되살리지 않은 준비는 다음 끊김에서도 되살아나지 않는다', async () => {
    const changed = lobby({ config: { ...CONFIG, trackId: 'city' } });
    const b = await readyThen(changed);
    await b.cut();
    b.welcome(changed);
    expect(b.socket.said).toEqual([]);
  });
});

describe('다시 이은 뒤: 달리던 판', () => {
  const FINISH: ClientMsg = { t: 'finish', ms: 151_234.5, bestLapMs: 74_799.5 };
  const STOP: ClientMsg = { t: 'stop', distance: 5120 };
  const lap = (laps: number) => ({ t: 'lap', laps, distance: laps * 3300 }) as const;

  /** 대기실에서 출발해 달리는 중. */
  async function running() {
    const b = bench();
    await b.enter();
    b.socket.say({ t: 'room', room: racing() });
    b.socket.say({ t: 'go', race: raceOf(), now: b.server });
    return b;
  }

  it.each([['결승', FINISH], ['멈춤', STOP]] as const)('끊긴 동안의 %s 보고는 이은 뒤에 보낸다', async (_, msg) => {
    const b = await running();
    b.socket.shut();
    expect(b.client.send(msg as never)).toBe(true);
    await b.pass(1000);
    b.welcome(racing());
    expect(b.socket.said).toEqual([msg]);
  });

  it('보냈더라도 방에 결과가 없으면 다시 보내고, 있으면 보내지 않는다', async () => {
    const b = await running();
    b.client.send(FINISH as never);
    expect(b.socket.said).toEqual([FINISH]);
    await b.cut();
    b.welcome(racing());
    expect(b.socket.said).toEqual([FINISH]);
    await b.cut();
    b.welcome(racing({ ms: 151_234.5, bestLapMs: 74_799.5, laps: 2 }));
    expect(b.socket.said).toEqual([]);
    await b.cut();
    b.welcome(racing({ out: true }));
    expect(b.socket.said).toEqual([]);
  });

  it('판이 끝났거나 다른 판이면 버린다', async () => {
    for (const room of [lobby(), lobby({ phase: 'results', race: raceOf(), results: [] }), racing(null), racing({}, GO + 300_000)]) {
      const b = await running();
      b.socket.shut();
      b.client.send(FINISH as never);
      await b.pass(1000);
      b.welcome(room);
      expect(b.socket.said).toEqual([]);
    }
  });

  it('랩은 가장 새것 하나만, 방이 모를 때만 다시 보낸다', async () => {
    const b = await running();
    b.client.send(lap(1));
    b.socket.shut();
    b.client.send(lap(2));
    b.client.send(lap(3));
    await b.pass(1000);
    b.welcome(racing({ laps: 1 }));
    expect(b.socket.said).toEqual([lap(3)]);
    await b.cut();
    b.welcome(racing({ laps: 3 }));
    expect(b.socket.said).toEqual([]);
    b.client.send(FINISH as never);
    await b.cut();
    b.welcome(racing({ laps: 1 }));
    expect(b.socket.said).toEqual([FINISH]); // 결승이 모든 랩을 알린다
  });

  it('먼저 한 보고가 그 판의 결과다', async () => {
    const b = await running();
    b.socket.shut();
    b.client.send(STOP as never);
    b.client.send(FINISH as never);
    await b.pass(1000);
    b.welcome(racing());
    expect(b.socket.said).toEqual([STOP]);
  });

  it('달리던 창을 새로 고쳤으면 이어 달릴 수 없으니 멈췄다고 알린다(닿을 때까지)', async () => {
    const b = bench({ want: { code: '048291' } });
    await b.enter(racing());
    const stop = { t: 'stop', distance: 0 };
    expect(b.socket.said).toEqual([stop]);
    await b.cut();
    b.welcome(racing());
    expect(b.socket.said).toEqual([stop]);
    expect(b.news).toEqual([]);
  });

  it('레이스 중에 들어왔어도 내가 달리는 판이 아니거나 이미 끝난 사람이면 알릴 것이 없다', async () => {
    for (const room of [racing(null), racing({ out: true }), racing({ ms: 1, laps: 2 }), lobby({ phase: 'results', race: raceOf(), results: [] })]) {
      const b = bench();
      await b.enter(room);
      expect(b.socket.said).toEqual([]);
    }
  });

  it('끊긴 사이에 내가 달리는 판이 시작됐으면 놓친 출발을 알린다(한 번만) — 모르고 대기실에 있으면 모두가 나를 기다린다', async () => {
    const b = bench();
    await b.enter();
    await b.cut();
    b.welcome(racing());
    expect(b.news).toStrictEqual([{ t: 'go', race: raceOf(), now: b.server }]);
    expect(b.socket.said).toEqual([]);
    await b.cut();
    b.welcome(racing());
    expect(b.news).toHaveLength(1);
    // 이미 들은 출발이면 알리지 않는다
    const a = await running();
    await a.cut();
    a.welcome(racing());
    expect(a.news).toHaveLength(1);
    // 남의 판이면 알리지 않는다
    const c = bench();
    await c.enter();
    await c.cut();
    c.welcome(racing(null));
    expect(c.news).toEqual([]);
  });
});

describe('나가기', () => {
  it('나간다고 알리고 닫는다. 그 뒤로는 아무 일도 나가지 않는다', async () => {
    const b = bench();
    await b.enter();
    const { socket } = b;
    const seen = b.states.length;
    b.client.leave();
    expect(socket.said).toEqual([{ t: 'leave' }]);
    expect(socket.closed).toBe(true);
    expect(b.timers).toBe(0);
    expect(b.link).toStrictEqual({ at: 'off', why: 'left' });
    socket.say({ t: 'room', room: racing() });
    socket.say({ t: 'chat', id: HOST, nick: 'p3', text: '늦은 말' });
    socket.shut(1000);
    b.client.retryNow();
    b.client.leave();
    await b.pass(600_000);
    expect(b.client.send({ t: 'ready', on: true })).toBe(false);
    expect([b.states.length, b.news.length, b.sockets.length]).toEqual([seen, 0, 1]);
  });

  it('다시 이으려고 기다리는 중 · 잇는 중에도 깨끗이 그친다', async () => {
    const waiting = bench();
    await waiting.enter();
    waiting.socket.shut();
    waiting.client.leave();
    await waiting.pass(600_000);
    expect([waiting.sockets.length, waiting.timers]).toEqual([1, 0]);

    const joining = bench();
    await settle();
    joining.client.leave();
    expect(joining.socket.closed).toBe(true);
    await joining.pass(600_000);
    expect([joining.sockets.length, joining.timers]).toEqual([1, 0]);
  });

  it('소식을 듣는 도중에 나가면 뒤에 듣는 쪽에도 알리지 않고, 다시 잇던 일도 멈춘다', async () => {
    const b = bench();
    const late: string[] = [];
    await b.enter();
    b.client.subscribe((s) => { if (s.link.at === 'again') b.client.leave(); });
    b.client.subscribe((s) => late.push(s.link.at));
    b.socket.shut();
    expect(late).toEqual([]);
    expect(b.timers).toBe(0);

    const c = bench();
    await c.enter();
    c.socket.shut();
    c.client.subscribe((s) => { if (s.link.at === 'again' && s.link.nextAt === null) c.client.leave(); });
    await c.pass(5000);
    expect([c.sockets.length, c.timers]).toEqual([1, 0]);
  });
});

describe('서버 시각', () => {
  const asks = (s: FakeSocket): number => s.all.filter((m) => m.t === 'time').length;
  /** ms 동안 1초마다 물은 횟수의 늘어남. */
  async function asked(b: ReturnType<typeof bench>, seconds: number): Promise<number> {
    const before = asks(b.socket);
    for (let k = 0; k < seconds; k++) { await b.pass(1000); b.socket.text('q'); }
    return asks(b.socket) - before;
  }

  it('이어지면 1초 간격으로 다섯 번 묻고, 대기실에서는 더 묻지 않는다(물을 때마다 쉬는 방이 깬다)', async () => {
    const b = bench();
    await b.enter();
    expect(asks(b.socket)).toBe(0); // 다시 보내는 것과 한꺼번에 몰리지 않게
    expect(await asked(b, 5)).toBe(5);
    expect(await asked(b, 600)).toBe(0);
  });

  it('출발하면 바로 다섯 번, 달리는 동안 30초마다 묻는다', async () => {
    const b = bench();
    await b.enter();
    await asked(b, 60);
    b.socket.say({ t: 'room', room: racing() });
    b.socket.say({ t: 'go', race: raceOf(), now: b.server });
    expect(await asked(b, 4)).toBe(4); // 첫 번째는 출발 소식을 들은 바로 그때
    expect(await asked(b, 60)).toBe(2);
    b.socket.say({ t: 'room', room: lobby() });
    expect(await asked(b, 120)).toBe(0);
  });

  it('레이스 중에 다시 이으면 다섯 번 묻고 30초마다 이어 묻는다', async () => {
    const b = bench();
    await b.enter();
    await b.cut();
    b.welcome(racing());
    expect(await asked(b, 5)).toBe(5);
    expect(await asked(b, 60)).toBe(2);
  });

  it('환영부터 서버 시각을 알고, 답으로 다듬는다', async () => {
    const b = bench();
    expect(b.client.time.now()).toBe(-Infinity);
    await settle();
    await b.pass(80);
    b.welcome();
    expect(b.client.time.now()).toBe(b.server + 40); // 여는 데 80ms: 가운데로 친다
    await b.pass(1000);
    const c = b.socket.all.find((m) => m.t === 'time')!.c;
    await b.pass(20);
    b.socket.say({ t: 'time', c, s: b.server - 10 });
    await b.pass(100);
    expect(b.client.time.now()).toBe(b.server);
  });

  it('달리다 끊겨 소켓이 한참 만에 열려도 시각이 튀지 않는다(여는 데 9초면 환영의 시각은 4초 넘게 틀린다)', async () => {
    const b = bench();
    await b.enter();
    b.socket.say({ t: 'room', room: racing() });
    b.socket.say({ t: 'go', race: raceOf(), now: b.server });
    await b.pass(20_000);
    expect(b.client.time.now()).toBe(b.server);
    await b.cut();
    await b.pass(9000);
    b.welcome(racing());
    expect(b.client.time.now()).toBe(b.server);
    await b.pass(1000);
    expect(b.client.time.now()).toBe(b.server);
  });

  it('달리는 판의 출발 신호를 알려 둔다(그 뒤로는 천천히 맞춘다)', async () => {
    const b = bench();
    await b.enter();
    expect(b.client.time.goAt).toBeNull();
    b.socket.say({ t: 'room', room: racing() });
    expect(b.client.time.goAt).toBe(GO);
    b.socket.say({ t: 'room', room: lobby() });
    expect(b.client.time.goAt).toBeNull();
    await b.cut();
    b.welcome(racing());
    expect(b.client.time.goAt).toBe(GO);
  });

  describe('잠들었다 깬 노트북', () => {
    /** 달리다 잠들었다. 게임은 깨자마자 시각을 읽는다. */
    async function woken() {
      const b = bench();
      await b.enter();
      b.socket.say({ t: 'room', room: racing() });
      b.socket.say({ t: 'go', race: raceOf(), now: b.server });
      await asked(b, 20);
      const before = b.client.time.now(), was = { asks: asks(b.socket), pings: b.socket.pings };
      b.sleep(14_600);
      expect(b.client.time.now()).toBe(before);
      return { b, before, was };
    }
    const answer = (b: ReturnType<typeof bench>): void => b.socket.say({ t: 'time', c: b.socket.all.findLast((m) => m.t === 'time')!.c, s: b.server - 20 });

    it('소켓이 살아 있으면 바로 다시 재고, 답이 올 때까지 시각이 서 있는다', async () => {
      const { b, before, was } = await woken();
      await b.pass(40);
      expect([asks(b.socket), b.socket.pings]).toEqual([was.asks + 1, was.pings + 1]);
      expect(b.client.time.now()).toBe(before);
      answer(b);
      expect(b.client.time.now()).toBe(b.server);
      await b.pass(11_000); // 그 답으로 산 것을 알았으니 달리는 동안의 12초를 기다린다
      expect(b.link).toStrictEqual({ at: 'on' });
    });

    it('첫 답이 한쪽만 느렸으면 다시 묻는 동안 온 더 나은 답으로 바로 맞춘다: 천천히 따라가면 2분 넘게 틀린 시각으로 달린다', async () => {
      const { b } = await woken();
      await b.pass(0);
      const first = b.socket.all.findLast((m) => m.t === 'time')!.c, s = b.server + 20;
      await b.pass(1520);
      b.socket.say({ t: 'time', c: first, s });
      expect(b.client.time.now() - b.server).toBeCloseTo(-740, 6);
      await b.pass(520);
      answer(b);
      expect(b.client.time.now()).toBeCloseTo(b.server, 6);
    });

    it('소켓이 죽었으면 5초 만에 안다. 자기 전에 받아 둔 것이 이제 들린 것은 산 증거가 아니다', async () => {
      const { b } = await woken();
      await b.pass(10);
      b.socket.text('q');
      b.socket.bytes(new Uint8Array([9]));
      await b.pass(4980);
      expect(b.link).toStrictEqual({ at: 'on' });
      await b.pass(20);
      expect(b.link).toMatchObject({ at: 'again', tries: 1 });
    });

    it('다시 이으면 여는 데 걸린 시간이 든 환영의 시각은 쓰지 않고, 바로 물어 잰다', async () => {
      const { b, before } = await woken();
      await b.cut();
      await b.pass(3000);
      b.welcome(racing());
      expect(b.client.time.now()).toBe(before);
      await b.pass(40);
      expect(b.client.time.now()).toBe(before);
      answer(b);
      expect(b.client.time.now()).toBe(b.server);
    });

    it('다시 이으려고 기다리던 중이었으면 바로 나선다', async () => {
      const b = bench();
      await b.enter(racing());
      await b.pass(20_000);
      b.socket.shut();
      const { length } = b.sockets;
      b.sleep(14_600);
      void b.client.time.now();
      await b.pass(0);
      expect(b.sockets).toHaveLength(length + 1);
    });

    it('방을 나갔거나 끝난 뒤에 깨면 아무 일도 없다', async () => {
      const { b } = await woken();
      b.client.leave();
      const { length } = b.sockets;
      await b.pass(20_000);
      expect([b.sockets.length, b.timers]).toEqual([length, 0]);
    });
  });
});
