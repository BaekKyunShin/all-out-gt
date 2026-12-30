import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_KEY, AccountState } from '../../online/account';
import type { ApiResult } from '../../online/api';
import type { RoomNews } from '../../online/room/client';
import { FakeClock, FakeSocket, settle } from '../../online/room/clientTestKit';
import { readHello } from '../../online/room/hello';
import { CLOSE } from '../../online/room/protocol';
import type { RoomView, SeatView } from '../../online/room/protocol';
import { ROOM_BUILD } from '../../online/room/version';
import type { RoomAnswer, RoomEntryAnswer, RoomRequest } from '../../online/types';
import { FakeWindow, MemStorage } from '../../save/storageTestKit';
import { SaveStore, setPaint } from '../../save/store';
import { RoomLink, type RoomLinkView } from './roomLink';

/** 게임이 쥐는 방 연결: 로그인 · 저장된 차 · 겹치는 부름을 가짜 소켓으로 본다. 소켓이 끊기고 다시 이어지는 것은 client 시험의 일이다. */

const ME = { id: 7, nickname: 'Kyun' }, OTHER = { id: 8, nickname: '민수_02' };
const SVJ = { carId: 'lamborghini-aventador-svj', paint: null, carClass: 'S' };
const RX7 = { carId: 'mazda-rx7', paint: null, carClass: 'B' };
const CODE = '482913', CODE_B = '000123';

const seat = (id: number, more: Partial<SeatView> = {}): SeatView =>
  ({ id, slot: id - 1, nick: `p${id}`, ...SVJ, wins: 0, ready: false, away: null, pct: null, lost: false, build: ROOM_BUILD, ...more });
const roomOf = (code: string, mine: Partial<SeatView> = {}): RoomView => ({
  code, hostId: 3, phase: 'lobby', raceNo: 0, config: { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null, bump: true },
  seats: [seat(3), seat(ME.id, mine)], grid: [3, ME.id], ai: [], race: null, results: null, resultsUntil: null,
});

function bench({ loggedIn = true } = {}) {
  const clock = new FakeClock();
  const storage = new MemStorage(), otherTabs = new FakeWindow();
  const account = new AccountState(storage);
  account.listen(otherTabs);
  if (loggedIn) account.set(ME);
  const save = new SaveStore(null);
  const asked: { want: RoomRequest; id: number; answer(got: ApiResult<RoomEntryAnswer>): Promise<void> }[] = [];
  const looked: { code: string; answer(got: ApiResult<RoomAnswer>): Promise<void> }[] = [];
  const sockets: FakeSocket[] = [];
  const link = new RoomLink(
    {
      room: (code) =>
        new Promise((done) => {
          looked.push({ code, answer: (got) => (done(got), settle()) });
        }),
      enterRoom: (want, id) =>
        new Promise((done) => {
          asked.push({ want, id, answer: (got) => (done(got), settle()) });
        }),
    },
    account, save,
    {
      open: (url) => {
        sockets.push(new FakeSocket(url));
        return sockets.at(-1)!;
      },
      now: clock.now, later: clock.later, random: () => 0.5,
    },
  );
  const seen: (RoomLinkView | null)[] = [];
  link.subscribe((view) => seen.push(view));

  const b = {
    link, account, save, clock, asked, looked, sockets, seen,
    get socket(): FakeSocket { return sockets.at(-1)!; },
    /** 이어져 있으면 'on', 끝났으면 그 까닭, 방이 없으면 null. */
    get at() {
      const at = link.view()?.link;
      return at === undefined ? null : at.at === 'off' ? at.why : at.at;
    },
    /** k번째로 물은 입장권을 받는다. */
    ticket: (code = CODE, k = asked.length - 1) => asked[k]!.answer({ ok: true, value: { code, url: 'wss://room.test', ticket: `ticket-${k}` } }),
    refuse: (error: 'auth' | 'account' | 'limited' | 'server', k = asked.length - 1) => asked[k]!.answer({ ok: false, error, ...(error === 'limited' ? { retryAfterSec: 90 } : {}) }),
    welcome(code = CODE, mine: Partial<SeatView> = {}): void {
      b.socket.readyState = 1;
      b.socket.say({ t: 'welcome', you: ME.id, resume: 'token', now: 1_800_000_000_000, room: roomOf(code, mine) });
    },
    /** 코드로 들어가 방에 선다. */
    async stand(code = CODE, mine: Partial<SeatView> = {}): Promise<void> {
      link.enter(code);
      await b.ticket(code);
      b.welcome(code, mine);
    },
    pick: (carId: string, paint?: number): void => save.update((d) => { d.last.carId = carId; setPaint(d, carId, paint); }),
    /** 끊겨서 열 번을 다 해 보고 그친다. */
    async giveUp(): Promise<void> {
      b.socket.shut();
      while (link.view()!.link.at === 'again') {
        await clock.pass(30_000);
        if (!b.socket.closed && b.socket.readyState !== 3) b.socket.shut();
      }
    },
    otherTab(account: typeof ME | null): void {
      if (account) storage.setItem(ACCOUNT_KEY, JSON.stringify(account));
      else storage.removeItem(ACCOUNT_KEY);
      otherTabs.fire(ACCOUNT_KEY);
    },
  };
  return b;
}

