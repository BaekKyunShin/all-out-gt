import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RoomLink } from '../../app/room/roomLink';
import { ACCOUNT_KEY, AccountState } from '../../online/account';
import type { ApiResult } from '../../online/api';
import { FakeClock, FakeSocket, settle } from '../../online/room/clientTestKit';
import { CLOSE, type RoomView } from '../../online/room/protocol';
import type { AccountAnswer, RoomAnswer, RoomEntryAnswer, RoomRequest } from '../../online/types';
import { FakeWindow, MemStorage } from '../../save/storageTestKit';
import { LOGIN_REASON } from '../online/accountModel';
import { mount, press, type Mounted } from './screens/screenTestKit';

/** 메뉴와 친구 방 연결의 이음: 로그인 문 · 초대 링크 · 방이 끝났을 때 · 방에서 나오는 때. 방 연결(RoomLink)은 진짜이고 서버와 소켓만 가짜다. */

const ME = { id: 7, nickname: 'Kyun' }, CODE = '482913';
const HERE: ApiResult<RoomAnswer> = { ok: true, value: { room: { host: '민수_02' } } }, GONE: ApiResult<RoomAnswer> = { ok: true, value: {} };
const ROOM: RoomView = {
  code: CODE, hostId: 3, phase: 'lobby', raceNo: 0, config: { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null },
  seats: [], grid: [], ai: [], race: null, results: null,
};

let m: Mounted;
let account: AccountState;
let room: RoomLink;
let socket: FakeSocket;
let clock: FakeClock;
/** 서버에 물은 차례. 답은 시험이 손으로 준다. */
let looked: ((got: ApiResult<RoomAnswer>) => void)[];
let entered: { want: RoomRequest; answer(got: ApiResult<RoomEntryAnswer>): void }[];
let logins: ((got: ApiResult<AccountAnswer>) => void)[];
let otherTab: (now: AccountAnswer | null) => void;

beforeEach(() => {
  m = mount();
  const storage = new MemStorage(), win = new FakeWindow();
  clock = new FakeClock();
  account = new AccountState(storage);
  account.listen(win);
  otherTab = (now) => {
    if (now) storage.setItem(ACCOUNT_KEY, JSON.stringify(now));
    else storage.removeItem(ACCOUNT_KEY);
    win.fire(ACCOUNT_KEY);
  };
  looked = [];
  entered = [];
  logins = [];
  room = new RoomLink(
    { room: () => new Promise((done) => looked.push(done)), enterRoom: (want) => new Promise((answer) => entered.push({ want, answer })) },
    account, m.save,
    { open: (url) => (socket = new FakeSocket(url)), now: clock.now, later: clock.later, random: () => 0.5 },
  );
  const never = (): Promise<never> => new Promise(() => {});
  m.online = {
    api: { nickname: never, signup: never, login: () => new Promise((done) => logins.push(done)), deleteAccount: never, logout: never, board: never },
    account, room,
    loggedIn: () => {}, accountDeleted: () => {}, resultShown: () => false, onResult: () => () => {}, challengeCourse: () => undefined, onUploaded: () => () => {},
    rival: { choose: () => {}, view: () => undefined, subscribe: () => () => {} },
  };
});
afterEach(() => m.dispose());

/** 이 PC에서 로그인한 적이 있는 손님(계정 카드가 로그인 탭으로 열린다). */
const guest = (): void => { account.set(ME); account.clear(); };
const reason = (): string => m.$('.ol-card__reason')?.textContent?.replaceAll('\u00a0', ' ') ?? '';
const logIn = async (): Promise<void> => {
  await press('secret!!{Enter}');
  logins.at(-1)!({ ok: true, value: ME });
  await expect.poll(() => m.screen()).not.toBe('account');
};
const why = (): string | undefined => {
  const link = room.view()?.link;
  return link?.at === 'off' ? link.why : link?.at;
};
/** 물어 둔 입장권을 받아 방에 선다. */
const stand = async (): Promise<void> => {
  entered.at(-1)!.answer({ ok: true, value: { code: CODE, url: 'wss://room.test', ticket: 't' } });
  await settle();
  socket.readyState = 1;
  socket.say({ t: 'welcome', you: ME.id, resume: 'r', now: 0, room: ROOM });
  expect(why()).toBe('on');
};
/** 초대 링크로 연다(App: 방에 들어가기 시작한 뒤 이 화면을 바로 띄운다). */
const openLink = (): void => {
  room.enter(CODE);
  m.menu.show('room');
};

