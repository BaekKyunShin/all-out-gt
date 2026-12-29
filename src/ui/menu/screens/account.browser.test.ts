import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { ACCOUNT_KEY, AccountState } from '../../../online/account';
import type { ApiResult, BoardCourse, BoardQuery } from '../../../online/api';
import type { AccountAnswer, Board, NickAnswer } from '../../../online/types';
import type { StorageChange, StorageEventSource } from '../../../save/store';
import { MemStorage } from '../../../save/storageTestKit';
import '../../styles/fonts';
import { worstContrast } from '../../kit/plateTestKit';
import { ACCOUNT_TEXT, LOGIN_REASON, NICK_CHECK_DELAY_MS, NICK_TEXT } from '../../online/accountModel';
import { mount, press, type Mounted } from './screenTestKit';

/** 한 번 부른 것: 받은 값과, 그 답을 손으로 정하는 함수(날아가는 동안을 흉내 낸다). */
interface Call<T> {
  args: string[];
  answer(r: ApiResult<T>): void;
}

/**
 * 가짜 API(계정 화면이 쓰는 넷): 부른 것을 차례로 쌓는다. 닉네임 확인은 autoNick이 있으면 바로 답하고, 나머지는 시험이 answer로 답한다.
 */
class FakeApi {
  readonly nicks: Call<NickAnswer>[] = [];
  readonly signups: Call<AccountAnswer>[] = [];
  readonly logins: Call<AccountAnswer>[] = [];
  readonly deletes: Call<null>[] = [];
  autoNick: ((name: string) => ApiResult<NickAnswer>) | null = null;

  nickname = (name: string): Promise<ApiResult<NickAnswer>> =>
    new Promise((res) => {
      this.nicks.push({ args: [name], answer: res });
      if (this.autoNick) res(this.autoNick(name));
    });
  signup = (nickname: string, password: string): Promise<ApiResult<AccountAnswer>> => new Promise((res) => this.signups.push({ args: [nickname, password], answer: res }));
  login = (nickname: string, password: string): Promise<ApiResult<AccountAnswer>> => new Promise((res) => this.logins.push({ args: [nickname, password], answer: res }));
  deleteAccount = (password: string): Promise<ApiResult<null>> => new Promise((res) => this.deletes.push({ args: [password], answer: res }));
  /** 로그아웃(설정 화면의 계정 줄 — 계정 화면은 부르지 않는다). */
  logout = (): Promise<ApiResult<null>> => new Promise(() => {});
  /** 순위표(랭킹 화면 — 이 시험에서는 묻기만 하고 답하지 않는다). 물은 코스를 쌓는다. */
  readonly boards: BoardQuery[] = [];
  board = (q: BoardQuery): Promise<ApiResult<Board>> => {
    this.boards.push(q);
    return new Promise(() => {});
  };
}

const available: ApiResult<NickAnswer> = { ok: true, value: { available: true } };
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** 마이크로태스크(답을 받은 뒤의 then)가 돌 때까지. */
const settle = (): Promise<void> => sleep(0);

let m: Mounted;
let api: FakeApi;
let account: AccountState;
/** loggedIn이 불린 때의 로그인 닉네임(순서: account.set 뒤에 불려야 한다). */
let loggedIn: (string | undefined)[];
/** accountDeleted가 받은 계정 번호와 그때의 로그인 번호(순서: 로그인 상태를 지운 뒤에 불려야 한다). */
let deleted: [number, number | undefined][];

beforeEach(() => {
  m = mount();
  api = new FakeApi();
  account = new AccountState(new MemStorage());
  loggedIn = [];
  deleted = [];
  m.online = {
    api,
    account,
    loggedIn: () => loggedIn.push(account.nickname),
    accountDeleted: (id) => deleted.push([id, account.id]),
    resultShown: () => false,
    onResult: () => () => {},
    challengeCourse: () => undefined,
    onUploaded: () => () => {},
    rival: { choose: () => {}, view: () => undefined, subscribe: () => () => {} },
  };
});
afterEach(() => m.dispose());

const input = (field: 'nick' | 'password' | 'again'): HTMLInputElement => m.$<HTMLInputElement>(`.ol-field--${field} input`)!;
const hint = (field: 'nick' | 'password' | 'again'): string => m.$(`.ol-field--${field} .ol-hint`)!.textContent ?? '';
const status = (): string | undefined => m.$('.ol-field__status')!.dataset.s;
const error = (): string => {
  const el = m.$('.ol-card__error')!;
  return el.hidden ? '' : (el.textContent ?? '');
};
const submit = (): HTMLButtonElement => m.$<HTMLButtonElement>('.ol-card__submit')!;
const tab = (): string => m.$('.ol-card__seg .k-seg__opt.is-selected')?.textContent ?? '';
const active = (): Element | null => document.activeElement;

/** 메인에서 계정 화면을 연다(온 화면 = 메인). */
function openFromMain(kind: 'login' | 'delete' = 'login'): void {
  m.menu.show('main');
  m.menu.openAccount({ kind });
}

/**
 * 다른 탭을 흉내 낸다: 계정 상태를 같은 저장소를 듣는 것으로 갈아 끼우고, 돌려주는 함수가 그 저장소에 쓰고 storage 이벤트를 보낸다
 * (undefined면 로그아웃).
 */
function withOtherTab(): (signedIn: AccountAnswer | undefined) => void {
  const storage = new MemStorage();
  const listeners = new Set<(e: StorageChange) => void>();
  const win: StorageEventSource = {
    addEventListener: (_t, fn) => void listeners.add(fn),
    removeEventListener: (_t, fn) => void listeners.delete(fn),
  };
  account = new AccountState(storage);
  account.listen(win);
  m.online = { ...m.online!, account };
  return (signedIn) => {
    if (signedIn) storage.setItem(ACCOUNT_KEY, JSON.stringify(signedIn));
    else storage.removeItem(ACCOUNT_KEY);
    for (const fn of listeners) fn({ key: ACCOUNT_KEY });
  };
}

/** 이 기기에서 그 닉네임으로 로그인했다가 로그아웃한 상태. */
function loggedOutAs(nickname: string): void {
  account.set({ id: 1, nickname });
  account.clear();
}