const helloOf = (s: FakeSocket) => readHello(s.url.searchParams.get('hello')!);

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => errors.mockRestore());

describe('들어가기', () => {
  it('방 만들기: 입장권을 받아 소켓을 열고 방에 선다. 방의 코드는 그때 안다', async () => {
    const b = bench();
    expect(b.link.view()).toBeNull();
    b.link.create();
    expect(b.asked).toMatchObject([{ want: { create: true }, id: ME.id }]);
    expect(b.link.view()).toStrictEqual({ code: null, link: { at: 'entering' }, you: null, room: null });
    await b.ticket();
    b.welcome();
    expect(b.link.view()).toStrictEqual({ code: CODE, link: { at: 'on' }, you: ME.id, room: roomOf(CODE) });
    expect(b.seen.map((v) => v?.link.at)).toEqual(['entering', 'on']);
    expect(b.seen.at(-1)).toBe(b.link.view());
  });

  it('첫인사에 게임 버전과 저장된 차를 싣고, 새 방은 마지막에 고른 트랙과 조건으로 2랩이다', async () => {
    const b = bench();
    b.save.update((d) => { Object.assign(d.last, { carId: 'mazda-rx7', trackId: 'city', timeOfDay: 'night', weather: 'rain', laps: 10 }); d.paints = { 'mazda-rx7': 0x2366c4, 'bmw-m4-csl': 0xb5121b }; });
    b.link.create();
    await b.ticket();
    expect(helloOf(b.socket)).toMatchObject({
      build: ROOM_BUILD, car: { ...RX7, paint: 0x2366c4 },
      config: { trackId: 'city', laps: 2, timeOfDay: 'night', weather: 'rain', classes: null, bump: true },
    });
  });

  it('저장된 차나 트랙이 이제 없는 것이면 목록의 첫째로 한다(메뉴와 같다)', async () => {
    const b = bench();
    b.save.update((d) => { Object.assign(d.last, { carId: 'gone', trackId: 'gone' }); });
    b.link.create();
    await b.ticket();
    expect(helloOf(b.socket)).toMatchObject({ car: RX7, config: { trackId: 'coast' } });
  });

  it('코드로 들어가면 답을 기다리는 동안에도 코드를 안다', async () => {
    const b = bench();
    b.link.enter(CODE);
    expect(b.asked).toMatchObject([{ want: { code: CODE }, id: ME.id }]);
    expect(b.link.view()).toStrictEqual({ code: CODE, link: { at: 'entering' }, you: null, room: null });
    await b.ticket();
    b.welcome();
    expect(b.at).toBe('on');
  });

  it('화면이 바뀌어 듣는 쪽이 갈려도 방은 이어지고, 새 화면은 지금 모습을 읽는다', async () => {
    const b = bench();
    const off = b.link.subscribe(() => { throw new Error('듣지 않기로 했다'); });
    off();
    await b.stand();
    expect(b.link.view()).toMatchObject({ code: CODE, link: { at: 'on' } });
    expect(errors).not.toHaveBeenCalled();
  });

  it('듣는 쪽 하나가 던져도 나머지와 로그인 알림은 이어진다', async () => {
    const b = bench();
    b.link.subscribe(() => { throw new Error('화면의 잘못'); });
    const later = vi.fn(), signedOut = vi.fn();
    b.link.subscribe(later);
    b.account.subscribe(signedOut);
    b.link.enter(CODE);
    b.account.clear();
    expect(later).toHaveBeenCalledTimes(2);
    expect(signedOut).toHaveBeenCalledTimes(1);
  });

  it('바뀐 것이 없으면 듣는 쪽을 부르지 않는다', async () => {
    const b = bench();
    await b.stand();
    const view = b.link.view(), calls = b.seen.length;
    b.socket.say({ t: 'room', room: roomOf(CODE) });
    b.save.update((d) => { d.settings.volume = 0.3; });
    b.link.setLoading(false);
    b.link.setGarage(false);
    b.link.setVisible(true);
    expect(b.link.view()).toBe(view);
    expect(b.seen).toHaveLength(calls);
    b.socket.say({ t: 'room', room: roomOf(CODE, { ready: true }) });
    expect(b.seen).toHaveLength(calls + 1);
  });
});

