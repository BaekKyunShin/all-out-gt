import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACCOUNT_KEY, AccountState } from '../../../online/account';
import type { ApiResult } from '../../../online/api';
import type { AccountAnswer, Board, NickAnswer } from '../../../online/types';
import type { StorageChange, StorageEventSource } from '../../../save/store';
import { MemStorage } from '../../../save/storageTestKit';
import '../../styles/fonts';
import { ACCOUNT_TEXT } from '../../online/accountModel';
import type { MenuOnline } from '../types';
import { mount, press, type Mounted } from './screenTestKit';

/** 한 번 부른 것: 받은 값과, 그 답을 손으로 정하는 함수(날아가는 동안을 흉내 낸다). */
interface Call<T> {
  args: string[];
  answer(r: ApiResult<T>): void;
}

/** 가짜 API: 설정 화면이 쓰는 로그아웃과, 설정에서 여는 계정 화면이 쓰는 넷. 부른 것을 차례로 쌓고 시험이 answer로 답한다. */
class FakeApi {
  readonly logouts: Call<null>[] = [];
  readonly logins: Call<AccountAnswer>[] = [];
  readonly deletes: Call<null>[] = [];

  logout = (): Promise<ApiResult<null>> => new Promise((res) => this.logouts.push({ args: [], answer: res }));
  login = (nickname: string, password: string): Promise<ApiResult<AccountAnswer>> => new Promise((res) => this.logins.push({ args: [nickname, password], answer: res }));
  deleteAccount = (password: string): Promise<ApiResult<null>> => new Promise((res) => this.deletes.push({ args: [password], answer: res }));
  nickname = (): Promise<ApiResult<NickAnswer>> => new Promise(() => {});
  signup = (): Promise<ApiResult<AccountAnswer>> => new Promise(() => {});
  board = (): Promise<ApiResult<Board>> => new Promise(() => {});
}

const NICK = '달리는거북이';
/** 다른 탭에서 로그인하는 다른 계정(signIn의 계정과 번호도 다르다). */
const KIM: AccountAnswer = { id: 2, nickname: '김GT' };
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** 마이크로태스크(답을 받은 뒤의 then · 포커스를 따라가는 관찰자)가 돌 때까지. */
const settle = (): Promise<void> => sleep(0);

let m: Mounted;
let api: FakeApi;
let account: AccountState;
/** 다른 탭에서 로그인(계정)·로그아웃(undefined)한 것처럼 저장소를 바꾸고 storage 이벤트를 보낸다. */
let otherTab: (signedIn: AccountAnswer | undefined) => void;
/** 지금 살아 있는 계정 구독 수(화면이 치워질 때 끊는지). */
let live: number;

beforeEach(() => {
  m = mount();
  api = new FakeApi();
  const storage = new MemStorage();
  const listeners = new Set<(e: StorageChange) => void>();
  const win: StorageEventSource = {
    addEventListener: (_t, fn) => void listeners.add(fn),
    removeEventListener: (_t, fn) => void listeners.delete(fn),
  };
  account = new AccountState(storage);
  account.listen(win);
  otherTab = (signedIn) => {
    if (signedIn) storage.setItem(ACCOUNT_KEY, JSON.stringify(signedIn));
    else storage.removeItem(ACCOUNT_KEY);
    for (const fn of listeners) fn({ key: ACCOUNT_KEY });
  };
  live = 0;
  const a = account;
  const tracked: MenuOnline['account'] = {
    get nickname() {
      return a.nickname;
    },
    get id() {
      return a.id;
    },
    get lastNickname() {
      return a.lastNickname;
    },
    set: (n) => a.set(n),
    clear: (o) => a.clear(o),
    stamp: () => a.stamp(),
    clearIf: (s) => a.clearIf(s),
    subscribe(fn) {
      live++;
      const off = a.subscribe(fn);
      return () => {
        live--;
        off();
      };
    },
  };
  m.online = { api, account: tracked, loggedIn: () => {}, accountDeleted: () => {}, resultShown: () => false, onResult: () => () => {}, challengeCourse: () => undefined, onUploaded: () => () => {}, rival: { choose: () => {}, view: () => undefined, subscribe: () => () => {} } };
});
afterEach(() => m.dispose());