describe('계정 화면 — 여는 길', () => {
  it('온라인 기록판이 없으면(시험·옛 경로) 계정 화면으로 가는 길이 없다', () => {
    m.online = undefined;
    openFromMain();
    expect(m.screen()).toBe('main');
  });

  it('로그인 전에는 계정 지우기를 열지 않는다', () => {
    openFromMain('delete');
    expect(m.screen()).toBe('main');
  });

  it('배경 카메라 구도는 그대로(계정 화면은 구도를 두지 않는다 — 게임의 stage가 모르는 화면이면 그대로 둔다)', () => {
    openFromMain();
    expect(m.screen()).toBe('account');
    expect(m.calls.stage.at(-1)).toBe('account');
    expect(m.calls.backToMenu).toBe(0);
  });
});

describe('계정 화면 — 처음 모습', () => {
  it('칸에서 칸으로 옮길 때 쳐 둔 글자의 색이 흰 판과 같은 프레임에 바뀐다', async () => {
    openFromMain();
    input('nick').value = '달리는거북이';
    input('password').value = 'abcd1234';
    input('nick').focus();
    expect(await worstContrast(input('nick'), input('password'), () => input('password').focus())).toBeGreaterThan(7);
  });

  it('이 기기에서 처음이면 계정 만들기 탭 · 닉네임 칸에 포커스 · 조작 안내 줄은 ↑↓ 항목 · Enter 다음 · Esc 닫기', () => {
    openFromMain();
    expect(m.$('.ol-card')!.dataset.mode).toBe('signup');
    expect(tab()).toBe('계정 만들기');
    expect(active()).toBe(input('nick'));
    expect(m.focused()).toBe(input('nick'));
    expect(m.prompts()).toBe('↑↓항목Enter다음Esc닫기');
  });

  it('이 기기에서 로그인한 적이 있으면(로그아웃 뒤에도) 로그인 탭 + 닉네임 미리 채움 + 비밀번호에 포커스', () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    expect(m.$('.ol-card')!.dataset.mode).toBe('login');
    expect(tab()).toBe('로그인');
    expect(input('nick').value).toBe('달리는거북이');
    expect(active()).toBe(input('password'));
    expect(submit().disabled).toBe(true);
  });

  it('세그먼트에 있을 때만 ←→ 「계정 만들기·로그인」, ←→로 탭이 바뀐다', async () => {
    openFromMain();
    await press('{ArrowUp}');
    expect(m.focused()).toBe(m.$('.ol-card__seg .k-seg__opt.is-selected'));
    expect(m.prompts()).toContain('←→계정 만들기·로그인');
    await press('{ArrowRight}');
    expect(tab()).toBe('로그인');
    expect(m.$('.ol-card')!.dataset.mode).toBe('login');
    await press('{ArrowDown}');
    expect(active()).toBe(input('nick'));
    expect(m.prompts()).not.toContain('←→');
  });
});

describe('계정 화면 — 닉네임 확인(계정 만들기)', () => {
  it('멈춘 뒤 400ms에 한 번 묻는다(치는 동안은 묻지 않는다) → 답이 칸 아래 한 줄로', async () => {
    openFromMain();
    await press('거북');
    await sleep(NICK_CHECK_DELAY_MS / 2);
    await press('이');
    await sleep(NICK_CHECK_DELAY_MS / 2);
    expect(api.nicks).toHaveLength(0);
    await expect.poll(() => api.nicks.length).toBe(1);
    expect(api.nicks[0]!.args).toEqual(['거북이']);
    expect(status()).toBe('checking');
    expect(hint('nick')).toBe(ACCOUNT_TEXT.nickRule);
    api.nicks[0]!.answer(available);
    await expect.poll(() => hint('nick')).toBe(ACCOUNT_TEXT.nickOk);
    await sleep(NICK_CHECK_DELAY_MS + 100);
    expect(api.nicks).toHaveLength(1);
  });

  it('규칙 위반은 서버에 묻지 않고 바로(브라우저가 먼저 본다)', async () => {
    openFromMain();
    await press('a');
    await expect.poll(() => hint('nick')).toBe(NICK_TEXT.short);
    expect(api.nicks).toHaveLength(0);
  });

  it('늦게 온 답(그사이 글자가 바뀜)은 버린다', async () => {
    openFromMain();
    await press('abcd');
    await expect.poll(() => api.nicks.length).toBe(1);
    await press('e');
    await expect.poll(() => api.nicks.length).toBe(2);
    expect(api.nicks[1]!.args).toEqual(['abcde']);
    api.nicks[0]!.answer({ ok: true, value: { available: false, problem: 'taken' } });
    await settle();
    expect(hint('nick')).toBe(ACCOUNT_TEXT.nickRule);
    expect(status()).toBe('checking');
    api.nicks[1]!.answer(available);
    await expect.poll(() => hint('nick')).toBe(ACCOUNT_TEXT.nickOk);
  });

  it('중복이면 칸 아래에 알리고 보내기를 끈다', async () => {
    api.autoNick = () => ({ ok: true, value: { available: false, problem: 'taken' } });
    openFromMain();
    await press('Speedster');
    await expect.poll(() => hint('nick')).toBe(NICK_TEXT.taken);
    expect(m.$('.ol-field--nick')!.classList.contains('is-bad')).toBe(true);
  });

  it('확인하지 못하면(인터넷·서버·횟수 제한) 규칙 안내를 그대로 두고 보내기를 막지 않는다(가입 때 서버가 다시 본다)', async () => {
    api.autoNick = () => ({ ok: false, error: 'offline' });
    openFromMain();
    await press('거북이{Enter}turtle2026{Enter}turtle2026{Enter}{Enter}');
    await expect.poll(() => api.nicks.length).toBe(1);
    await settle();
    expect(hint('nick')).toBe(ACCOUNT_TEXT.nickRule);
    expect(status()).toBe('unknown');
    expect(submit().disabled).toBe(false);
  });

  it('로그인 탭에서는 묻지 않는다', async () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    input('nick').focus();
    await press('X');
    await sleep(NICK_CHECK_DELAY_MS + 100);
    expect(api.nicks).toHaveLength(0);
  });

  it('로그인 탭에 미리 채운 내 닉네임 그대로 계정 만들기로 바꾸면 비우고(묻지 않는다), 로그인 탭으로 돌아오면 다시 채운다', async () => {
    loggedOutAs('달리는거북이');
    api.autoNick = () => ({ ok: true, value: { available: false, problem: 'taken' } });
    openFromMain();
    await press('{ArrowUp}{ArrowUp}{ArrowLeft}');
    expect(tab()).toBe('계정 만들기');
    expect(input('nick').value).toBe('');
    expect(hint('nick')).toBe(ACCOUNT_TEXT.nickRule);
    await sleep(NICK_CHECK_DELAY_MS + 100);
    expect(api.nicks).toHaveLength(0);
    await press('{ArrowRight}');
    expect(tab()).toBe('로그인');
    expect(input('nick').value).toBe('달리는거북이');
  });

  it('로그인 탭에서 친 닉네임은 계정 만들기로 바꾸면 바로 묻는다', async () => {
    api.autoNick = () => available;
    openFromMain();
    await press('{ArrowUp}{ArrowRight}{ArrowDown}');
    expect(tab()).toBe('로그인');
    expect(active()).toBe(input('nick'));
    await press('새거북이');
    await sleep(NICK_CHECK_DELAY_MS + 100);
    expect(api.nicks).toHaveLength(0);
    await press('{ArrowUp}{ArrowLeft}');
    expect(tab()).toBe('계정 만들기');
    await expect.poll(() => api.nicks.length).toBe(1);
    expect(api.nicks[0]!.args).toEqual(['새거북이']);
    await expect.poll(() => hint('nick')).toBe(ACCOUNT_TEXT.nickOk);
  });

  it('한글 조합 중에는 묻지 않고, 조합이 끝난 뒤 400ms에 완성된 글자로 한 번 묻는다', async () => {
    openFromMain();
    const nick = input('nick');
    nick.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    nick.value = '달ㄹ';
    nick.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, inputType: 'insertCompositionText', data: 'ㄹ' }));
    await sleep(NICK_CHECK_DELAY_MS + 150);
    expect(api.nicks).toHaveLength(0);
    // 조합 중의 낱자(「ㄹ」)를 규칙 위반으로 알리지도 않는다
    expect(hint('nick')).toBe(ACCOUNT_TEXT.nickRule);
    nick.value = '달리';
    nick.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '리' }));
    await sleep(NICK_CHECK_DELAY_MS / 2);
    expect(api.nicks).toHaveLength(0);
    await expect.poll(() => api.nicks.length).toBe(1);
    expect(api.nicks[0]!.args).toEqual(['달리']);
    await sleep(NICK_CHECK_DELAY_MS + 100);
    expect(api.nicks).toHaveLength(1);
  });
});