describe('겹치는 부름', () => {
  it('만드는 중에 다시 누르면 방을 하나만 만든다', async () => {
    const b = bench();
    b.link.create();
    b.link.create();
    await b.ticket();
    b.link.create();
    b.welcome();
    expect(b.asked).toHaveLength(1);
    expect(b.sockets).toHaveLength(1);
    expect(b.seen).toHaveLength(2);
  });

  it('만들다 끊겨 기다리는 중에 다시 누르면 기다리지 않고 그 방으로 바로 잇는다', async () => {
    const b = bench();
    b.link.create();
    await b.ticket();
    b.socket.shut();
    expect(b.at).toBe('again');
    b.link.create();
    expect(b.asked.map((a) => a.want)).toEqual([{ create: true }, { code: CODE }]);
  });

  it('들어가는 중이거나 들어와 있는 방에 또 들어가도 그대로다', async () => {
    const b = bench();
    b.link.enter(CODE);
    b.link.enter(CODE);
    await b.ticket();
    b.welcome();
    b.link.enter(CODE);
    expect(b.asked).toHaveLength(1);
    expect(b.socket.said).toEqual([]);
    expect(b.at).toBe('on');
  });

  it('만든 방도 그 코드로는 이미 들어와 있는 방이다', async () => {
    const b = bench();
    b.link.create();
    await b.ticket();
    b.welcome();
    b.link.enter(CODE);
    expect(b.asked).toHaveLength(1);
  });

  it('다른 방에 들어가면 앞의 방에서는 나오고, 앞 방의 소식은 더 듣지 않는다', async () => {
    const b = bench();
    await b.stand();
    const old = b.socket;
    b.link.enter(CODE_B);
    expect(old.said).toEqual([{ t: 'leave' }]);
    expect(old.closed).toBe(true);
    expect(b.link.view()).toStrictEqual({ code: CODE_B, link: { at: 'entering' }, you: null, room: null });
    old.say({ t: 'room', room: roomOf(CODE, { ready: true }) });
    old.shut(CLOSE.idle);
    await b.ticket(CODE_B);
    b.welcome(CODE_B);
    expect(b.link.view()).toMatchObject({ code: CODE_B, link: { at: 'on' }, room: { code: CODE_B } });
  });

  it('방에 있다가 새로 만들면 앞의 방에서 나온다', async () => {
    const b = bench();
    await b.stand();
    b.link.create();
    expect(b.sockets[0]!.closed).toBe(true);
    expect(b.asked.at(-1)!.want).toEqual({ create: true });
  });

  it('들어가는 중에 나가면 늦게 온 입장권으로 소켓을 열지 않는다', async () => {
    const b = bench();
    b.link.enter(CODE);
    b.link.leave();
    expect(b.link.view()).toBeNull();
    await b.ticket();
    expect(b.sockets).toHaveLength(0);
    expect(b.seen.map((v) => v?.link.at ?? null)).toEqual(['entering', null]);
  });

  it('앞서 물은 답이 뒤에 온 방을 덮지 않는다(받음 · 거절 모두)', async () => {
    const b = bench();
    b.link.enter(CODE);
    b.link.create();
    b.link.enter(CODE_B);
    await b.ticket(CODE_B);
    b.welcome(CODE_B);
    await b.ticket(CODE, 0);
    await b.refuse('server', 1);
    expect(b.sockets).toHaveLength(1);
    expect(b.link.view()).toMatchObject({ code: CODE_B, link: { at: 'on' } });
  });

  it('나간 방에 곧바로 다시 들어가면 새로 들어간다', async () => {
    const b = bench();
    b.link.enter(CODE);
    b.link.leave();
    b.link.enter(CODE);
    await b.ticket(CODE, 0);
    expect(b.sockets).toHaveLength(0);
    await b.ticket(CODE, 1);
    b.welcome();
    expect(b.sockets).toHaveLength(1);
    expect(b.at).toBe('on');
  });

  it('나가면 방에 알리고 보던 것을 비운다. 두 번 나가도 한 번만 알린다', async () => {
    const b = bench();
    await b.stand();
    b.link.leave();
    b.link.leave();
    expect(b.socket.said).toEqual([{ t: 'leave' }]);
    expect(b.link.view()).toBeNull();
    expect(b.seen.filter((v) => v === null)).toHaveLength(1);
  });

  it('듣는 쪽이 그 자리에서 나가도 된다. 뒤의 듣는 쪽은 나간 모습만 한 번 듣는다', async () => {
    const b = bench();
    b.link.subscribe((view) => { if (view?.link.at === 'on') b.link.leave(); });
    const later: (string | null)[] = [];
    b.link.subscribe((view) => later.push(view?.link.at ?? null));
    await b.stand();
    expect(b.link.view()).toBeNull();
    expect(b.socket.closed).toBe(true);
    expect(later).toEqual(['entering', null]);
  });
});