const row = (): HTMLElement => m.$('.ol-acrow')!;
const btn = (name: 'login' | 'logout' | 'remove'): HTMLButtonElement =>
  m.$$<HTMLButtonElement>('.ol-acrow__btn').find((b) => b.textContent === { login: '로그인', logout: '로그아웃', remove: '계정 지우기' }[name])!;
const visibleButtons = (): string[] => m.$$<HTMLButtonElement>('.ol-acrow__btn').filter((b) => !b.hidden).map((b) => b.textContent ?? '');
/** 설명 칸 머리(이름표 · 값)와 보이는 설명 칸의 글자. */
const head = (): string => m.$('.mn-set__dhead')!.textContent ?? '';
const shown = (): HTMLElement => {
  const on = m.$$('.mn-set__view.is-on');
  expect(on).toHaveLength(1);
  return on[0]!;
};
const summary = (): string => shown().textContent ?? '';
/** 설정을 열고 계정 줄로 내려간다(그래픽 품질 · 주행 보조 · 소리 크기 · 계정). */
async function openAtAccount(): Promise<void> {
  m.menu.show('settings');
  await press('{ArrowDown}{ArrowDown}{ArrowDown}');
}
/** 이 기기에서 NICK(1번 계정)으로 로그인한 상태. */
const signIn = (): void => account.set({ id: 1, nickname: NICK });

describe('설정 — 「계정」 줄이 있는가', () => {
  it('온라인 기록판이 없으면(시험·옛 경로) 줄도 설명 칸도 없다', () => {
    m.online = undefined;
    m.menu.show('settings');
    expect(m.$('.ol-acrow')).toBeNull();
    expect(m.$('#mn-set-account')).toBeNull();
    expect(m.texts('.mn-set__name')).toEqual(['그래픽 품질', '주행 보조', '소리 크기']);
  });

  it('있으면 줄 목록 맨 아래(헤어라인 아래)에 「계정」 줄, 설명은 다른 줄과 같은 설명 칸에 겹친다', () => {
    m.menu.show('settings');
    expect(m.texts('.mn-set__name')).toEqual(['그래픽 품질', '주행 보조', '소리 크기', '계정']);
    expect(m.$('.mn-set__list')!.lastElementChild).toBe(row());
    expect(m.$('#mn-set-account')!.parentElement).toBe(m.$('.mn-set__views'));
    // 줄의 조작부가 그 설명 칸으로 이어진다(다른 줄의 세그먼트와 같이)
    expect(row().querySelector('[role="group"]')!.getAttribute('aria-describedby')).toBe('mn-set-account');
    // 처음 포커스는 그대로 첫 줄(그래픽 품질의 지금 값)
    expect(head()).toBe('그래픽 품질 · 높음');
    expect(m.focused()?.textContent).toBe('높음');
  });
});

