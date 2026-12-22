import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CLOSE } from '../../../online/room/protocol';
import '../../styles/fonts';
import { CODE, GONE, HERE, ME, mountRoom, NO_ROOM, type RoomBench } from './roomScreenKit';
import { press, repeatKey } from './screenTestKit';

/** 「친구와 레이스」 들어가기 화면: 방 만들기 · 초대 코드 · 끝난 까닭. 어느 화면을 열지(로그인 문 · 대기실)는 roomGate 시험의 일이다. */

let b: RoomBench;
let m: RoomBench['m'];
let room: RoomBench['room'];
let entered: RoomBench['entered'];
beforeEach(() => {
  b = mountRoom();
  ({ m, room, entered } = b);
});
afterEach(() => {
  m.dispose();
  vi.restoreAllMocks();
});

const make = (): HTMLButtonElement => m.$<HTMLButtonElement>('.mn-friends .k-btn')!;
const field = (): HTMLElement => m.$('.mn-friends__code')!;
const digits = (): string => m.texts('.mn-friends__cell').join('');
const note = (): string => m.$$('.mn-friends__note').filter((el) => !el.hidden).map((el) => el.textContent).join();
/** 까닭 화면의 글: 제목 → 설명. */
const told = (): string[] => [...m.texts('.mn-friends__why'), ...m.texts('.mn-friends__more span')];
const wants = (): unknown[] => entered.map((e) => e.want);
const paste = (text: string): ClipboardEvent => {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  const e = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
  document.activeElement!.dispatchEvent(e);
  return e;
};
/** 흰 판이 포커스한 것과 같은 자리에 있나(판은 정수로 어림한 자리에 놓인다). */
const plateFits = (): void => {
  for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  const plate = m.$('.k-plate.is-on')!.getBoundingClientRect(), on = m.focused()!.getBoundingClientRect();
  for (const side of ['left', 'top', 'right', 'bottom'] as const) expect(Math.abs(plate[side] - on[side]), side).toBeLessThan(2);
};
/** 메인에서 「친구와 레이스」로 들어온다. */
const enter = (): void => {
  b.account.set(ME);
  m.menu.show('main');
  m.menu.go('friends');
  expect(m.screen()).toBe('friends');
};
/** 있던 방이 그 까닭으로 끝나 이 화면으로 온다. */
const closed = async (code: number): Promise<void> => {
  b.account.set(ME);
  m.menu.show('main');
  room.enter(CODE);
  m.menu.go('room');
  await b.stand();
  b.socket.shut(code);
  expect(m.screen()).toBe('friends');
  b.later();
};

describe('들어가기 — 방 만들기', () => {
  beforeEach(enter);

  it('두 구역이 같은 짜임이고 포커스는 「만들기」: Enter 두 번이면 방', async () => {
    expect(m.$('.mn-head')!.textContent).toBe('친구와 레이스');
    expect(m.texts('.mn-friends__t')).toEqual(['방 만들기', '친구 방에 들어가기']);
    expect(m.texts('.mn-friends__d')).toEqual(['새 방을 열고 친구를 초대합니다.', '친구에게 받은 초대 코드 6자리를 입력하세요.']);
    expect(m.focused()).toBe(make());
    expect(make().textContent).toBe('만들기');
    expect(m.prompts()).toBe('↑↓항목Enter선택0–9초대 코드Esc뒤로');
    await press('{Enter}');
    expect(wants()).toEqual([{ create: true }]);
    expect(m.screen(), '방에 설 때까지 이 화면').toBe('friends');
    await b.stand();
    expect(m.screen()).toBe('room');
  });

  it('조작 안내 줄은 포커스를 따라간다: 코드 칸에서는 Enter가 할 일이 없다', async () => {
    await press('{ArrowDown}');
    expect(m.focused()).toBe(field());
    await expect.poll(() => m.prompts()).toBe('↑↓항목0–9초대 코드Esc뒤로');
    await press('{ArrowUp}');
    await expect.poll(() => m.prompts()).toBe('↑↓항목Enter선택0–9초대 코드Esc뒤로');
  });

  it('만드는 동안에는 다시 누르거나 숫자를 쳐도 방은 하나다', async () => {
    await press('{Enter}{Enter}482913{ArrowDown}');
    make().click();
    paste('482913');
    expect(wants()).toEqual([{ create: true }]);
    expect(digits()).toBe('');
    expect(m.focused()).toBe(make());
    await expect.poll(() => make().classList.contains('is-busy')).toBe(true);
    expect(field().classList.contains('is-busy')).toBe(false);
  });
});