describe('끝난 까닭', () => {
  it('방이 닫으면 까닭이 남고, 보던 방과 코드도 남는다', async () => {
    const b = bench();
    await b.stand();
    b.socket.shut(CLOSE.kicked);
    expect(b.link.view()).toStrictEqual({ code: CODE, link: { at: 'off', why: 'kicked' }, you: ME.id, room: roomOf(CODE) });
  });

  it('입장권을 받지 못한 까닭도 남는다', async () => {
    const b = bench();
    b.link.enter(CODE);
    await b.asked[0]!.answer({ ok: true, value: {} });
    expect(b.link.view()).toMatchObject({ code: CODE, link: { at: 'off', why: 'missing' }, room: null });
    b.link.create();
    await b.refuse('limited');
    expect(b.link.view()).toMatchObject({ code: null, link: { at: 'off', why: 'limited', retryAfterSec: 90 } });
  });

  it('다시 하기: 새 입장권으로 그 방에 다시 들어간다(다른 창이 이어받음 · 가득 참)', async () => {
    const b = bench();
    b.link.create();
    await b.ticket();
    b.welcome();
    b.link.retry();
    expect(b.asked).toHaveLength(1);
    b.socket.shut(CLOSE.replaced);
    b.link.retry();
    expect(b.asked.map((a) => a.want)).toEqual([{ create: true }, { code: CODE }]);
    expect(b.link.view()).toMatchObject({ code: CODE, link: { at: 'entering' } });
    await b.ticket();
    b.welcome();
    expect(b.at).toBe('on');
  });

  it('다시 하기: 만들지 못했으면 다시 만들고, 방이 없으면 아무 일도 없다', async () => {
    const b = bench();
    b.link.retry();
    expect(b.asked).toHaveLength(0);
    b.link.create();
    await b.refuse('server');
    b.link.retry();
    expect(b.asked.map((a) => a.want)).toEqual([{ create: true }, { create: true }]);
  });

  it('다시 하기: 끊겨서 그쳤으면 보던 방을 둔 채 제자리로 잇는다', async () => {
    const b = bench();
    await b.stand();
    await b.giveUp();
    expect(b.at).toBe('offline');
    b.link.retry();
    expect(b.link.view()).toMatchObject({ code: CODE, link: { at: 'again' }, room: { code: CODE } });
    expect(b.asked).toHaveLength(1);
    expect(b.socket.url.searchParams.get('resume')).toBe('token');
    b.link.retry(); // 이미 잇는 중이다
    b.welcome();
    expect(b.at).toBe('on');
  });

  describe('인터넷이 돌아왔다(브라우저의 online)', () => {
    it('기다리는 중이면 바로 잇고, 끊겨서 그쳤어도 잇는다', async () => {
      const b = bench();
      await b.stand();
      for (const lose of [async () => b.socket.shut(), () => b.giveUp()]) {
        await lose();
        const { length } = b.sockets;
        b.link.netBack();
        expect(b.sockets).toHaveLength(length + 1);
        b.welcome();
        expect(b.at).toBe('on');
      }
      expect(b.asked).toHaveLength(1);
    });

    it('다른 까닭으로 끝난 방에는 스스로 들어가지 않는다: 다른 창이 이어받은 방을 도로 빼앗게 된다', async () => {
      for (const code of [CLOSE.replaced, CLOSE.idle, CLOSE.kicked, CLOSE.full, CLOSE.version]) {
        const b = bench();
        await b.stand();
        b.socket.shut(code);
        const before = b.link.view();
        b.link.netBack();
        expect(b.link.view(), `${code}`).toBe(before);
        expect([b.asked.length, b.sockets.length]).toEqual([1, 1]);
      }
    });

    it('방이 없거나, 이어져 있거나, 로그인을 기다리면 아무 일도 없다', async () => {
      const b = bench();
      b.link.netBack();
      expect(b.link.view()).toBeNull();
      await b.stand();
      b.link.netBack();
      expect([b.at, b.asked.length, b.sockets.length]).toEqual(['on', 1, 1]);
      const guest = bench({ loggedIn: false });
      guest.link.create();
      guest.link.netBack();
      expect([guest.at, guest.asked.length]).toEqual(['login', 0]);
    });
  });

  it('끝난 방의 코드로 다시 들어가도 되고, 새로 만들어도 된다', async () => {
    const b = bench();
    await b.stand();
    b.socket.shut(CLOSE.idle);
    b.link.enter(CODE);
    expect(b.asked.at(-1)!.want).toEqual({ code: CODE });
    b.link.create();
    expect(b.asked.at(-1)!.want).toEqual({ create: true });
  });
});