describe('설정 — 로그인 전 「계정」 줄', () => {
  it('「로그인」 단추 하나 · 포커스하면 설명 칸이 계정으로 바뀌고 안내 줄은 ↑↓ 항목 · Enter 로그인 · Esc 뒤로', async () => {
    await openAtAccount();
    expect(visibleButtons()).toEqual(['로그인']);
    expect(m.focused()).toBe(btn('login'));
    expect(head()).toBe('계정 · 로그인 전');
    expect(summary()).toBe('로그인하면 기록이 남고, 어느 PC에서나 볼 수 있습니다.');
    expect(m.texts('.mn-set__row.is-active .mn-set__name')).toEqual(['계정']);
    expect(m.prompts()).toBe('↑↓항목Enter로그인Esc뒤로');
    // 다른 줄로 돌아가면 그 줄의 설명 · 안내 줄
    await press('{ArrowUp}');
    expect(head()).toBe('소리 크기 · 보통');
    expect(m.prompts()).toBe('↑↓항목←→값 바꾸기Esc뒤로');
  });

  it('Enter → 계정 화면(로그인 — 처음이면 계정 만들기 탭), Esc로 돌아오면 포커스가 「로그인」', async () => {
    await openAtAccount();
    await press('{Enter}');
    expect(m.screen()).toBe('account');
    expect(m.$('.ol-card')!.dataset.mode).toBe('signup');
    await press('{Escape}');
    expect(m.screen()).toBe('settings');
    await settle();
    expect(m.focused()).toBe(btn('login'));
    expect(head()).toBe('계정 · 로그인 전');
    expect(m.prompts()).toBe('↑↓항목Enter로그인Esc뒤로');
  });

  it('계정 화면에서 로그인하고 돌아오면 줄은 닉네임 · 로그아웃 · 계정 지우기, 포커스는 「로그아웃」(숨은 「로그인」 대신 같은 줄)', async () => {
    // 이 기기에서 로그인한 적이 있다: 로그인 탭 + 닉네임 미리 채움 + 비밀번호 칸
    signIn();
    account.clear();
    await openAtAccount();
    await press('{Enter}');
    expect(m.$('.ol-card')!.dataset.mode).toBe('login');
    await press('racing-test-pw{Enter}');
    expect(api.logins.map((c) => c.args)).toEqual([[NICK, 'racing-test-pw']]);
    api.logins[0]!.answer({ ok: true, value: { id: 1, nickname: NICK } });
    await settle();
    expect(m.screen()).toBe('settings');
    await settle();
    expect(visibleButtons()).toEqual(['로그아웃', '계정 지우기']);
    expect(m.$('.ol-acrow__nick')!.textContent).toBe(NICK);
    expect(m.focused()).toBe(btn('logout'));
    expect(head()).toBe(`계정 · ${NICK}`);
    expect(m.prompts()).toBe('↑↓항목←→이동Enter로그아웃Esc뒤로');
  });
});

describe('설정 — 로그인한 「계정」 줄', () => {
  beforeEach(() => signIn());

  it('닉네임 · 로그아웃 · 계정 지우기 — 아래로 내려오면 「로그아웃」(받는 칸), ←→로 「계정 지우기」', async () => {
    await openAtAccount();
    expect(m.$('.ol-acrow__nick')!.textContent).toBe(NICK);
    expect(visibleButtons()).toEqual(['로그아웃', '계정 지우기']);
    expect(m.focused()).toBe(btn('logout'));
    expect(head()).toBe(`계정 · ${NICK}`);
    expect(summary()).toBe('기록은 이 계정에 남아 어느 PC에서나 볼 수 있습니다.');
    expect(m.prompts()).toBe('↑↓항목←→이동Enter로그아웃Esc뒤로');
    await press('{ArrowRight}');
    expect(m.focused()).toBe(btn('remove'));
    expect(m.prompts()).toBe('↑↓항목←→이동Enter계정 지우기Esc뒤로');
    await press('{ArrowLeft}');
    expect(m.focused()).toBe(btn('logout'));
  });

  it('계정 지우기 → 계정 화면(지우기), Esc로 돌아오면 포커스가 「계정 지우기」', async () => {
    await openAtAccount();
    await press('{ArrowRight}{Enter}');
    expect(m.screen()).toBe('account');
    expect(m.$('.ol-card')!.dataset.mode).toBe('delete');
    await press('{Escape}');
    expect(m.screen()).toBe('settings');
    await settle();
    expect(m.focused()).toBe(btn('remove'));
    expect(m.prompts()).toBe('↑↓항목←→이동Enter계정 지우기Esc뒤로');
  });

  it('계정을 지우고 돌아오면 로그인 전 줄 · 포커스는 「로그인」(마지막 닉네임도 잊었다)', async () => {
    await openAtAccount();
    await press('{ArrowRight}{Enter}');
    await press('racing-test-pw{Enter}');
    expect(api.deletes.map((c) => c.args)).toEqual([['racing-test-pw']]);
    api.deletes[0]!.answer({ ok: true, value: null });
    await settle();
    expect(m.screen()).toBe('settings');
    await settle();
    expect(account.nickname).toBeUndefined();
    expect(account.lastNickname).toBeUndefined();
    expect(visibleButtons()).toEqual(['로그인']);
    expect(m.focused()).toBe(btn('login'));
    expect(head()).toBe('계정 · 로그인 전');
  });
});

