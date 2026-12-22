import { expect } from 'vitest';
import { RoomLink } from '../../../app/room/roomLink';
import { ACCOUNT_KEY, AccountState } from '../../../online/account';
import type { ApiResult } from '../../../online/api';
import { FakeClock, FakeSocket, settle } from '../../../online/room/clientTestKit';
import type { RoomView } from '../../../online/room/protocol';
import type { AccountAnswer, RoomAnswer, RoomEntryAnswer, RoomRequest } from '../../../online/types';
import { FakeWindow, MemStorage } from '../../../save/storageTestKit';
import { mount, press, type Mounted } from './screenTestKit';

/** 친구 방 화면의 브라우저 시험 도구(시험 파일만 가져다 쓴다): 메뉴와 방 연결(RoomLink)은 진짜이고 서버 · 소켓 · 방의 시계만 가짜다. */

export const ME = { id: 7, nickname: 'Kyun' }, CODE = '482913';
export const HERE: ApiResult<RoomAnswer> = { ok: true, value: { room: { host: '민수_02' } } }, GONE: ApiResult<RoomAnswer> = { ok: true, value: {} };
/** 없는 코드로 입장권을 물었을 때의 답. */
export const NO_ROOM: ApiResult<RoomEntryAnswer> = { ok: true, value: {} };
export const ROOM: RoomView = {
  code: CODE, hostId: 3, phase: 'lobby', raceNo: 0, config: { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null },
  seats: [], grid: [], ai: [], race: null, results: null,
};

export interface RoomBench {
  m: Mounted;
  account: AccountState;
  room: RoomLink;
  clock: FakeClock;
  /** 마지막으로 연 소켓. */
  readonly socket: FakeSocket;
  /** 서버에 물은 차례(방이 있는지 · 입장권 · 로그인). 답은 시험이 손으로 준다. */
  looked: ((got: ApiResult<RoomAnswer>) => void)[];
  entered: { want: RoomRequest; answer(got: ApiResult<RoomEntryAnswer>): Promise<void> }[];
  logins: ((got: ApiResult<AccountAnswer>) => void)[];
  /** 다른 탭에서 로그인하거나(계정) 로그아웃했다(null). */
  otherTab(now: AccountAnswer | null): void;
  /** 끝났으면 그 까닭, 아니면 연결의 상태. 방이 없으면 undefined. */
  why(): string | undefined;
  /** 물어 둔 입장권을 받아 방에 선다. */
  stand(): Promise<void>;
  /** 이 PC에서 로그인한 적이 있는 손님이 된다(계정 카드가 로그인 탭으로 열린다). */
  guest(): void;
  /** 열려 있는 계정 카드에서 로그인한다. */
  logIn(): Promise<void>;
  /** 계정 카드의 까닭 줄. */
  reason(): string;
}

/** 온라인 기록판과 친구 방이 있는 메뉴를 붙인다. 처음에는 로그인 전이다. */
export function mountRoom(): RoomBench {
  const m = mount();
  const storage = new MemStorage(), win = new FakeWindow();
  const clock = new FakeClock();
  const account = new AccountState(storage);
  account.listen(win);
  let socket: FakeSocket;
  const looked: RoomBench['looked'] = [], entered: RoomBench['entered'] = [], logins: RoomBench['logins'] = [];
  const room = new RoomLink(
    {
      room: () => new Promise((done) => looked.push(done)),
      enterRoom: (want) => new Promise((done) => entered.push({ want, answer: (got) => (done(got), settle()) })),
    },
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
  const b: RoomBench = {
    m, account, room, clock, looked, entered, logins,
    get socket() {
      return socket;
    },
    otherTab(now) {
      if (now) storage.setItem(ACCOUNT_KEY, JSON.stringify(now));
      else storage.removeItem(ACCOUNT_KEY);
      win.fire(ACCOUNT_KEY);
    },
    why() {
      const link = room.view()?.link;
      return link?.at === 'off' ? link.why : link?.at;
    },
    async stand() {
      await entered.at(-1)!.answer({ ok: true, value: { code: CODE, url: 'wss://room.test', ticket: 't' } });
      socket.readyState = 1;
      socket.say({ t: 'welcome', you: ME.id, resume: 'r', now: 0, room: ROOM });
      expect(b.why()).toBe('on');
    },
    guest() {
      account.set(ME);
      account.clear();
    },
    async logIn() {
      await press('secret!!{Enter}');
      logins.at(-1)!({ ok: true, value: ME });
      await expect.poll(() => m.screen()).not.toBe('account');
    },
    reason: () => m.$('.ol-card__reason')?.textContent?.replaceAll('\u00a0', ' ') ?? '',
  };
  return b;
}