describe('채팅', () => {
  const say = (b: ReturnType<typeof bench>, text: string): void => b.socket.say({ t: 'chat', id: 3, nick: 'p3', text });
  const texts = (b: ReturnType<typeof bench>): string[] => b.link.chat().map((line) => line.text);

  it('듣는 화면이 없어도 쌓이고, 화면이 소식을 들을 때는 이미 들어 있다', async () => {
    const b = bench();
    await b.stand();
    say(b, 'ㄱㄱ');
    expect(b.link.chat()).toMatchObject([{ nick: 'p3', text: 'ㄱㄱ' }]);
    const heard: string[][] = [];
    b.link.on(() => heard.push(texts(b)));
    say(b, '준비!');
    expect(heard).toEqual([['ㄱㄱ', '준비!']]);
  });

  it('같은 방에 다시 들어가면(여기서 계속) 이어지고, 나갔거나 다른 방이면 빈 목록부터', async () => {
    const b = bench();
    await b.stand();
    say(b, 'ㄱㄱ');
    b.socket.shut(CLOSE.replaced);
    expect(texts(b)).toEqual(['ㄱㄱ']);
    b.link.retry();
    await b.ticket();
    b.welcome();
    say(b, '왔다');
    expect(texts(b)).toEqual(['ㄱㄱ', '왔다']);
    b.link.enter(CODE_B);
    expect(texts(b)).toEqual([]);
    await b.ticket(CODE_B);
    b.welcome(CODE_B);
    say(b, '안녕');
    b.link.leave();
    expect(texts(b)).toEqual([]);
  });
});

describe('채팅과 계정', () => {
  it('같은 방이라도 다른 계정으로 다시 들어가면 앞 계정이 보던 말은 남지 않는다', async () => {
    const b = bench();
    await b.stand();
    b.socket.say({ t: 'chat', id: 3, nick: 'p3', text: 'ㄱㄱ' });
    b.account.set({ id: 8, nickname: '민수_02' });
    expect(b.at).toBe('account');
    b.link.retry();
    expect(b.link.chat()).toEqual([]);
  });
});