describe('설정 — 로그아웃은 두 번 누르기', () => {
  beforeEach(() => signIn());

  it('한 번 누르면 확인 상태(빨간 띠 · 확인 문장 · Enter 로그아웃 ↑↓ 취소) — 아직 보내지 않는다', async () => {
    await openAtAccount();
    await press('{Enter}');
    expect(api.logouts).toHaveLength(0);
    expect(btn('logout').classList.contains('is-armed')).toBe(true);
    expect(row().dataset.state).toBe('armed');
    expect(summary()).toBe('다시 로그인하려면 비밀번호가 필요합니다. 한 번 더 누르면 로그아웃합니다.');
    expect(head()).toBe(`계정 · ${NICK}`);
    expect(m.prompts()).toBe('Enter로그아웃↑↓취소Esc뒤로');
    expect(m.screen()).toBe('settings');
  });

  it('↑↓로 벗어나면 취소(돌아와서 한 번 눌러도 다시 확인부터) — ←→로 옆 단추에 가도 취소', async () => {
    await openAtAccount();
    await press('{Enter}');
    await press('{ArrowUp}');
    expect(btn('logout').classList.contains('is-armed')).toBe(false);
    expect(head()).toBe('소리 크기 · 보통');
    expect(m.prompts()).toBe('↑↓항목←→값 바꾸기Esc뒤로');
    await press('{ArrowDown}');
    expect(m.focused()).toBe(btn('logout'));
    expect(summary()).toBe('기록은 이 계정에 남아 어느 PC에서나 볼 수 있습니다.');
    await press('{Enter}');
    expect(api.logouts).toHaveLength(0);
    await press('{ArrowRight}');
    expect(btn('logout').classList.contains('is-armed')).toBe(false);
    await press('{ArrowLeft}{Enter}');
    expect(api.logouts).toHaveLength(0);
    expect(btn('logout').classList.contains('is-armed')).toBe(true);
  });

  it('두 번 누르면 로그아웃을 한 번 보내고(보내는 동안 다시 눌러도 그대로), 성공하면 로그인 전 · 포커스는 「로그인」 · 마지막 닉네임은 남는다', async () => {
    await openAtAccount();
    await press('{Enter}{Enter}');
    expect(api.logouts).toHaveLength(1);
    expect(btn('logout').classList.contains('is-busy')).toBe(true);
    expect(btn('logout').getAttribute('aria-busy')).toBe('true');
    expect(summary()).toBe(ACCOUNT_TEXT.loggingOut);
    // 보내는 중: Enter가 아무 일도 하지 않으니 안내 줄에서 뺀다
    expect(m.prompts()).toBe('↑↓항목←→이동Esc뒤로');
    await press('{Enter}');
    await press(' ');
    expect(api.logouts).toHaveLength(1);
    // 계정 지우기도 열지 않는다(곧 로그아웃된다)
    await press('{ArrowRight}{Enter}');
    expect(m.screen()).toBe('settings');
    await press('{ArrowLeft}');
    api.logouts[0]!.answer({ ok: true, value: null });
    await settle();
    expect(account.nickname).toBeUndefined();
    expect(account.lastNickname).toBe(NICK);
    expect(visibleButtons()).toEqual(['로그인']);
    expect(m.focused()).toBe(btn('login'));
    expect(head()).toBe('계정 · 로그인 전');
    expect(m.prompts()).toBe('↑↓항목Enter로그인Esc뒤로');
    expect(btn('logout').classList.contains('is-busy')).toBe(false);
  });

  it('로그아웃 단추를 마우스로 두 번 눌러도 같다', async () => {
    await openAtAccount();
    btn('logout').click();
    expect(api.logouts).toHaveLength(0);
    btn('logout').click();
    expect(api.logouts).toHaveLength(1);
  });
});