describe('들어가기 — 초대 코드', () => {
  beforeEach(enter);

  it('포커스가 어디 있든 숫자는 코드 칸으로 가고, 여섯째 숫자에 바로 들어간다', async () => {
    await press('48291');
    expect(m.focused()).toBe(field());
    expect(digits()).toBe('48291');
    expect(m.prompts()).toContain('지우기');
    expect(m.prompts()).not.toContain('Enter');
    expect(entered).toHaveLength(0);
    await press('3');
    expect(wants()).toEqual([{ code: CODE }]);
    expect(m.screen(), '확인하는 동안은 이 화면').toBe('friends');
    await b.stand();
    expect(m.screen()).toBe('room');
  });

  it('숫자판으로도 치고, 꾹 누른 숫자는 하나로 친다', async () => {
    for (const d of '48') window.dispatchEvent(new KeyboardEvent('keydown', { key: d, code: `Numpad${d}`, bubbles: true, cancelable: true }));
    repeatKey('Digit8');
    expect(digits()).toBe('48');
  });

  it('⌫는 숫자를 지우고, 지울 것이 없어도 화면을 나가지 않는다', async () => {
    await press('48{Backspace}');
    expect(digits()).toBe('4');
    await press('{Backspace}{Backspace}{Backspace}');
    expect(digits()).toBe('');
    expect(m.screen()).toBe('friends');
  });

  it('확인하는 동안에는 메뉴의 키가 듣지 않고(새로 고침 키는 브라우저의 것), Esc면 그만두고 나간다', async () => {
    await press('482913');
    await press('7{ArrowUp}{Tab}{Backspace}{Enter}');
    expect(digits()).toBe(CODE);
    expect(m.focused()).toBe(field());
    make().click();
    expect(wants(), '「만들기」를 클릭해도 확인하던 방 그대로').toEqual([{ code: CODE }]);
    const f5 = new KeyboardEvent('keydown', { key: 'F5', code: 'F5', bubbles: true, cancelable: true });
    window.dispatchEvent(f5);
    expect(f5.defaultPrevented).toBe(false);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(room.view()).toBeNull();
    await b.entered[0]!.answer(NO_ROOM);
    expect(m.screen(), '늦게 온 답').toBe('main');
  });

  it('답이 금방 오면 확인하는 모습을 보이지 않고, 늦으면 칸의 막대와 「뒤로」만 남은 안내 줄로 알린다', async () => {
    const busy = (): boolean => field().classList.contains('is-busy');
    await press('482931');
    expect(busy()).toBe(false);
    await entered[0]!.answer(NO_ROOM);
    await new Promise((r) => setTimeout(r, 260));
    expect(busy()).toBe(false);
    await press('482913');
    await expect.poll(busy).toBe(true);
    expect(field().getAttribute('aria-busy')).toBe('true');
    expect(m.prompts()).toBe('Esc뒤로');
    await entered[1]!.answer(NO_ROOM);
    expect(busy()).toBe(false);
    expect(field().getAttribute('aria-busy')).toBe('false');
    expect(m.prompts()).toContain('다시 입력');
  });

  it('없는 코드: 친 숫자를 남기고 까닭 한 줄. 다음 숫자는 새 코드로, ⌫는 끝 숫자부터', async () => {
    await press('482931');
    await entered[0]!.answer(NO_ROOM);
    expect(m.screen()).toBe('friends');
    expect(note()).toBe('방을 찾을 수 없습니다. 코드가 틀렸거나 이미 닫힌 방입니다.');
    expect(digits()).toBe('482931');
    expect(m.focused()).toBe(field());
    expect(m.prompts()).toBe('↑↓항목0–9다시 입력⌫지우기Esc뒤로'.replace('⌫', navigator.platform.startsWith('Mac') ? 'delete' : 'Backspace'));
    expect(room.view(), '주소에 없는 방의 코드를 남기지 않는다').toBeNull();
    plateFits();

    await press('{Backspace}3');
    expect(wants().at(-1)).toEqual({ code: '482933' });
    await entered[1]!.answer(NO_ROOM);
    await press('5');
    expect(digits()).toBe('5');
    expect(note()).toBe('');
  });

  it('덜 친 채 Enter나 클릭이면 남은 일을 말한다. 하나도 안 쳤으면 설명 줄이 이미 말한다', async () => {
    await press('{ArrowDown}{Enter}');
    expect(note()).toBe('');
    await press('482{Enter}');
    expect(note()).toBe('6자리를 모두 입력해 주세요.');
    expect(entered).toHaveLength(0);
    await press('9');
    expect(note()).toBe('');
    await userEvent.click(field());
    expect(note()).toBe('6자리를 모두 입력해 주세요.');
    await press('{ArrowUp}');
    expect(m.focused()).toBe(make());
    expect(note(), '「방 만들기」로 옮기면 코드 이야기는 거둔다').toBe('');
  });

  it.each(['https://all-out-gt.vercel.app/?room=482913', '482 913', '초대 코드 482913로 들어와'])('붙여 넣은 「%s」로 바로 들어간다', async (text) => {
    await press('12');
    expect(paste(text).defaultPrevented).toBe(true);
    expect(digits()).toBe(CODE);
    expect(m.focused()).toBe(field());
    expect(wants()).toEqual([{ code: CODE }]);
  });

  it('코드가 없는 글을 붙여 넣으면 여섯 자리를 달라고 한다. 친 숫자는 그대로, 없는 코드였으면 비운다', async () => {
    await press('482');
    paste('안녕');
    expect(note()).toBe('6자리를 모두 입력해 주세요.');
    expect(digits()).toBe('482');
    await press('931');
    await entered[0]!.answer(NO_ROOM);
    paste('안녕');
    expect(note()).toBe('6자리를 모두 입력해 주세요.');
    expect(digits()).toBe('');
  });

  it('화면을 떠나면 붙여 넣기를 듣지 않는다', async () => {
    await press('{Escape}');
    paste('482913');
    expect(room.view()).toBeNull();
    expect(entered).toHaveLength(0);
  });

  it('들어갈 수 없는 까닭이면 그 까닭 화면으로 바뀐다', async () => {
    await press('482913');
    await entered[0]!.answer({ ok: true, value: { code: CODE, url: 'wss://room.test', ticket: 't' } });
    b.socket.shut(CLOSE.full);
    expect(m.screen()).toBe('friends');
    expect(told()[0]).toBe('방이 가득 찼습니다');
    expect(m.$('.mn-friends__code')).toBeNull();
    expect(m.focused()!.textContent).toBe('다시 시도');
    expect(m.prompts()).toBe('Enter선택Esc메뉴로');
    plateFits();
  });

  it('이 화면을 보는 동안 다른 탭에서 로그아웃했으면 계정 카드를 거쳐 그 방으로', async () => {
    b.otherTab(null);
    await press('482913');
    b.looked[0]!(HERE);
    await expect.poll(() => m.screen()).toBe('account');
    expect(b.reason()).toBe('민수_02 님의 방은 로그인하면 들어갈 수 있습니다');
    await b.logIn();
    expect(m.screen(), '방에 설 때까지 이 화면').toBe('friends');
    expect(digits()).toBe(CODE);
    expect(wants()).toEqual([{ code: CODE }]);
    await b.stand();
    expect(m.screen()).toBe('room');
  });

  it('방에 선 뒤 차고에 가 있는 동안 끊겼다 이어져도 차고에 있다: 떠난 이 화면은 더 듣지 않는다', async () => {
    await press('482913');
    await b.stand();
    m.menu.go('garage');
    b.socket.shut();
    await b.clock.pass(1500);
    await b.stand();
    expect(m.screen()).toBe('garage');
  });
});