describe('로그인 전 — 초대받은 방이 있는지만 먼저 확인한다', () => {
  const FOUND = { ok: true, value: { room: { host: '민수_02' } } } as const, NONE = { ok: true, value: {} } as const;

  it('있으면 방 주인의 닉네임과 함께 로그인을 기다린다. 로그인한 뒤 다시 하면 그 방으로 간다', async () => {
    const b = bench({ loggedIn: false });
    b.link.enter(CODE);
    expect(b.at).toBe('entering');
    expect(b.looked.map((l) => l.code)).toEqual([CODE]);
    await b.looked[0]!.answer(FOUND);
    expect(b.link.view()).toStrictEqual({ code: CODE, link: { at: 'off', why: 'login' }, you: null, room: null, host: '민수_02' });
    b.account.set(ME);
    expect(b.at).toBe('login');
    b.link.retry();
    expect(b.link.view()).toStrictEqual({ code: CODE, link: { at: 'entering' }, you: null, room: null });
    expect(b.asked).toMatchObject([{ want: { code: CODE }, id: ME.id }]);
  });

  it('없으면 로그인하기 전에 없는 방이라고 알린다', async () => {
    const b = bench({ loggedIn: false });
    b.link.enter(CODE);
    await b.looked[0]!.answer(NONE);
    expect(b.link.view()).toStrictEqual({ code: CODE, link: { at: 'off', why: 'missing' }, you: null, room: null });
  });

  it('물어보지 못했으면 있는 것으로 치고 로그인부터 한다', async () => {
    const b = bench({ loggedIn: false });
    b.link.enter(CODE);
    await b.looked[0]!.answer({ ok: false, error: 'offline' });
    expect(b.link.view()).toStrictEqual({ code: CODE, link: { at: 'off', why: 'login' }, you: null, room: null });
  });

  it('새 방은 물을 것이 없다', () => {
    const b = bench({ loggedIn: false });
    b.link.create();
    expect(b.at).toBe('login');
    expect(b.looked).toHaveLength(0);
  });

  it('묻는 사이에 로그인하면(다른 탭) 바로 들어갈 수 있고, 늦게 온 답은 버린다', async () => {
    const b = bench({ loggedIn: false });
    b.link.enter(CODE);
    b.otherTab(ME);
    expect(b.at).toBe('login');
    b.link.retry();
    await b.looked[0]!.answer(NONE);
    expect(b.at).toBe('entering');
    await b.ticket();
    b.welcome();
    expect(b.at).toBe('on');
  });

  it('묻는 사이에 나갔거나 다른 코드를 물었으면 늦게 온 답은 버린다', async () => {
    const b = bench({ loggedIn: false });
    b.link.enter(CODE);
    b.link.leave();
    await b.looked[0]!.answer(NONE);
    expect(b.link.view()).toBeNull();
    b.link.enter(CODE);
    b.link.enter(CODE_B);
    await b.looked[1]!.answer(NONE);
    expect(b.link.view()).toMatchObject({ code: CODE_B, link: { at: 'entering' } });
  });
});

describe('로그인', () => {
  it.each([
    ['이 창에서 로그아웃', (b: ReturnType<typeof bench>) => b.account.clear(), 'login'],
    ['다른 탭에서 로그아웃', (b: ReturnType<typeof bench>) => b.otherTab(null), 'login'],
    ['다른 탭이 다른 계정으로 로그인', (b: ReturnType<typeof bench>) => b.otherTab(OTHER), 'account'],
  ] as const)('%s → 방에서 나오고 까닭이 남는다', async (_, change, why) => {
    const b = bench();
    await b.stand();
    change(b);
    expect(b.socket.said).toEqual([{ t: 'leave' }]);
    expect(b.socket.closed).toBe(true);
    expect(b.link.view()).toStrictEqual({ code: CODE, link: { at: 'off', why }, you: ME.id, room: roomOf(CODE) });
    expect(b.link.send({ t: 'ready', on: true })).toBe(false);
  });

  it('들어가는 중에 계정이 바뀌면 옛 계정의 입장권은 쓰지 않는다', async () => {
    const b = bench();
    b.link.enter(CODE);
    b.otherTab(OTHER);
    await b.ticket();
    expect(b.sockets).toHaveLength(0);
    expect(b.at).toBe('account');
    b.link.retry();
    expect(b.asked.at(-1)).toMatchObject({ want: { code: CODE }, id: OTHER.id });
  });

  it('끊겨서 그친 뒤에 계정이 바뀌면 옛 계정의 자리로 잇지 않는다', async () => {
    const b = bench();
    await b.stand();
    await b.giveUp();
    b.otherTab(OTHER);
    expect(b.at).toBe('account');
    b.link.retry();
    expect(b.asked.at(-1)).toMatchObject({ want: { code: CODE }, id: OTHER.id });
  });

  it('이미 끝난 방의 까닭은 로그아웃이 바꾸지 않는다', async () => {
    const b = bench();
    await b.stand();
    b.socket.shut(CLOSE.kicked);
    b.account.clear();
    expect(b.at).toBe('kicked');
  });

  it('같은 계정이면 그대로 있고, 방이 없으면 계정이 바뀌어도 아무 일이 없다', async () => {
    const b = bench();
    b.otherTab(OTHER);
    b.otherTab(ME);
    expect(b.seen).toEqual([]);
    await b.stand();
    b.account.set(ME);
    b.otherTab({ ...ME, nickname: 'Kyun2' });
    expect(b.at).toBe('on');
  });

  it('서버가 로그인이 풀렸다고 하면 이 브라우저의 로그인 기억도 지운다', async () => {
    const b = bench();
    b.link.enter(CODE);
    await b.refuse('auth');
    expect(b.account.id).toBeUndefined();
    expect(b.at).toBe('login');
    expect(b.seen).toHaveLength(2);
  });

  it('늦게 온 「로그인이 풀렸다」는 그사이의 새 로그인을 지우지 않는다', async () => {
    const b = bench();
    b.link.enter(CODE);
    b.account.clear();
    b.account.set(OTHER);
    await b.refuse('auth');
    expect(b.account.id).toBe(OTHER.id);
  });

  it('쿠키가 다른 계정이면 그 까닭을 남기고 로그인 기억은 둔다', async () => {
    const b = bench();
    b.link.enter(CODE);
    await b.refuse('account');
    expect(b.at).toBe('account');
    expect(b.account.id).toBe(ME.id);
  });
});