describe('계정 화면 — Enter · 보내기', () => {
  it('Enter는 다음 칸, 다 맞으면 보내기 → 성공하면 로그인 상태 · loggedIn 한 번(그 뒤) · 온 화면으로', async () => {
    api.autoNick = () => available;
    openFromMain();
    await press('turtle{Enter}');
    expect(active()).toBe(input('password'));
    await press('turtle2026{Enter}');
    expect(active()).toBe(input('again'));
    await press('turtle2026');
    await expect.poll(() => hint('nick')).toBe(ACCOUNT_TEXT.nickOk);
    // 마지막은 나이 확인: 그 자리로 → 표시 → 보내기
    expect(m.prompts()).toContain('Enter다음');
    await press('{Enter}');
    expect(active()).toBe(m.$('.ol-age__check'));
    expect([submit().disabled, m.prompts().includes('Enter체크'), m.prompts().includes('←→이동')]).toEqual([true, true, true]);
    await press('{Enter}');
    expect(m.$('.ol-age__check')!.getAttribute('aria-checked')).toBe('true');
    expect(m.prompts()).toContain('Enter계정 만들기');
    await press('{Enter}');
    expect(api.signups.map((c) => c.args)).toEqual([['turtle', 'turtle2026']]);
    expect(submit().classList.contains('is-busy')).toBe(true);
    expect(m.prompts()).not.toContain('Enter');
    // 보내는 중의 Enter는 아무 일도 하지 않는다
    await press('{Enter}');
    expect(api.signups).toHaveLength(1);
    api.signups[0]!.answer({ ok: true, value: { id: 1, nickname: 'turtle' } });
    await expect.poll(() => m.screen()).toBe('main');
    expect(account.nickname).toBe('turtle');
    expect(account.lastNickname).toBe('turtle');
    expect(loggedIn).toEqual(['turtle']);
  });

  it('나이 확인은 Space나 마우스로도 켜고 끄고, 그 줄에서 →는 개인정보 처리방침 · ↓는 보내기 단추', async () => {
    api.autoNick = () => available;
    openFromMain();
    await press('turtle{Enter}turtle2026{Enter}turtle2026');
    await expect.poll(() => hint('nick')).toBe(ACCOUNT_TEXT.nickOk);
    const age = m.$('.ol-age__check')!;
    await press('{ArrowDown}');
    expect(active()).toBe(age);
    await press(' ');
    expect([age.getAttribute('aria-checked'), submit().disabled]).toEqual(['true', false]);
    await press(' ');
    expect([age.getAttribute('aria-checked'), submit().disabled]).toEqual(['false', true]);
    age.click();
    expect(age.getAttribute('aria-checked')).toBe('true');
    // 링크에 서 있으면 Enter는 그 링크의 것(새 탭)
    const policy = m.$<HTMLAnchorElement>('.ol-age__policy')!;
    const opened: string[] = [];
    policy.addEventListener('click', (e) => {
      e.preventDefault();
      opened.push(policy.getAttribute('href')!);
    });
    await press('{ArrowRight}');
    expect(active()).toBe(policy);
    expect(m.prompts()).toContain('Enter새 탭에서 열기');
    expect(m.prompts()).toContain('←→이동');
    await press('{Enter}');
    expect(opened).toHaveLength(1);
    expect(api.signups).toHaveLength(0);
    await press('{ArrowDown}');
    expect(active()).toBe(submit());
    expect(m.screen()).toBe('account');
  });

  it('로그인 성공도 같다(서버가 답한 닉네임으로)', async () => {
    loggedOutAs('KimGT');
    openFromMain();
    await press('secret!!{Enter}');
    expect(api.logins.map((c) => c.args)).toEqual([['KimGT', 'secret!!']]);
    api.logins[0]!.answer({ ok: true, value: { id: 1, nickname: 'kimGT' } });
    await expect.poll(() => m.screen()).toBe('main');
    expect(account.nickname).toBe('kimGT');
    expect(loggedIn).toEqual(['kimGT']);
  });

  it('보내는 동안에는 탭을 바꾸지 않는다(답이 다른 탭에 붙지 않게)', async () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    await press('wrongpass{Enter}');
    expect(api.logins).toHaveLength(1);
    await press('{ArrowUp}{ArrowUp}{ArrowLeft}');
    expect(tab()).toBe('로그인');
    expect(m.$('.ol-card')!.dataset.mode).toBe('login');
    api.logins[0]!.answer({ ok: false, error: 'auth' });
    await expect.poll(() => error()).toBe(ACCOUNT_TEXT.wrongLogin);
  });

  it('로그인이 틀리면 단추 위 한 줄 + 비밀번호 칸을 비우고 포커스는 그대로', async () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    await press('wrongpass{Enter}');
    api.logins[0]!.answer({ ok: false, error: 'auth' });
    await expect.poll(() => error()).toBe(ACCOUNT_TEXT.wrongLogin);
    expect(input('password').value).toBe('');
    expect(active()).toBe(input('password'));
    expect(m.screen()).toBe('account');
    expect(account.nickname).toBeUndefined();
    expect(loggedIn).toEqual([]);
    // 다시 치면 그 한 줄은 걷힌다
    await press('r');
    expect(error()).toBe('');
  });

  it('보내기 단추에서 실패해 단추가 꺼지면 포커스가 꺼진 단추에 남지 않는다', async () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    await press('wrongpass{ArrowDown}');
    expect(m.focused()).toBe(submit());
    await press('{Enter}');
    api.logins[0]!.answer({ ok: false, error: 'auth' });
    await expect.poll(() => error()).toBe(ACCOUNT_TEXT.wrongLogin);
    expect(submit().disabled).toBe(true);
    expect(active()).toBe(input('password'));
  });

  it('가입 때 서버가 중복을 알리면(그사이 남이 가져감) 닉네임 칸에 알린다(단추 위 줄 없음)', async () => {
    api.autoNick = () => available;
    openFromMain();
    await press('turtle{Enter}turtle2026{Enter}turtle2026{Enter}{Enter}');
    await expect.poll(() => hint('nick')).toBe(ACCOUNT_TEXT.nickOk);
    await press('{Enter}');
    api.signups[0]!.answer({ ok: false, error: 'taken' });
    await expect.poll(() => hint('nick')).toBe(NICK_TEXT.taken);
    expect(error()).toBe('');
    expect(submit().disabled).toBe(true);
  });

  it('서버 오류는 단추 위 한 줄(비밀번호는 그대로 — 다시 보낼 수 있다)', async () => {
    api.autoNick = () => available;
    openFromMain();
    await press('turtle{Enter}turtle2026{Enter}turtle2026{Enter}{Enter}');
    await expect.poll(() => hint('nick')).toBe(ACCOUNT_TEXT.nickOk);
    await press('{Enter}');
    api.signups[0]!.answer({ ok: false, error: 'server' });
    await expect.poll(() => error()).toBe(ACCOUNT_TEXT.server);
    expect(input('password').value).toBe('turtle2026');
    expect(submit().disabled).toBe(false);
  });

  it('횟수 제한이면 기다리는 동안 단추를 끄고(비밀번호만 고쳐도 그대로), 시간이 지나면 다시 켠다', async () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    await press('wrongpass{Enter}');
    api.logins[0]!.answer({ ok: false, error: 'limited', retryAfterSec: 1 });
    await expect.poll(() => error()).toBe('로그인을 너무 여러 번 시도했습니다. 1분 뒤에 다시 해 주세요');
    expect(submit().disabled).toBe(true);
    await press('x');
    expect(submit().disabled).toBe(true);
    expect(error()).not.toBe('');
    expect(m.prompts()).not.toContain('Enter');
    await expect.poll(() => submit().disabled, { timeout: 3000 }).toBe(false);
    expect(error()).toBe('');
  });

  it('로그인 횟수 제한은 닉네임을 다른 이름으로 고치면 풀리고(다른 계정), 되돌리면 다시 걸린다', async () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    await press('wrongpass{Enter}');
    api.logins[0]!.answer({ ok: false, error: 'limited', retryAfterSec: 900 });
    await expect.poll(() => submit().disabled).toBe(true);
    const limited = error();
    await press('{ArrowUp}2');
    expect(input('nick').value).not.toBe('달리는거북이');
    expect(error()).toBe('');
    expect(submit().disabled).toBe(false);
    await press('{Backspace}');
    expect(input('nick').value).toBe('달리는거북이');
    expect(error()).toBe(limited);
    expect(submit().disabled).toBe(true);
  });

  it('잠금은 탭마다: 로그인이 잠겨도 계정 만들기는 그대로, 로그인 탭으로 돌아오면 여전히 잠겨 있다', async () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    await press('wrongpass{Enter}');
    api.logins[0]!.answer({ ok: false, error: 'limited', retryAfterSec: 900 });
    await expect.poll(() => submit().disabled).toBe(true);
    const limited = error();
    await press('{ArrowUp}{ArrowUp}{ArrowLeft}');
    expect(tab()).toBe('계정 만들기');
    expect(error()).toBe('');
    await press('{ArrowRight}');
    expect(tab()).toBe('로그인');
    expect(input('nick').value).toBe('달리는거북이');
    expect(error()).toBe(limited);
    expect(submit().disabled).toBe(true);
  });

  it('계정 만들기 잠금도 탭을 오가도 풀리지 않는다(한도는 접속 주소마다 — 시간만)', async () => {
    api.autoNick = () => available;
    openFromMain();
    await press('turtle{Enter}turtle2026{Enter}turtle2026{Enter}{Enter}');
    await expect.poll(() => hint('nick')).toBe(ACCOUNT_TEXT.nickOk);
    await press('{Enter}');
    api.signups[0]!.answer({ ok: false, error: 'limited', retryAfterSec: 3600 });
    await expect.poll(() => error()).toBe('계정을 너무 여러 번 만들었습니다. 1시간 뒤에 다시 해 주세요');
    // 나이 확인 → 확인 칸 → 비밀번호 → 닉네임 → 세그먼트(꺼진 단추는 건너뛴다)
    await press('{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}');
    expect(m.prompts()).toContain('←→');
    await press('{ArrowRight}{ArrowLeft}');
    expect(tab()).toBe('계정 만들기');
    expect(error()).toBe('계정을 너무 여러 번 만들었습니다. 1시간 뒤에 다시 해 주세요');
    expect(submit().disabled).toBe(true);
    // 닉네임을 바꿔도 같은 한도
    await press('{ArrowDown}x');
    expect(submit().disabled).toBe(true);
    expect(error()).not.toBe('');
  });

  it.each<[string, AccountAnswer]>([
    ['닉네임이 비었으면', { id: 1, nickname: '' }],
    ['계정 번호가 없으면', { nickname: '달리는거북이' } as AccountAnswer],
  ])('성공 답인데 %s 서버 오류로 다루고 멈추지 않는다', async (_why, value) => {
    loggedOutAs('달리는거북이');
    openFromMain();
    await press('secret!!{Enter}');
    api.logins[0]!.answer({ ok: true, value });
    await expect.poll(() => error()).toBe(ACCOUNT_TEXT.server);
    expect(submit().classList.contains('is-busy')).toBe(false);
    expect(account.nickname).toBeUndefined();
    expect(loggedIn).toEqual([]);
    expect(m.screen()).toBe('account');
  });
});