describe('초대 링크로 들어가는 중', () => {
  const openLink = (): void => {
    b.account.set(ME);
    room.enter(CODE);
    m.menu.show('room');
  };

  it('코드 칸에 그 코드가 있고 막대가 오간다. 방에 서면 대기실로', async () => {
    openLink();
    expect(m.screen()).toBe('friends');
    expect(digits()).toBe(CODE);
    expect(m.prompts()).toBe('Esc뒤로');
    expect(field().classList.contains('is-busy')).toBe(true);
    await b.stand();
    expect(m.screen()).toBe('room');
  });

  it('흰 판은 지금 일하는 코드 칸에(코드를 직접 쳤을 때와 같다)', async () => {
    openLink();
    expect(m.focused()).toBe(field());
    plateFits();
  });

  it('닫힌 방이면 치지도 않은 코드가 틀렸다고 하지 않고 까닭을 보인다', async () => {
    openLink();
    await entered[0]!.answer(NO_ROOM);
    expect(told()[0]).toBe('방을 찾을 수 없습니다');
    expect(m.$('.mn-friends__code')).toBeNull();
    expect(m.focused()!.textContent).toBe('방 만들기');
  });

  it('서버에 닿지 않으면 두 번 만에 알린다', async () => {
    openLink();
    await entered[0]!.answer({ ok: false, error: 'offline' });
    await b.clock.pass(1500);
    await entered[1]!.answer({ ok: false, error: 'offline' });
    expect(told()[0]).toBe('서버에 연결할 수 없습니다');
  });
});