describe('내 차', () => {
  it('차나 색을 바꾸면 방에 알린다. 다른 설정이 바뀐 것은 알리지 않는다', async () => {
    const b = bench();
    await b.stand();
    b.pick('mazda-rx7');
    b.save.update((d) => { d.last.trackId = 'city'; });
    b.pick('mazda-rx7', 0xffffff);
    expect(b.socket.said).toEqual([{ t: 'car', ...RX7 }, { t: 'car', ...RX7, paint: 0xffffff }]);
  });

  it('차마다 저장한 색을 싣는다: 다른 차로 바꾸면 그 차의 색이 간다. 타지 않는 차의 색은 알리지 않는다', async () => {
    const b = bench();
    await b.stand();
    b.pick('mazda-rx7', 0xf2c000);
    b.save.update((d) => { d.last.carId = SVJ.carId; });
    b.save.update((d) => { setPaint(d, 'mazda-rx7', 0x2366c4); });
    b.save.update((d) => { d.last.carId = 'mazda-rx7'; });
    expect(b.socket.said).toEqual([{ t: 'car', ...RX7, paint: 0xf2c000 }, { t: 'car', ...SVJ }, { t: 'car', ...RX7, paint: 0x2366c4 }]);
  });

  it('차고에서 넘겨 보는 동안은 알리지 않고, 나올 때 고른 차만 알린다(친구들 PC가 지나친 차까지 받지 않게)', async () => {
    const b = bench();
    await b.stand();
    b.link.setGarage(true);
    b.pick('mazda-rx7');
    b.pick('bmw-m4-csl');
    b.pick('mazda-rx7');
    expect(b.socket.said).toEqual([{ t: 'away', what: 'garage' }]);
    b.link.setGarage(false);
    expect(b.socket.said.slice(1)).toEqual([{ t: 'car', ...RX7 }, { t: 'away', what: null }]);
    b.link.setGarage(true);
    b.link.setGarage(false);
    expect(b.socket.said.slice(3)).toEqual([{ t: 'away', what: 'garage' }, { t: 'away', what: null }]);
  });

  it('들어가는 중에 바꾼 차는 들어갈 때, 끊긴 동안 바꾼 차는 다시 이은 뒤에 간다', async () => {
    const b = bench();
    b.link.enter(CODE);
    b.pick('mazda-rx7');
    await b.ticket();
    expect(helloOf(b.socket)).toMatchObject({ car: RX7 });
    b.welcome(CODE, RX7);
    b.socket.shut();
    b.pick('lamborghini-aventador-svj');
    b.link.retry();
    b.welcome(CODE, RX7);
    expect(b.socket.said).toContainEqual({ t: 'car', ...SVJ });
  });

  it('방에 없는 동안 바꾼 차는 다음 방에 들어갈 때 간다', async () => {
    const b = bench();
    await b.stand();
    b.link.leave();
    b.pick('mazda-rx7');
    b.link.enter(CODE_B);
    await b.ticket(CODE_B);
    expect(helloOf(b.socket)).toMatchObject({ car: RX7 });
  });

  it('끊겨서 그친 뒤에 바꾼 차도 다시 이으면 간다', async () => {
    const b = bench();
    await b.stand();
    await b.giveUp();
    b.pick('mazda-rx7');
    b.link.retry();
    b.welcome();
    expect(b.socket.said).toContainEqual({ t: 'car', ...RX7 });
  });
});