describe('초대 링크로 온 손님', () => {
  beforeEach(guest);

  it('방이 있는지부터 확인하고, 있으면 누구의 방인지 말하는 계정 카드 → 로그인하면 곧장 그 방', async () => {
    openLink();
    expect(m.screen()).toBe('room');
    looked[0]!(HERE);
    await settle();
    expect(m.screen()).toBe('account');
    expect(reason()).toBe('민수_02 님의 방은 로그인하면 들어갈 수 있습니다');
    await logIn();
    expect(m.screen()).toBe('room');
    expect(entered.map((e) => e.want)).toEqual([{ code: CODE }]);
  });

  it('없는 방이면 로그인시키지 않고 들어가기 화면에서 알린다. Esc는 메인', async () => {
    openLink();
    looked[0]!(GONE);
    await settle();
    expect(m.screen()).toBe('friends');
    expect(why()).toBe('missing');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(room.view()).toBeNull();
  });

  it('메뉴가 뜨기 전에 답이 왔어도 같다', async () => {
    room.enter(CODE);
    looked[0]!(HERE);
    await settle();
    m.menu.show('room');
    expect(m.screen()).toBe('account');
    expect(reason()).toBe('민수_02 님의 방은 로그인하면 들어갈 수 있습니다');
  });

  it('방 주인을 알 수 없으면(물어보지 못함) 「이 방은」', async () => {
    openLink();
    looked[0]!({ ok: false, error: 'offline' });
    await settle();
    expect(reason()).toBe(LOGIN_REASON.room);
  });

  it('카드를 Esc로 닫으면 메인이고 초대도 잊는다', async () => {
    openLink();
    looked[0]!(HERE);
    await settle();
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(room.view()).toBeNull();
  });

  it('확인하는 중에 Esc를 누르면 계정 카드를 거치지 않고 메인', async () => {
    openLink();
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(room.view()).toBeNull();
  });

  it('확인하는 중이나 카드가 열린 채 다른 탭에서 로그인해도 곧장 그 방', async () => {
    openLink();
    otherTab(ME);
    expect(m.screen()).toBe('room');
    expect(entered).toHaveLength(1);
    account.clear();
    m.menu.show('main');
    openLink();
    looked.at(-1)!(HERE);
    await settle();
    expect(m.screen()).toBe('account');
    otherTab(null);
    otherTab(ME);
    expect(m.screen()).toBe('room');
    expect(entered).toHaveLength(2);
  });
});

describe('메인 메뉴로 온 손님', () => {
  beforeEach(guest);

  it('「친구와 레이스」는 계정 카드부터 → 로그인하면 들어가기 화면. Esc는 메인', async () => {
    m.menu.show('main');
    m.menu.go('friends');
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.friends);
    await logIn();
    expect(m.screen()).toBe('friends');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('없는 방에서 「방 만들기」를 고르면 계정 카드 → 로그인하면 이어서 방을 만든다', async () => {
    openLink();
    looked[0]!(GONE);
    await settle();
    room.create();
    m.menu.go('room');
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.friends);
    await logIn();
    expect(m.screen()).toBe('room');
    expect(entered.map((e) => e.want)).toEqual([{ create: true }]);
  });
});

describe('방이 끝났을 때와 나갈 때(로그인한 사람)', () => {
  beforeEach(() => account.set(ME));

  it('대기실에서 방이 끝나면 들어가기 화면이 까닭을 보인다. Esc 한 번에 메인', async () => {
    m.menu.show('main');
    m.menu.go('friends');
    room.enter(CODE);
    m.menu.go('room');
    await stand();
    expect(m.screen()).toBe('room');
    socket.shut(CLOSE.kicked);
    expect(m.screen()).toBe('friends');
    expect(why()).toBe('kicked');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(room.view()).toBeNull();
  });

  it('다른 화면(차고)에 있는 동안 끝났으면 그 화면은 그대로 두고, 대기실로 돌아갈 때 까닭을 보인다', async () => {
    openLink();
    await stand();
    m.menu.go('garage');
    socket.shut(CLOSE.kicked);
    expect(m.screen()).toBe('garage');
    await press('{Escape}');
    expect(m.screen()).toBe('friends');
    expect(why()).toBe('kicked');
  });

  it('다시 잇기를 그쳐도 대기실에 남는다', async () => {
    openLink();
    await stand();
    const line = m.$('.mn-body p');
    socket.shut();
    expect(why()).toBe('again');
    while (why() === 'again') {
      await clock.pass(30_000);
      if (socket.readyState === 0) socket.shut();
    }
    expect(why()).toBe('offline');
    expect(m.screen()).toBe('room');
    expect(m.$('.mn-body p'), '화면을 다시 짓지 않았다').toBe(line);
  });

  it('대기실에서 물러나면 방에서 나온다: 들어가기 화면을 거쳐 왔으면 그 화면, 링크로 왔어도 그렇다', async () => {
    openLink();
    await stand();
    await press('{Escape}');
    expect(m.screen()).toBe('friends');
    expect(room.view()).toBeNull();
    expect(socket.closed).toBe(true);
  });

  it('화면이 방 연결의 leave를 바로 불러도 대기실이 빈 채로 남지 않는다', async () => {
    openLink();
    await stand();
    room.leave();
    expect(m.screen()).toBe('friends');
  });

  it('메뉴가 메인으로 돌아가면 방에서 나온다. 차고처럼 다녀오는 화면에서는 남는다', async () => {
    openLink();
    await stand();
    m.menu.go('garage');
    expect(why()).toBe('on');
    m.menu.show('main');
    expect(room.view()).toBeNull();
  });

  it('있던 방에서 로그아웃되면(다른 탭) 카드보다 까닭이 먼저이고, 거기서 다시 로그인하면 그 방으로 돌아온다', async () => {
    openLink();
    await stand();
    otherTab(null);
    expect(m.screen()).toBe('friends');
    expect(why()).toBe('login');
    m.menu.openAccount({ kind: 'login', then: 'room' });
    await logIn();
    expect(m.screen()).toBe('room');
    expect(why()).toBe('entering');
    expect(entered).toHaveLength(2);
  });

  it('조용히 다시 그려도(redraw) 방에서 나오지 않는다: 들어가기 화면에서 코드를 확인하는 중', async () => {
    m.menu.show('main');
    m.menu.go('friends');
    room.enter(CODE);
    (m.menu as unknown as { redraw(): void }).redraw();
    expect(why()).toBe('entering');
  });
});