describe('계정 화면 — 닫기 · 키', () => {
  it('Esc로 닫으면 온 화면으로', async () => {
    openFromMain();
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('입력칸 밖의 ⌫는 아무 일도 하지 않는다(뒤로 가지 않는다)', async () => {
    openFromMain();
    await press('{ArrowUp}');
    expect(m.focused()).toBe(m.$('.ol-card__seg .k-seg__opt.is-selected'));
    await press('{Backspace}');
    expect(m.screen()).toBe('account');
  });

  it('입력칸 안의 ⌫ · WASD · Space는 글자다(포커스 이동·뒤로가 아니다)', async () => {
    openFromMain();
    await press('wasd {Backspace}');
    expect(input('nick').value).toBe('wasd');
    expect(active()).toBe(input('nick'));
    expect(m.screen()).toBe('account');
  });

  it('결과 화면에서 열고 닫아도 다시 시작·메뉴로 돌아가기가 불리지 않고 결과 화면으로 돌아온다', async () => {
    m.kind = 'challenge';
    m.menu.show('results');
    m.menu.openAccount({ kind: 'login' });
    expect(m.screen()).toBe('account');
    await press('{ArrowUp}{Backspace}');
    expect(m.screen()).toBe('account');
    input('nick').focus();
    await press('ab{Backspace}');
    await press('{Escape}');
    expect(m.screen()).toBe('results');
    expect(m.calls.restart).toBe(0);
    expect(m.calls.backToMenu).toBe(0);
    expect(m.prompts()).toContain('다시 시작');
  });

  it('결과 화면에서 열어 로그인하면 결과 화면으로 돌아온다(다시 시작·메뉴로 없이)', async () => {
    loggedOutAs('달리는거북이');
    m.kind = 'challenge';
    m.menu.show('results');
    m.menu.openAccount({ kind: 'login' });
    await press('secret!!{Enter}');
    api.logins[0]!.answer({ ok: true, value: { id: 1, nickname: '달리는거북이' } });
    await expect.poll(() => m.screen()).toBe('results');
    expect(loggedIn).toEqual(['달리는거북이']);
    expect(m.calls.restart).toBe(0);
    expect(m.calls.backToMenu).toBe(0);
  });

  it('보내는 중에 닫아도 늦게 온 성공은 로그인 상태에만 반영하고 화면은 건드리지 않는다(서버에서는 이미 로그인됐다)', async () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    await press('secret!!{Enter}{Escape}');
    expect(m.screen()).toBe('main');
    api.logins[0]!.answer({ ok: true, value: { id: 1, nickname: '달리는거북이' } });
    await settle();
    expect(m.screen()).toBe('main');
    expect(account.nickname).toBe('달리는거북이');
    expect(loggedIn).toEqual(['달리는거북이']);
  });

  it('닫은 뒤 늦게 온 닉네임 답·로그인 실패는 아무것도 건드리지 않는다', async () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    await press('wrongpass{Enter}{Escape}');
    expect(m.screen()).toBe('main');
    api.logins[0]!.answer({ ok: false, error: 'auth' });
    await settle();
    expect(m.screen()).toBe('main');
    expect(account.nickname).toBeUndefined();
    expect(account.lastNickname).toBe('달리는거북이');
    m.menu.openAccount({ kind: 'login' });
    await press('{ArrowUp}{ArrowUp}{ArrowLeft}{ArrowDown}turtle');
    await expect.poll(() => api.nicks.length).toBe(1);
    await press('{Escape}');
    api.nicks[0]!.answer(available);
    await settle();
    expect(m.screen()).toBe('main');
  });

  it('로그인·계정 만들기 카드가 열린 채 다른 탭에서 로그인하면 닫는다(온 화면으로) — 이 탭의 바뀜·다른 탭의 로그아웃에는 그대로', () => {
    const otherTab = withOtherTab();
    m.kind = 'challenge';
    m.menu.show('results');
    m.menu.openAccount({ kind: 'login' });
    expect(tab()).toBe('계정 만들기');
    // 이 탭의 바뀜(계정 화면 자신의 set — 닫기는 보내기 성공이 맡는다)에는 그대로
    account.set({ id: 1, nickname: '나' });
    account.clear();
    expect(m.screen()).toBe('account');
    otherTab({ id: 2, nickname: '김GT' });
    expect(m.screen()).toBe('results');
    m.menu.openAccount({ kind: 'login' });
    expect(tab()).toBe('로그인');
    otherTab(undefined);
    expect(m.screen()).toBe('account');
    otherTab({ id: 3, nickname: '박GT' });
    expect(m.screen()).toBe('results');
    // 다른 탭 로그인의 못 올린 기록은 동기화가 올린다 — 카드는 loggedIn을 부르지 않는다
    expect(loggedIn).toEqual([]);
    expect(m.calls.restart).toBe(0);
    expect(m.calls.backToMenu).toBe(0);
  });

  it('닫은 뒤에는 멈춘 뒤 400ms가 지나도 닉네임을 묻지 않는다(타이머를 치운다)', async () => {
    openFromMain();
    await press('abc{Escape}');
    expect(m.screen()).toBe('main');
    await sleep(NICK_CHECK_DELAY_MS + 100);
    expect(api.nicks).toHaveLength(0);
  });
});