describe('자리 비움', () => {
  it('불러오기의 시작 · 퍼센트 · 끝을 알리고, 그대로면 다시 알리지 않는다', async () => {
    const b = bench();
    await b.stand();
    for (const pct of [undefined, undefined, 10, 10.4, 62]) b.link.setLoading(true, pct);
    b.link.setLoading(true);
    b.link.setLoading(false);
    b.link.setLoading(false);
    expect(b.socket.said).toEqual([
      { t: 'away', what: 'loading' }, { t: 'away', what: 'loading', pct: 10 }, { t: 'away', what: 'loading', pct: 62 }, { t: 'away', what: 'loading' }, { t: 'away', what: null },
    ]);
  });

  it('매 프레임 불러도 다른 말이 나갈 자리를 남기고, 더 부르지 않아도 마지막 퍼센트가 간다', async () => {
    const b = bench();
    await b.stand();
    for (let k = 0; k <= 580; k++) {
      b.link.setLoading(true, k / 10);
      await b.clock.pass(1000 / 60);
    }
    const told = b.socket.said;
    expect(told.length).toBeLessThan(20);
    expect(told.at(-1)).not.toMatchObject({ pct: 58 }); // 마지막 값은 아직 자리를 기다린다
    expect(b.link.send({ t: 'chat', text: 'ㄱㄱ' })).toBe(true);
    await b.clock.pass(5000);
    expect(b.socket.said.slice(told.length)).toEqual([{ t: 'chat', text: 'ㄱㄱ' }, { t: 'away', what: 'loading', pct: 58 }]);
  });

  it('퍼센트는 방이 받는 0~99의 정수로 고친다: 다 받기 전에는 100이 아니고, 셈할 수 없으면 모르는 것이다', async () => {
    for (const [pct, sent] of [[99.6, 99], [100, 99], [101, 99], [-0.5, 0], [0, 0], [NaN, undefined], [Infinity, undefined]] as const) {
      const b = bench();
      await b.stand();
      b.link.setLoading(true, pct);
      expect(b.socket.said, `${pct}`).toStrictEqual([{ t: 'away', what: 'loading', ...(sent === undefined ? {} : { pct: sent }) }]);
    }
  });

  it('차고에 있는 동안은 불러오는 중이어도 차고이고, 나오면 불러오는 중이 보인다', async () => {
    const b = bench();
    await b.stand();
    b.link.setLoading(true, 10);
    b.link.setGarage(true);
    b.link.setLoading(true, 40);
    b.link.setGarage(false);
    b.link.setLoading(false);
    expect(b.socket.said).toEqual([
      { t: 'away', what: 'loading', pct: 10 }, { t: 'away', what: 'garage' }, { t: 'away', what: 'loading', pct: 40 }, { t: 'away', what: null },
    ]);
  });

  it('방에 들어가기 전부터 불러오는 중이거나 창이 가려져 있었으면 들어가자마자 알린다. 다음 방에도 알린다', async () => {
    const b = bench();
    b.link.setLoading(true, 20);
    b.link.setVisible(false);
    for (const code of [CODE, CODE_B]) {
      await b.stand(code);
      expect(b.socket.said, code).toEqual([{ t: 'away', what: 'loading', pct: 20 }, { t: 'visible', on: false }]);
    }
  });

  it('창을 가리고 돌아온 것을 알린다', async () => {
    const b = bench();
    await b.stand();
    b.link.setVisible(false);
    b.link.setVisible(false);
    b.link.setVisible(true);
    expect(b.socket.said).toEqual([{ t: 'visible', on: false }, { t: 'visible', on: true }]);
  });
});

describe('말과 소식', () => {
  it('말은 지금 방으로 가고, 방이 없으면 맡지 않는다', async () => {
    const b = bench();
    expect(b.link.send({ t: 'chat', text: 'ㄱㄱ' })).toBe(false);
    await b.stand();
    expect(b.link.send({ t: 'chat', text: 'ㄱㄱ' })).toBe(true);
    expect(b.socket.said).toEqual([{ t: 'chat', text: 'ㄱㄱ' }]);
  });

  it('소식은 한 번 걸어 두면 방이 바뀌어도 지금 방의 것만 온다', async () => {
    const b = bench();
    const news: RoomNews[] = [];
    const off = b.link.on((n) => news.push(n));
    const say = (s: FakeSocket, text: string): void => s.say({ t: 'chat', id: 3, nick: 'p3', text });
    await b.stand();
    const old = b.socket;
    say(old, '하나');
    await b.stand(CODE_B);
    say(old, '늦은 말');
    say(b.socket, '둘');
    off();
    say(b.socket, '셋');
    expect(news.map((n) => n.t === 'chat' && n.text)).toEqual(['하나', '둘']);
  });

  it('달리는 쪽은 지금 방의 연결을 그대로 쓴다. 나가면 없다', async () => {
    const b = bench();
    expect(b.link.client).toBeNull();
    await b.stand();
    expect(b.link.client!.state().room).toEqual(roomOf(CODE));
    b.link.leave();
    expect(b.link.client).toBeNull();
  });
});
