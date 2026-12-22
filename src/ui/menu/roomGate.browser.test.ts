import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settle } from '../../online/room/clientTestKit';
import { CLOSE } from '../../online/room/protocol';
import { LOGIN_REASON } from '../online/accountModel';
import { CODE, GONE, HERE, ME, mountRoom, type RoomBench } from './screens/roomScreenKit';
import { press } from './screens/screenTestKit';

/** 메뉴와 친구 방 연결의 이음: 로그인 문 · 초대 링크 · 방이 끝났을 때 · 방에서 나오는 때. */

let b: RoomBench;
let m: RoomBench['m'];
let account: RoomBench['account'];
let room: RoomBench['room'];
let looked: RoomBench['looked'];
let entered: RoomBench['entered'];
beforeEach(() => {
  b = mountRoom();
  ({ m, account, room, looked, entered } = b);
});
afterEach(() => {
  m.dispose();
  vi.restoreAllMocks();
});

/** 초대 링크로 연다(App: 방에 들어가기 시작한 뒤 이 화면을 바로 띄운다). */
const openLink = (): void => {
  room.enter(CODE);
  m.menu.show('room');
};

describe('초대 링크로 온 손님', () => {
  beforeEach(() => b.guest());

  it('방이 있는지부터 확인하고, 있으면 누구의 방인지 말하는 계정 카드 → 로그인하면 곧장 그 방', async () => {
    openLink();
    expect(m.screen(), '확인하는 동안은 들어가기 화면').toBe('friends');
    (m.menu as unknown as { redraw(): void }).redraw();
    expect(m.screen(), '다시 그려도 로그인 문에 걸리지 않는다').toBe('friends');
    looked[0]!(HERE);
    await settle();
    expect(m.screen()).toBe('account');
    expect(b.reason()).toBe('민수_02 님의 방은 로그인하면 들어갈 수 있습니다');
    await b.logIn();
    expect(entered.map((e) => e.want)).toEqual([{ code: CODE }]);
    await b.stand();
    expect(m.screen()).toBe('room');
  });

  it('없는 방이면 로그인시키지 않고 들어가기 화면에서 알린다. Esc는 메인', async () => {
    openLink();
    looked[0]!(GONE);
    await settle();
    expect(m.screen()).toBe('friends');
    expect(b.why()).toBe('missing');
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
    expect(b.reason()).toBe('민수_02 님의 방은 로그인하면 들어갈 수 있습니다');
  });

  it('방 주인을 알 수 없으면(물어보지 못함) 「이 방은」', async () => {
    openLink();
    looked[0]!({ ok: false, error: 'offline' });
    await settle();
    expect(b.reason()).toBe(LOGIN_REASON.room);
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
    b.otherTab(ME);
    expect([m.screen(), b.why()]).toEqual(['friends', 'entering']);
    expect(entered).toHaveLength(1);
    account.clear();
    m.menu.show('main');
    openLink();
    looked.at(-1)!(HERE);
    await settle();
    expect(m.screen()).toBe('account');
    b.otherTab(null);
    b.otherTab(ME);
    expect([m.screen(), b.why()]).toEqual(['friends', 'entering']);
    expect(entered).toHaveLength(2);
    await b.stand();
    expect(m.screen()).toBe('room');
  });
});

describe('메인 메뉴로 온 손님', () => {
  beforeEach(() => b.guest());

  it('「친구와 레이스」는 계정 카드부터 → 로그인하면 들어가기 화면. Esc는 메인', async () => {
    m.menu.show('main');
    m.menu.go('friends');
    expect(m.screen()).toBe('account');
    expect(b.reason()).toBe(LOGIN_REASON.friends);
    await b.logIn();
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
    expect(b.reason()).toBe(LOGIN_REASON.friends);
    await b.logIn();
    expect(entered.map((e) => e.want)).toEqual([{ create: true }]);
    await b.stand();
    expect(m.screen()).toBe('room');
  });
});