describe('로그인 문 — 기록 도전 · 기록 · 랭킹(계정 기록 설계 4절)', () => {
  /** 메인 목록의 그 항목(옆 한 줄을 뺀 이름으로). */
  const mainItem = (name: string): HTMLElement => m.$$('.mn-main__nav .k-item').find((b) => b.firstChild?.textContent === name)!;
  const head = (): string => m.$('.mn-head')?.textContent ?? '';
  const reason = (): string => {
    const el = m.$('.ol-card__reason')!;
    return el.hidden ? '' : (el.textContent ?? '');
  };
  /** 계정 만들기 탭에서 turtle로 가입하고 서버가 받아 준다. */
  const signUp = async (): Promise<void> => {
    api.autoNick = () => available;
    await press('turtle{Enter}turtle2026{Enter}turtle2026{Enter}{Enter}');
    await expect.poll(() => hint('nick')).toBe(ACCOUNT_TEXT.nickOk);
    await press('{Enter}');
    api.signups[0]!.answer({ ok: true, value: { id: 1, nickname: 'turtle' } });
  };
  const COAST_DRY: BoardCourse = { trackId: 'coast', surface: 'dry' };
  /** 기록 도전 결과 화면(첫 기록 — 게임이 이 판의 코스를 안다). */
  const challengeResults = (): void => {
    m.kind = 'challenge';
    m.online = { ...m.online!, resultShown: () => true, challengeCourse: () => COAST_DRY };
    m.menu.show('results');
  };

  it('손님이 메인 「기록 도전」을 고르면 계정 화면(맨 위 까닭 한 줄 · 처음이면 계정 만들기) → 계정을 만들면 기록 도전 설정, Esc는 메인(계정 화면은 이력에 없다)', async () => {
    m.menu.show('main');
    await userEvent.click(mainItem('기록 도전'));
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.challenge);
    expect(tab()).toBe('계정 만들기');
    await signUp();
    await expect.poll(() => m.screen()).toBe('challenge');
    expect(head()).toBe('기록 도전');
    expect(account.nickname).toBe('turtle');
    expect(loggedIn).toEqual(['turtle']);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(m.focused()).toBe(mainItem('기록 도전'));
  });

  it('카드를 Esc로 닫으면 메인(그 항목에 포커스) — 가려던 화면은 열리지 않는다', async () => {
    m.menu.show('main');
    await press('{ArrowDown}{Enter}');
    expect(m.screen()).toBe('account');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(m.focused()).toBe(mainItem('기록 도전'));
    expect(m.calls.stage).not.toContain('challenge');
  });

  it('「내 기록」도 같은 길(까닭 줄은 내 기록) — 로그인한 적이 있으면 로그인 탭, 로그인하면 기록 화면', async () => {
    loggedOutAs('달리는거북이');
    m.menu.show('main');
    await userEvent.click(mainItem('내 기록'));
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.records);
    expect(tab()).toBe('로그인');
    await press('secret!!{Enter}');
    api.logins[0]!.answer({ ok: true, value: { id: 1, nickname: '달리는거북이' } });
    await expect.poll(() => m.screen()).toBe('records');
    expect(head()).toBe('내 기록');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('L 랭킹(결과 화면)도 같은 길(까닭 줄은 랭킹) — 로그인하면 그 코스의 랭킹, Esc는 L을 누른 화면', async () => {
    loggedOutAs('달리는거북이');
    challengeResults();
    expect(m.prompts()).toContain('L랭킹');
    await press('l');
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.leaderboard);
    expect(api.boards).toEqual([]);
    await press('secret!!{Enter}');
    api.logins[0]!.answer({ ok: true, value: { id: 1, nickname: '달리는거북이' } });
    await expect.poll(() => m.screen()).toBe('leaderboard');
    expect(api.boards).toEqual([COAST_DRY]);
    await press('{Escape}');
    expect(m.screen()).toBe('results');
    expect(m.calls.backToMenu).toBe(0);
    expect(m.calls.restart).toBe(0);
  });

  it('이력 없이 여는 기록 도전(일시정지·결과의 트랙·차 바꾸기 · 주소 mode=challenge)도 계정 화면 — Esc는 메인', async () => {
    challengeResults();
    await press('m');
    expect(m.calls.backToMenu).toBe(1);
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.challenge);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    m.menu.show('challenge');
    expect(m.screen()).toBe('account');
    await signUp();
    await expect.poll(() => m.screen()).toBe('challenge');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('기록 화면의 기록 도전 줄도 같은 길(보는 동안 다른 탭에서 로그아웃했으면) — Esc는 로그인해야 열리는 기록 화면을 건너뛰어 메인', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('main');
    await userEvent.click(mainItem('내 기록'));
    expect(m.screen()).toBe('records');
    account.clear();
    await userEvent.click(m.$('.mn-record__chal')!);
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.challenge);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(m.focused()).toBe(mainItem('내 기록'));
  });

  it('뒤로도 로그인 문에 닿지 않는다: 기록 도전 설정 → 차고에서 로그아웃(다른 탭)하면 Esc는 기록 도전 설정을 건너뛰어 메인', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('main');
    await userEvent.click(mainItem('기록 도전'));
    await userEvent.click(m.$$('button').find((b) => b.textContent === '차 바꾸기')!);
    expect(m.screen()).toBe('garage');
    account.clear();
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('카드가 열린 채 다른 탭에서 로그인하면 가려던 화면으로', async () => {
    const otherTab = withOtherTab();
    m.menu.show('main');
    await userEvent.click(mainItem('내 기록'));
    expect(m.screen()).toBe('account');
    otherTab({ id: 2, nickname: '김GT' });
    expect(m.screen()).toBe('records');
    // 카드는 loggedIn을 부르지 않는다(다른 탭 로그인의 못 올린 기록은 동기화가 올린다)
    expect(loggedIn).toEqual([]);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('로그인했으면 문이 없다 — 기록 도전 · 기록 · L 랭킹으로 바로', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('main');
    await userEvent.click(mainItem('기록 도전'));
    expect(m.screen()).toBe('challenge');
    await press('{Escape}');
    await userEvent.click(mainItem('내 기록'));
    expect(m.screen()).toBe('records');
    challengeResults();
    await press('l');
    expect(m.screen()).toBe('leaderboard');
    expect(api.boards).toEqual([COAST_DRY]);
  });

  it('주소로 연 기록 도전(App.openFirst — 메인에서 앞으로): 손님이면 계정 화면(배경은 메인 구도), 로그인했으면 카드 없이 설정 — Esc는 둘 다 메인', async () => {
    m.menu.show('main');
    m.menu.go('challenge');
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.challenge);
    expect(m.calls.stage).toEqual(['main', 'account']);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('main');
    m.menu.go('challenge');
    expect(m.screen()).toBe('challenge');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('출발도 같은 길: 기록 도전 설정을 보는 동안 다른 탭에서 로그아웃했으면 「출발」은 계정 화면 — 로그인하면 기록 도전 설정, Esc는 메인', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('main');
    await userEvent.click(mainItem('기록 도전'));
    account.clear();
    await userEvent.click(m.$$('button').find((b) => b.textContent === '출발')!);
    expect(m.calls.startChallenge).toBe(0);
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.challenge);
    await press('secret!!{Enter}');
    api.logins[0]!.answer({ ok: true, value: { id: 1, nickname: '달리는거북이' } });
    await expect.poll(() => m.screen()).toBe('challenge');
    expect(m.calls.startChallenge).toBe(0);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('품질 안내의 「그대로 출발」도 같은 길 — Esc는 로그인해야 열리는 기록 도전 설정을 건너뛰어 메인', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.advice = { current: 'high', advice: 'low' };
    m.menu.show('main');
    await userEvent.click(mainItem('기록 도전'));
    await userEvent.click(m.$$('button').find((b) => b.textContent === '출발')!);
    expect(m.screen()).toBe('quality');
    account.clear();
    await userEvent.click(m.$$('button').find((b) => b.textContent === '그대로 출발')!);
    expect(m.calls.startChallenge).toBe(0);
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.challenge);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('품질 안내의 「그대로 출발」이 문에 걸려 로그인하면 기록 도전 설정 — Esc 한 번에 메인(문에 걸린 화면은 이력에 남지 않는다)', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.advice = { current: 'high', advice: 'low' };
    m.menu.show('main');
    await userEvent.click(mainItem('기록 도전'));
    await userEvent.click(m.$$('button').find((b) => b.textContent === '출발')!);
    account.clear();
    await userEvent.click(m.$$('button').find((b) => b.textContent === '그대로 출발')!);
    expect(m.screen()).toBe('account');
    await press('secret!!{Enter}');
    api.logins[0]!.answer({ ok: true, value: { id: 1, nickname: '달리는거북이' } });
    await expect.poll(() => m.screen()).toBe('challenge');
    expect(m.calls.startChallenge).toBe(0);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(m.focused()).toBe(mainItem('기록 도전'));
  });

  it('메뉴 밖의 기록 도전 출발(App — 품질을 바꿔 다시 연 바로 출발)도 같은 길: 손님이면 메인 위 계정 화면, 로그인했으면 그대로 출발', async () => {
    m.menu.start('challenge');
    expect(m.calls.startChallenge).toBe(0);
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.challenge);
    expect(m.calls.stage).toEqual(['main', 'account']);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    // 레이스는 손님도 그대로
    m.menu.hide();
    m.menu.start('race');
    expect(m.calls.start).toBe(1);
    expect(m.menu.visible).toBe(false);
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.start('challenge');
    expect(m.calls.startChallenge).toBe(1);
    expect(m.menu.visible).toBe(false);
  });

  it('기록 도전 다시 시작(결과·일시정지의 ⌫)도 같은 길: 그사이 다른 탭에서 로그아웃했으면 메뉴로 돌아가 계정 화면 — 레이스 다시 시작은 손님도 그대로', async () => {
    challengeResults();
    await press('{Backspace}');
    expect(m.calls.restart).toBe(0);
    expect(m.calls.backToMenu).toBe(1);
    expect(m.screen()).toBe('account');
    expect(reason()).toBe(LOGIN_REASON.challenge);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    m.raceInfo = { position: 1, total: 1, lap: 1, laps: 1, kind: 'challenge' };
    m.menu.show('pause');
    await press('{Backspace}');
    expect(m.calls.restart).toBe(0);
    expect(m.calls.backToMenu).toBe(2);
    expect(m.screen()).toBe('account');
    m.kind = 'race';
    m.menu.show('results');
    await press('{Backspace}');
    expect(m.calls.restart).toBe(1);
  });

  it('자동 주행(손님도 저장하지 않는 메모리 사본으로 달린다)이면 기록 도전 다시 시작(결과·일시정지의 ⌫)에 문이 없다 — 주행 중 ⌫와 같다', async () => {
    m.autopilot = true;
    challengeResults();
    await press('{Backspace}');
    expect(m.calls.restart).toBe(1);
    expect(m.calls.backToMenu).toBe(0);
    expect(m.menu.visible).toBe(false);
    m.raceInfo = { position: 1, total: 1, lap: 1, laps: 1, kind: 'challenge' };
    m.menu.show('pause');
    await press('{Backspace}');
    expect(m.calls.restart).toBe(2);
    expect(m.menu.visible).toBe(false);
  });

  it('싱글 레이스 · 설정 · 크레딧은 손님도 그대로 열린다', async () => {
    m.menu.show('main');
    for (const [name, screen] of [
      ['싱글 레이스', 'setup'],
      ['설정', 'settings'],
      ['크레딧', 'credits'],
    ] as const) {
      await userEvent.click(mainItem(name));
      expect(m.screen()).toBe(screen);
      await press('{Escape}');
    }
  });

  it('로그인 문으로 열지 않은 계정 화면(설정의 로그인 · 주소 screen=account)에는 까닭 줄이 없고, 로그인하면 온 화면으로', async () => {
    loggedOutAs('달리는거북이');
    openFromMain();
    expect(reason()).toBe('');
    await press('secret!!{Enter}');
    api.logins[0]!.answer({ ok: true, value: { id: 1, nickname: '달리는거북이' } });
    await expect.poll(() => m.screen()).toBe('main');
  });

  it('주소 screen=account(App.openFirst — 로그인 탭)는 이 기기가 처음이어도 로그인 탭(빈 닉네임 칸에 포커스) — 로그인 문 카드는 처음이면 계정 만들기 그대로', () => {
    m.menu.show('main');
    m.menu.openAccount({ kind: 'login', tab: 'login' });
    expect(tab()).toBe('로그인');
    expect(reason()).toBe('');
    expect(input('nick').value).toBe('');
    expect(active()).toBe(input('nick'));
    m.menu.show('main');
    m.menu.go('challenge');
    expect(tab()).toBe('계정 만들기');
  });
});