describe('설정 — 로그아웃 실패', () => {
  beforeEach(() => signIn());

  /** 두 번 눌러 보내고 그 답을 준다. */
  async function logoutWith(r: ApiResult<null>): Promise<void> {
    await openAtAccount();
    await press('{Enter}{Enter}');
    api.logouts.at(-1)!.answer(r);
    await settle();
  }

  it('인터넷이 안 되면 로그인 그대로 + 설명 칸에 한 줄(주의 색) — 확인 상태로 남아 Enter 한 번에 다시 보낸다', async () => {
    await logoutWith({ ok: false, error: 'offline' });
    expect(account.nickname).toBe(NICK);
    expect(visibleButtons()).toEqual(['로그아웃', '계정 지우기']);
    expect(m.focused()).toBe(btn('logout'));
    expect(summary()).toBe(ACCOUNT_TEXT.logoutOffline);
    expect(m.$('.ol-acrow__detail')!.classList.contains('is-bad')).toBe(true);
    expect(btn('logout').classList.contains('is-busy')).toBe(false);
    expect(btn('logout').classList.contains('is-armed')).toBe(true);
    expect(m.prompts()).toBe('Enter로그아웃↑↓취소Esc뒤로');
    await press('{Enter}');
    expect(api.logouts).toHaveLength(2);
    // 다시 보내면 그 한 줄은 걷힌다
    expect(summary()).not.toBe(ACCOUNT_TEXT.logoutOffline);
    expect(m.$('.ol-acrow__detail')!.classList.contains('is-bad')).toBe(false);
    api.logouts[1]!.answer({ ok: true, value: null });
    await settle();
    expect(account.nickname).toBeUndefined();
  });

  it('서버 오류 · 횟수 제한도 로그인 그대로 + 「잠시 뒤」 한 줄, 단추를 떠나면 걷힌다', async () => {
    await logoutWith({ ok: false, error: 'server' });
    expect(account.nickname).toBe(NICK);
    expect(summary()).toBe(ACCOUNT_TEXT.logoutServer);
    await press('{ArrowUp}{ArrowDown}');
    expect(m.focused()).toBe(btn('logout'));
    expect(summary()).toBe('기록은 이 계정에 남아 어느 PC에서나 볼 수 있습니다.');
    expect(m.$('.ol-acrow__detail')!.classList.contains('is-bad')).toBe(false);
    await press('{Enter}{Enter}');
    api.logouts.at(-1)!.answer({ ok: false, error: 'limited', retryAfterSec: 60 });
    await settle();
    expect(account.nickname).toBe(NICK);
    expect(summary()).toBe(ACCOUNT_TEXT.logoutServer);
  });

  it('auth(서버에서 이미 풀림)면 성공처럼 로그인 전으로', async () => {
    await logoutWith({ ok: false, error: 'auth' });
    expect(account.nickname).toBeUndefined();
    expect(account.lastNickname).toBe(NICK);
    expect(visibleButtons()).toEqual(['로그인']);
    expect(m.focused()).toBe(btn('login'));
  });

  it('보내는 동안 화면을 떠나면: 늦은 성공은 계정 상태에만, 늦은 실패는 버린다(화면·메뉴는 그대로)', async () => {
    await openAtAccount();
    await press('{Enter}{Enter}{Escape}');
    expect(m.screen()).toBe('main');
    api.logouts[0]!.answer({ ok: false, error: 'offline' });
    await settle();
    expect(account.nickname).toBe(NICK);
    expect(m.screen()).toBe('main');
    m.menu.show('settings');
    await press('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}{Enter}{Escape}');
    api.logouts[1]!.answer({ ok: true, value: null });
    await settle();
    expect(account.nickname).toBeUndefined();
    expect(m.screen()).toBe('main');
  });
});