describe('끝난 까닭', () => {
  it.each([['내보내진 직후 새 방을 만들지', CLOSE.kicked], ['다른 창에 내준 방을 도로 빼앗지', CLOSE.replaced]])('방금 저절로 바뀐 화면은 누르던 키를 듣지 않는다: %s 않게', async (_, code) => {
    enter();
    await press('482913');
    await b.stand();
    b.socket.shut(code);
    await press(' {Enter}');
    m.focused()!.click();
    expect(entered).toHaveLength(1);
    b.later();
    await press(' ');
    expect(entered).toHaveLength(2);
  });

  it('내보내졌으면 까닭과 「방 만들기」. 누르면 만드는 동안 이 화면에 있다가 새 방으로', async () => {
    await closed(CLOSE.kicked);
    expect(told()).toEqual(['방장이 나를 방에서 내보냈습니다', '이 방에는 다시 들어갈 수 없습니다.']);
    expect(m.focused()!.textContent).toBe('방 만들기');
    await press('{Enter}');
    expect(m.focused()!.classList.contains('is-busy')).toBe(true);
    expect(m.prompts()).toBe('Esc메뉴로');
    await press('{Enter}');
    expect(wants()).toEqual([{ code: CODE }, { create: true }]);
    await b.stand();
    expect(m.screen()).toBe('room');
  });

  it('손님이 닫힌 방의 링크로 왔다: 까닭 → 「방 만들기」 → 계정 카드', async () => {
    b.guest();
    room.enter(CODE);
    m.menu.show('room');
    b.looked[0]!(GONE);
    await expect.poll(() => told()[0]).toBe('방을 찾을 수 없습니다');
    expect(m.$('.mn-friends__code')).toBeNull();
    b.later();
    await press('{Enter}');
    expect(m.screen()).toBe('account');
  });

  it('「다시 시도」는 답이 금방 같게 와도 확인하는 모습을 잠깐 보인 뒤 다시 누를 수 있다', async () => {
    await closed(CLOSE.full);
    const go = m.focused()!;
    const full = async (): Promise<void> => {
      await entered.at(-1)!.answer({ ok: true, value: { code: CODE, url: 'wss://room.test', ticket: 't' } });
      b.socket.shut(CLOSE.full);
    };
    await press('{Enter}');
    await full();
    expect(go.classList.contains('is-busy')).toBe(true);
    await press('{Enter}');
    expect(entered).toHaveLength(2);
    await expect.poll(() => go.classList.contains('is-busy')).toBe(false);
    expect(m.focused(), '화면을 다시 짓지 않았다').toBe(go);
    expect(m.prompts()).toBe('Enter선택Esc메뉴로');
    await press('{Enter}');
    expect(entered).toHaveLength(3);
    // 이번에는 까닭이 다르다
    await entered[2]!.answer(NO_ROOM);
    await expect.poll(() => told()[0]).toBe('방을 찾을 수 없습니다');
    plateFits();
  });

  it('서버에 닿지 않으면 두 번 만에 알리고, 뒤에서 계속 잇다가 되면 방으로 간다', async () => {
    enter();
    await press('482913');
    await entered[0]!.answer({ ok: false, error: 'offline' });
    expect(m.$('.mn-friends__code'), '한 번 실패로는 바꾸지 않는다').not.toBeNull();
    await b.clock.pass(1500);
    await entered[1]!.answer({ ok: false, error: 'offline' });
    expect(told()[0]).toBe('서버에 연결할 수 없습니다');
    const go = m.focused();
    await b.clock.pass(3000);
    expect(entered).toHaveLength(3);
    expect(m.focused()).toBe(go);
    await b.stand();
    expect(m.screen()).toBe('room');
  });

  it('있던 방에서 로그아웃됐으면 「로그인」: 손님이면 계정 카드(Esc면 이 까닭으로), 이미 로그인했으면 바로 그 방', async () => {
    await closed(CLOSE.replaced);
    expect(m.focused()!.textContent).toBe('여기서 계속');
    await press('{Enter}');
    await b.stand();
    b.otherTab(null);
    expect(told()).toEqual(['로그아웃되어 방에서 나왔습니다', '다시 로그인하면 이 방으로 돌아옵니다.']);
    b.later();
    await press('{Enter}');
    expect(m.screen()).toBe('account');
    await press('{Escape}');
    expect(told()[0]).toBe('로그아웃되어 방에서 나왔습니다');
    b.otherTab(ME);
    b.later();
    await press('{Enter}');
    expect(b.why()).toBe('entering');
    await b.stand();
    expect(m.screen()).toBe('room');
  });

  it('계정이 바뀌어 나왔으면 「다시 들어가기」가 바뀐 계정으로 그 방에 다시 들어간다', async () => {
    enter();
    await press('482913');
    await b.stand();
    b.otherTab({ id: 8, nickname: '민수_02' });
    expect(b.why()).toBe('account');
    expect(m.focused()!.textContent).toBe('다시 들어가기');
    b.later();
    await press('{Enter}');
    expect(entered).toHaveLength(2);
    await b.stand();
    expect(m.screen()).toBe('room');
  });

  it('새 버전이면 게임에 다시 열어 달라고 한다', async () => {
    await closed(CLOSE.version);
    expect(m.focused()!.textContent).toBe('새로 고침');
    await press('{Enter}');
    expect(m.calls.reload).toBe(1);
  });

  it('오늘 몫이 다 찼으면 「메뉴로」', async () => {
    await closed(CLOSE.budget);
    await press('{Enter}');
    expect(m.screen()).toBe('main');
    expect(room.view()).toBeNull();
  });
});