describe('계정 화면 — 계정 지우기', () => {
  it('지울 계정의 닉네임 · 비밀번호 칸 하나에 포커스, 성공하면 로그아웃 + 마지막 닉네임도 잊고 그 계정의 이 PC 사본을 지운 뒤 온 화면으로', async () => {
    account.set({ id: 4, nickname: '달리는거북이' });
    m.menu.show('settings');
    m.menu.openAccount({ kind: 'delete' });
    expect(m.screen()).toBe('account');
    expect(m.$('.ol-card')!.dataset.mode).toBe('delete');
    expect(m.$('.ol-card__leadname')!.textContent).toBe('달리는거북이');
    // 「되돌릴 수 없습니다.」는 첫 문장 다음 줄 맨 앞에서, 같은 크기·색으로. 첫 문장이 감기면 줄 길이를 고르게.
    const first = m.$('.ol-card__leadfirst')!;
    const undo = m.$('.ol-card__undo')!;
    expect(undo.getBoundingClientRect().left).toBeCloseTo(first.getBoundingClientRect().left, 0);
    expect(undo.getBoundingClientRect().top).toBeGreaterThanOrEqual(first.getBoundingClientRect().bottom - 1);
    expect(getComputedStyle(undo).fontSize).toBe(getComputedStyle(first).fontSize);
    expect(getComputedStyle(undo).color).toBe(getComputedStyle(first).color);
    expect(getComputedStyle(first).textWrap).toContain('balance');
    expect(active()).toBe(input('password'));
    expect(m.prompts()).toBe('↑↓항목Esc닫기');
    await press('secret!!');
    expect(m.prompts()).toContain('Enter계정 지우기');
    await press('{Enter}');
    expect(api.deletes.map((c) => c.args)).toEqual([['secret!!']]);
    api.deletes[0]!.answer({ ok: true, value: null });
    await expect.poll(() => m.screen()).toBe('settings');
    expect(account.nickname).toBeUndefined();
    expect(account.lastNickname).toBeUndefined();
    expect(loggedIn).toEqual([]);
    expect(deleted).toEqual([[4, undefined]]);
  });

  it('비밀번호만 틀리면 단추 위 한 줄 + 칸을 비운다(로그인은 그대로)', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('settings');
    m.menu.openAccount({ kind: 'delete' });
    await press('wrong!!!{Enter}');
    api.deletes[0]!.answer({ ok: false, error: 'auth', detail: 'password' });
    await expect.poll(() => error()).toBe(ACCOUNT_TEXT.wrongPassword);
    expect(input('password').value).toBe('');
    expect(account.nickname).toBe('달리는거북이');
    expect(m.screen()).toBe('account');
    expect(deleted).toEqual([]);
  });

  it('로그인이 풀려 있었으면(auth) 로그인 전으로 돌리고 닫는다(마지막 닉네임은 남긴다)', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('settings');
    m.menu.openAccount({ kind: 'delete' });
    await press('secret!!{Enter}');
    api.deletes[0]!.answer({ ok: false, error: 'auth' });
    await expect.poll(() => m.screen()).toBe('settings');
    expect(account.nickname).toBeUndefined();
    expect(account.lastNickname).toBe('달리는거북이');
    // 지웠는지 모른다(로그인이 이미 풀렸다) — 사본은 그대로
    expect(deleted).toEqual([]);
  });

  it('보내는 중에 닫아도 늦게 온 성공은 반영한다(로그아웃 + 마지막 닉네임 잊기) — 화면은 건드리지 않는다', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('settings');
    m.menu.openAccount({ kind: 'delete' });
    await press('secret!!{Enter}{Escape}');
    expect(m.screen()).toBe('settings');
    api.deletes[0]!.answer({ ok: true, value: null });
    await settle();
    expect(m.screen()).toBe('settings');
    expect(account.nickname).toBeUndefined();
    expect(account.lastNickname).toBeUndefined();
    expect(deleted).toEqual([[1, undefined]]);
  });

  it('보내는 중에 닫아도 늦게 온 auth(로그인 풀림)는 반영한다 — 마지막 닉네임은 남긴다', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('settings');
    m.menu.openAccount({ kind: 'delete' });
    await press('secret!!{Enter}{Escape}');
    api.deletes[0]!.answer({ ok: false, error: 'auth' });
    await settle();
    expect(m.screen()).toBe('settings');
    expect(account.nickname).toBeUndefined();
    expect(account.lastNickname).toBe('달리는거북이');
  });

  it('닫은 뒤 늦게 온 비밀번호 틀림은 아무것도 건드리지 않는다', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('settings');
    m.menu.openAccount({ kind: 'delete' });
    await press('wrong!!!{Enter}{Escape}');
    api.deletes[0]!.answer({ ok: false, error: 'auth', detail: 'password' });
    await settle();
    expect(m.screen()).toBe('settings');
    expect(account.nickname).toBe('달리는거북이');
  });

  it('여는 동안 다른 곳에서 로그아웃하면(다른 탭 등) 닫는다', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('settings');
    m.menu.openAccount({ kind: 'delete' });
    account.clear();
    expect(m.screen()).toBe('settings');
  });

  it('여는 동안 같은 닉네임의 다른 계정으로 바뀌면(번호만 다름) 닫는다 — 지울 계정이 아니다', async () => {
    account.set({ id: 1, nickname: '달리는거북이' });
    m.menu.show('settings');
    m.menu.openAccount({ kind: 'delete' });
    account.set({ id: 2, nickname: '달리는거북이' });
    expect(m.screen()).toBe('settings');
  });
});