describe('설정 — 다른 탭의 로그인·로그아웃', () => {
  it('줄이 따라 바뀌고, 포커스한 단추가 숨으면 같은 줄의 보이는 단추로', async () => {
    await openAtAccount();
    expect(m.focused()).toBe(btn('login'));
    otherTab(KIM);
    await settle();
    expect(visibleButtons()).toEqual(['로그아웃', '계정 지우기']);
    expect(m.$('.ol-acrow__nick')!.textContent).toBe('김GT');
    expect(m.focused()).toBe(btn('logout'));
    expect(head()).toBe('계정 · 김GT');
    expect(m.prompts()).toBe('↑↓항목←→이동Enter로그아웃Esc뒤로');
    await press('{ArrowRight}');
    otherTab(undefined);
    await settle();
    expect(visibleButtons()).toEqual(['로그인']);
    expect(m.focused()).toBe(btn('login'));
    expect(head()).toBe('계정 · 로그인 전');
    expect(m.prompts()).toBe('↑↓항목Enter로그인Esc뒤로');
  });

  it('로그아웃 확인 중에 다른 탭에서 로그아웃하면 확인 상태도 걷힌다', async () => {
    signIn();
    await openAtAccount();
    await press('{Enter}');
    otherTab(undefined);
    await settle();
    expect(row().dataset.state).toBe('guest');
    expect(btn('logout').classList.contains('is-armed')).toBe(false);
    // 이 탭의 로그인 단추를 눌러도 로그아웃을 보내지 않는다
    await press('{Enter}');
    expect(api.logouts).toHaveLength(0);
    expect(m.screen()).toBe('account');
  });

  it('로그아웃을 보낸 사이 다른 탭이 로그인해도 성공 답이면 로그인 전으로(우리 답이 같은 쿠키 저장소의 열쇠 — 그 탭이 받은 것도 — 를 지웠다)', async () => {
    signIn();
    await openAtAccount();
    await press('{Enter}{Enter}');
    expect(api.logouts).toHaveLength(1);
    otherTab(KIM);
    await settle();
    expect(m.$('.ol-acrow__nick')!.textContent).toBe('김GT');
    api.logouts[0]!.answer({ ok: true, value: null });
    await settle();
    expect(account.nickname).toBeUndefined();
    expect(visibleButtons()).toEqual(['로그인']);
    expect(m.focused()).toBe(btn('login'));
    expect(head()).toBe('계정 · 로그인 전');
  });

  it('다른 줄에 포커스가 있으면 설명 칸은 그대로, 줄만 바뀐다', async () => {
    m.menu.show('settings');
    otherTab(KIM);
    await settle();
    expect(head()).toBe('그래픽 품질 · 높음');
    expect(m.focused()?.textContent).toBe('높음');
    expect(m.$('.ol-acrow__nick')!.textContent).toBe('김GT');
  });

  it('계정 화면에 다녀오는 것은 설정에서 나간 것이 아니다(바꾼 품질을 적용하려고 페이지를 다시 열지 않는다 — 로그인하던 사람이 끊긴다)', async () => {
    m.menu.show('settings');
    m.menu.openAccount({ kind: 'login' });
    expect(m.screen()).toBe('account');
    await press('{Escape}');
    expect(m.screen()).toBe('settings');
    expect(m.calls.leftSettings).toEqual([]);
  });

  it('화면이 치워지면 구독을 끊는다', async () => {
    expect(live).toBe(0);
    // 로그인 상태를 듣지 않는 화면(차고)에서 연다 — 메인도 계정 줄 때문에 듣는다
    m.menu.show('garage');
    m.menu.go('settings');
    expect(live).toBe(1);
    await press('{Escape}');
    expect(m.screen()).toBe('garage');
    expect(live).toBe(0);
  });
});

describe('설정 — 「계정」 줄이 있어도 다른 줄은 그대로', () => {
  it('←→로 값을 바꾸면 저장되고, 설명 칸은 늘 같은 자리·같은 높이다(계정 줄 · 그 상태가 바뀌어도)', async () => {
    signIn();
    m.menu.show('settings');
    const box = (): string => {
      const detail = m.$('.mn-set__detail')!;
      return `${detail.offsetTop} ${detail.offsetHeight} ${m.$('.mn-set__sheet')!.offsetHeight}`;
    };
    const first = box();
    for (const key of ['{ArrowLeft}', '{ArrowDown}', '{ArrowRight}', '{ArrowDown}', '{ArrowDown}', '{Enter}', '{ArrowRight}', '{ArrowUp}', '{ArrowUp}']) {
      await press(key);
      expect(box(), key).toBe(first);
    }
    expect(m.save.data.settings.quality).toBe('medium');
    expect(m.save.data.settings.assists).toBe(1);
    expect(api.logouts).toHaveLength(0);
  });

  it('위아래는 끝에서 돈다: 계정 줄 ↓ → 그래픽 품질, 그래픽 품질 ↑ → 계정 줄', async () => {
    m.menu.show('settings');
    await press('{ArrowUp}');
    expect(m.focused()).toBe(btn('login'));
    await press('{ArrowDown}');
    expect(head()).toBe('그래픽 품질 · 높음');
  });
});