it.each<[string, () => Promise<void>]>([
  ['코드를 확인하는 중에', async () => (enter(), press('482913'))],
  ['「다시 시도」의 답을 보이기 전에', async () => {
    await closed(CLOSE.full);
    await press('{Enter}');
    await entered.at(-1)!.answer({ ok: true, value: { code: CODE, url: 'wss://room.test', ticket: 't' } });
    b.socket.shut(CLOSE.full);
  }],
])('%s 떠났으면 늦은 타이머가 다음 화면을 건드리지 않는다', async (_, until) => {
  await until();
  await press('{Escape}');
  expect(m.screen()).toBe('main');
  const now = (): unknown[] => [m.$('.mn-screen'), m.prompts()];
  const was = now();
  await new Promise((r) => setTimeout(r, 700));
  expect(now()).toEqual(was);
  expect(m.$('.mn-screen')).toBe(was[0]);
});

describe('배치', () => {
  const { innerWidth, innerHeight } = window;
  afterAll(() => page.viewport(innerWidth, innerHeight));
  const box = (sel: string): DOMRect => m.$(sel)!.getBoundingClientRect();

  it.each([
    [1920, 1080],
    [1280, 720],
    [1024, 768],
  ] as const)('%i×%i: 까닭 줄까지 떠도 조작 안내 줄에 닿지 않고 왼쪽 단 안에 있다', async (w, h) => {
    await page.viewport(w, h);
    enter();
    await press('482931');
    await entered[0]!.answer(NO_ROOM);
    plateFits();
    await document.fonts.ready;
    expect(box('.mn-friends__note').bottom).toBeLessThan(box('.mn-bar').top);
    expect(box('.mn-head').bottom).toBeLessThan(box('.mn-friends').top);
    for (const el of m.$$('.mn-friends *')) expect(el.getBoundingClientRect().right, el.className).toBeLessThanOrEqual(box('.mn-friends').right + 0.5);
  });

  it('좁은 창에서는 까닭의 설명이 문장마다 한 줄이다: 한 줄로 이으면 배경의 관중 위로 나간다', async () => {
    /** 설명이 놓인 줄 수. */
    const lines = (): number => new Set(m.$$('.mn-friends__more span').map((el) => Math.round(el.getBoundingClientRect().top))).size;
    await page.viewport(1024, 768);
    enter();
    await press('482913');
    await entered[0]!.answer({ ok: false, error: 'offline' });
    await b.clock.pass(1500);
    await entered[1]!.answer({ ok: false, error: 'offline' });
    await document.fonts.ready;
    expect(told()).toEqual(['서버에 연결할 수 없습니다', '잠시 뒤 다시 시도해 주세요.', '혼자 하는 레이스는 지금도 할 수 있습니다.']);
    expect(lines()).toBe(2);
    await page.viewport(1280, 720);
    expect(lines()).toBe(1);
  });
});