describe('방이 끝났을 때와 나갈 때(로그인한 사람)', () => {
  beforeEach(() => account.set(ME));

  it('대기실에서 방이 끝나면 들어가기 화면이 까닭을 보인다. Esc 한 번에 메인', async () => {
    m.menu.show('main');
    m.menu.go('friends');
    room.enter(CODE);
    m.menu.go('room');
    await b.stand();
    expect(m.screen()).toBe('room');
    b.socket.shut(CLOSE.kicked);
    expect(m.screen()).toBe('friends');
    expect(b.why()).toBe('kicked');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(room.view()).toBeNull();
  });

  it('품질 안내를 보는 동안 끝났으면 그 화면은 그대로 두고, 대기실로 돌아갈 때 까닭을 보인다', async () => {
    openLink();
    await b.stand();
    m.advice = { current: 'high', advice: 'medium' };
    m.menu.go('quality');
    b.socket.shut(CLOSE.kicked);
    expect(m.screen()).toBe('quality');
    await press('{Escape}');
    expect(m.screen()).toBe('friends');
    expect(b.why()).toBe('kicked');
  });

  it('대기실로 돌아가려다 들어가기 화면이 열리면 대기실에서 떠난 자리가 아니라 그 화면의 첫 항목에 포커스를 둔다', async () => {
    openLink();
    await b.stand();
    m.$$('.rm-actions .k-f').find((el) => el.textContent === '차 바꾸기')!.focus();
    m.advice = { current: 'high', advice: 'medium' };
    m.menu.go('quality');
    room.leave();
    await press('{Escape}');
    expect(m.screen()).toBe('friends');
    expect(m.focused()?.textContent).toBe('만들기');
  });

  it('다시 잇기를 그쳐도 대기실에 남는다', async () => {
    openLink();
    await b.stand();
    const go = m.$('.rm-go');
    b.socket.shut();
    expect(b.why()).toBe('again');
    while (b.why() === 'again') {
      await b.clock.pass(30_000);
      if (b.socket.readyState === 0) b.socket.shut();
    }
    expect(b.why()).toBe('offline');
    expect(m.screen()).toBe('room');
    expect(m.$('.rm-go'), '화면을 다시 짓지 않았다').toBe(go);
  });

  it('대기실에서 물러나면 방에서 나온다: 들어가기 화면을 거쳐 왔으면 그 화면, 링크로 왔어도 그렇다', async () => {
    openLink();
    await b.stand();
    await press('{Escape}');
    b.later();
    await press('{Escape}');
    expect(m.screen()).toBe('friends');
    expect(room.view()).toBeNull();
    expect(b.socket.closed).toBe(true);
  });

  it('화면이 방 연결의 leave를 바로 불러도 대기실이 빈 채로 남지 않는다', async () => {
    openLink();
    await b.stand();
    room.leave();
    expect(m.screen()).toBe('friends');
  });

  it('메뉴가 메인으로 돌아가면 방에서 나온다. 차고처럼 다녀오는 화면에서는 남는다', async () => {
    openLink();
    await b.stand();
    m.menu.go('garage');
    expect(b.why()).toBe('on');
    m.menu.show('main');
    expect(room.view()).toBeNull();
  });

  it('있던 방에서 로그아웃되면(다른 탭) 카드보다 까닭이 먼저이고, 거기서 다시 로그인하면 그 방으로 돌아온다', async () => {
    openLink();
    await b.stand();
    b.otherTab(null);
    expect(m.screen()).toBe('friends');
    expect(b.why()).toBe('login');
    m.menu.openAccount({ kind: 'login', then: 'room' });
    await b.logIn();
    expect(b.why()).toBe('entering');
    expect(entered).toHaveLength(2);
    await b.stand();
    expect(m.screen()).toBe('room');
  });

  it('방에 있으면 혼자 하는 레이스 · 기록 도전은 시작되지 않는다: 어느 길로 출발했든 대기실로 돌아온다', async () => {
    openLink();
    await b.stand();
    for (const kind of ['race', 'challenge'] as const) {
      m.menu.go('garage');
      m.menu.start(kind);
      expect([m.screen(), b.why(), m.menu.visible], kind).toEqual(['room', 'on', true]);
    }
    expect([m.calls.start, m.calls.startChallenge]).toEqual([0, 0]);
    // 나왔으면 달릴 수 있다
    m.menu.show('main');
    m.menu.start('race');
    expect(m.calls.start).toBe(1);
  });

  it('조용히 다시 그려도(redraw) 방에서 나오지 않는다: 들어가기 화면에서 코드를 확인하는 중', async () => {
    m.menu.show('main');
    m.menu.go('friends');
    room.enter(CODE);
    (m.menu as unknown as { redraw(): void }).redraw();
    expect(b.why()).toBe('entering');
  });
});
