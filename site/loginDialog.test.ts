// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_KEY, LAST_NICK_KEY } from '../src/online/account';
import type { ApiResult } from '../src/online/api';
import { NICK_MAX } from '../src/online/nickname';
import type { AccountAnswer, NickAnswer } from '../src/online/types';
import { ACCOUNT_TEXT, SUBMIT_LABEL } from '../src/ui/online/accountModel';
import { mountLogin, opensDialog } from './loginDialog';

// 랜딩의 실제 창 짜임(site/index.html)으로 돈다 — HTML과 스크립트가 어긋나면 여기서 깨진다.
const page = readFileSync('site/index.html', 'utf8');
const markup = /<dialog class="sheet login"[\s\S]*?<\/dialog>/.exec(page)![0];

const ME: AccountAnswer = { id: 7, nickname: 'GT_레이서' };
const PW = 'pass-1234';

function memory(items: Record<string, unknown> = {}) {
  const map = new Map(Object.entries(items).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

function fakeApi() {
  return {
    nickname: vi.fn<(name: string) => Promise<ApiResult<NickAnswer>>>(async () => ({ ok: true, value: { available: true } })),
    signup: vi.fn<(n: string, p: string) => Promise<ApiResult<AccountAnswer>>>(async () => ({ ok: true, value: ME })),
    login: vi.fn<(n: string, p: string) => Promise<ApiResult<AccountAnswer>>>(async () => ({ ok: true, value: ME })),
  };
}

/** 머리띠 「로그인」 · 내 기록 카드 「로그인」 + 창. last = 이 기기에서 마지막으로 로그인한 닉네임(null = 처음 온 기기). */
function mount(last: string | null = ME.nickname, extra: { beforeOpen?: () => boolean } = {}) {
  document.body.innerHTML = `<a class="gnb__login" href="/play/?screen=account" data-login-open>로그인</a>
    <a class="records__login" href="/play/?screen=account" data-login-open>로그인</a>${markup}`;
  const storage = memory(last === null ? {} : { [LAST_NICK_KEY]: { nickname: last } });
  const api = fakeApi();
  const signedIn = vi.fn<(a: AccountAnswer, shown: boolean) => void>();
  const toggled = vi.fn<(open: boolean) => void>();
  const dialog = document.querySelector<HTMLDialogElement>('[data-login-dialog]')!;
  mountLogin({ dialog, storage, api, onSignedIn: signedIn, onToggle: toggled, ...extra });
  const q = <T extends Element>(sel: string) => dialog.querySelector<T>(sel)!;
  const input = (k: 'nick' | 'password' | 'again') => q<HTMLInputElement>(`[data-login-input="${k}"]`);
  const tab = (k: 'login' | 'signup') => q<HTMLButtonElement>(`[data-login-tab="${k}"]`);
  const openers = [...document.querySelectorAll<HTMLAnchorElement>('[data-login-open]')];
  return { dialog, storage, api, signedIn, toggled, q, input, tab, openers, submit: q<HTMLButtonElement>('[data-login-submit]'), error: q<HTMLElement>('[data-login-error]') };
}

const click = (el: Element, init: MouseEventInit = {}) => {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  el.dispatchEvent(e);
  return e;
};
const type = (el: HTMLInputElement, value: string) => {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
const key = (el: Element, k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};
/** 서버 답(약속)이 풀리게 한 차례 돌린다. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('opensDialog — 여는 단추를 누른 것', () => {
  const base = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
  it('왼쪽 단추 한 번이면 창을 연다', () => expect(opensDialog(base)).toBe(true));
  it('수정 키(⌘ · Ctrl · Shift · Alt)를 누른 채거나 가운데 단추면 링크 그대로(새 탭에서 게임의 계정 화면)', () => {
    for (const k of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey'] as const) expect(opensDialog({ ...base, [k]: true })).toBe(false);
    expect(opensDialog({ ...base, button: 1 })).toBe(false);
    expect(opensDialog({ ...base, defaultPrevented: true })).toBe(false);
  });
});

describe('mountLogin — 열고 닫기', () => {
  it('머리띠 「로그인」을 누르면 게임으로 가지 않고 창이 열린다: 로그인 탭, 마지막 닉네임을 미리 채우고 비밀번호 칸에 포커스', () => {
    const m = mount();
    const e = click(m.openers[0]!);
    expect(e.defaultPrevented).toBe(true);
    expect(m.dialog.open).toBe(true);
    expect(m.tab('login').getAttribute('aria-selected')).toBe('true');
    expect(m.tab('signup').getAttribute('aria-selected')).toBe('false');
    expect(m.tab('signup').tabIndex).toBe(-1);
    expect(m.input('nick').value).toBe(ME.nickname);
    expect(m.input('nick').maxLength).toBe(NICK_MAX);
    expect(document.activeElement).toBe(m.input('password'));
    // 비밀번호 관리자가 알아보게: 로그인은 username · current-password, 확인 칸은 숨는다
    expect(m.input('nick').autocomplete).toBe('username');
    expect(m.input('password').autocomplete).toBe('current-password');
    expect(m.q<HTMLElement>('[data-login-row="again"]').hidden).toBe(true);
    expect(m.q<HTMLElement>('[data-login-row="age"]').hidden).toBe(true);
    expect(m.submit.textContent).toBe(SUBMIT_LABEL.login.idle);
    expect(m.submit.disabled).toBe(true);
    // 실패 한 줄(alert)은 늘 DOM에 두고 글자만 바꾼다(넣고 빼면 읽어 주는 프로그램이 놓친다)
    expect(m.error.hidden).toBe(false);
    expect(m.error.textContent).toBe('');
    expect(m.toggled).toHaveBeenLastCalledWith(true);
  });

  it('이 기기가 처음이면 닉네임 칸에 포커스. 내 기록 카드의 「로그인」도 같은 창', () => {
    const m = mount(null);
    click(m.openers[1]!);
    expect(m.dialog.open).toBe(true);
    expect(m.input('nick').value).toBe('');
    expect(document.activeElement).toBe(m.input('nick'));
  });

  it('닫기 단추 · 바깥(배경) 누르기로 닫고, 연 단추로 초점을 돌려준다. 안에서 누르기 시작해 바깥에서 뗀 것은 닫지 않는다', () => {
    const m = mount();
    m.openers[0]!.focus();
    click(m.openers[0]!);
    click(m.q('[data-login-close]'));
    expect(m.dialog.open).toBe(false);
    expect(document.activeElement).toBe(m.openers[0]);

    click(m.openers[0]!);
    // 비밀번호 칸에서 글자를 고르다 바깥에서 놓음: 눌림은 칸, 뗌(click)은 창 — 닫지 않는다
    m.input('password').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    click(m.dialog);
    expect(m.dialog.open).toBe(true);
    m.dialog.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    click(m.dialog);
    expect(m.dialog.open).toBe(false);
    expect(m.toggled).toHaveBeenLastCalledWith(false);
  });

  it('칸에 무엇이든 쳤으면 바깥(배경) 누르기로 닫지 않는다(친 것을 잃지 않게) — 닫기 단추는 닫는다', () => {
    const m = mount();
    click(m.openers[0]!);
    type(m.input('password'), 'abc');
    m.dialog.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    click(m.dialog);
    expect(m.dialog.open).toBe(true);
    click(m.q('[data-login-close]'));
    expect(m.dialog.open).toBe(false);
  });

  it('여는 쪽이 막으면(beforeOpen 거짓 — 다른 탭에서 이미 로그인) 창을 열지 않는다. 링크로도 가지 않는다', () => {
    const beforeOpen = vi.fn(() => false);
    const m = mount(ME.nickname, { beforeOpen });
    const e = click(m.openers[0]!);
    expect(beforeOpen).toHaveBeenCalledOnce();
    expect(e.defaultPrevented).toBe(true);
    expect(m.dialog.open).toBe(false);
    expect(m.toggled).not.toHaveBeenCalled();
  });
});

describe('mountLogin — 탭', () => {
  it('「계정 만들기」: 확인 칸 · 잊으면 한 줄 · 새 비밀번호(autocomplete) · 단추 글자. 미리 채운 내 닉네임은 비운다', () => {
    const m = mount();
    click(m.openers[0]!);
    click(m.tab('signup'));
    expect(m.tab('signup').getAttribute('aria-selected')).toBe('true');
    expect(m.tab('signup').tabIndex).toBe(0);
    expect(m.tab('login').tabIndex).toBe(-1);
    expect(m.q('[role="tabpanel"]').getAttribute('aria-labelledby')).toBe(m.tab('signup').id);
    expect(m.input('nick').value).toBe('');
    expect(m.q<HTMLElement>('[data-login-row="again"]').hidden).toBe(false);
    // 마지막 줄: 나이 확인과 개인정보 처리방침(같은 페이지의 창이 이 창 위에 열린다 — site/info.ts)
    const age = m.q<HTMLElement>('[data-login-row="age"]');
    expect(age.hidden).toBe(false);
    expect(age.querySelector('label')!.textContent!.trim()).toBe(ACCOUNT_TEXT.age);
    expect([age.querySelector('a')!.textContent, age.querySelector('a')!.dataset.infoOpen]).toEqual([ACCOUNT_TEXT.policy, 'privacy']);
    expect(m.input('password').autocomplete).toBe('new-password');
    expect(m.input('again').autocomplete).toBe('new-password');
    expect(m.q('[data-login-hint="again"]').textContent).toBe(ACCOUNT_TEXT.forget);
    expect(m.submit.textContent).toBe(SUBMIT_LABEL.signup.idle);
    // 칸 아래 한 줄은 계정 만들기만(규칙 안내부터)
    expect(m.q('[data-login-hint="nick"]').textContent).toBe(ACCOUNT_TEXT.nickRule);
    expect(m.q('[data-login-hint="password"]').textContent).toBe(ACCOUNT_TEXT.passwordRule);
  });

  it('마우스로 탭을 누르면 그 탭의 첫 빈칸으로 초점, 키보드(Enter · Space — detail 0)로 누르면 탭에 그대로', () => {
    const m = mount();
    click(m.openers[0]!);
    click(m.tab('signup'), { detail: 1 });
    expect(document.activeElement).toBe(m.input('nick'));
    m.tab('login').focus();
    click(m.tab('login'));
    expect(document.activeElement).toBe(m.tab('login'));
    click(m.tab('login'), { detail: 1 });
    expect(document.activeElement).toBe(m.input('password'));
  });

  it('← →로 탭을 오가고 포커스가 따라간다(소식 탭과 같은 손버릇)', () => {
    const m = mount();
    click(m.openers[0]!);
    m.tab('login').focus();
    key(m.tab('login'), 'ArrowRight');
    expect(m.tab('signup').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(m.tab('signup'));
    key(m.tab('signup'), 'ArrowLeft');
    expect(m.tab('login').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(m.tab('login'));
    expect(m.input('nick').value).toBe(ME.nickname);
  });

  it('비밀번호를 짧게 치고 떠나면 칸 아래가 고칠 것(aria-invalid)', () => {
    const m = mount();
    click(m.openers[0]!);
    click(m.tab('signup'));
    type(m.input('password'), 'short');
    m.input('password').dispatchEvent(new Event('blur'));
    const hint = m.q<HTMLElement>('[data-login-hint="password"]');
    expect(hint.textContent).toBe(ACCOUNT_TEXT.passwordShort);
    expect(hint.dataset.tone).toBe('bad');
    expect(m.input('password').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('mountLogin — 보내기', () => {
  it('Enter: 비밀번호가 비었으면 다음 칸으로(보내지 않는다), 다 차면 보낸다', async () => {
    const m = mount(null);
    click(m.openers[0]!);
    type(m.input('nick'), ME.nickname);
    expect(key(m.input('nick'), 'Enter').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(m.input('password'));
    expect(m.api.login).not.toHaveBeenCalled();
    type(m.input('password'), PW);
    expect(m.submit.disabled).toBe(false);
    key(m.input('password'), 'Enter');
    await settle();
    expect(m.api.login).toHaveBeenCalledExactlyOnceWith(ME.nickname, PW);
  });

  it('계정 만들기: 칸을 다 채우고 Enter → 나이 확인에 초점, 한 번 더 → 표시, 한 번 더 → 보내기. 표시하기 전에는 단추가 꺼져 있다', async () => {
    const m = mount(null);
    click(m.openers[0]!);
    click(m.tab('signup'), { detail: 1 });
    type(m.input('nick'), 'racer01');
    m.input('nick').dispatchEvent(new Event('compositionend'));
    await new Promise((r) => setTimeout(r, 450));
    type(m.input('password'), PW);
    type(m.input('again'), PW);
    const age = m.q<HTMLInputElement>('[data-login-age]');
    expect(m.submit.disabled).toBe(true);
    key(m.input('again'), 'Enter');
    expect(document.activeElement).toBe(age);
    expect(key(age, 'Enter').defaultPrevented).toBe(true);
    expect([age.checked, m.submit.disabled]).toEqual([true, false]);
    expect(m.api.signup).not.toHaveBeenCalled();
    key(age, 'Enter');
    await settle();
    expect(m.api.signup).toHaveBeenCalledExactlyOnceWith('racer01', PW);
  });

  it('나이 확인을 마우스로 켜고 끈다', () => {
    const m = mount(null);
    click(m.openers[0]!);
    click(m.tab('signup'), { detail: 1 });
    const age = m.q<HTMLInputElement>('[data-login-age]');
    age.click();
    expect(age.checked).toBe(true);
    age.click();
    expect(age.checked).toBe(false);
  });

  it('한글 조합 중의 Enter는 조합을 끝내는 것 — 아무것도 하지 않는다', () => {
    const m = mount(null);
    click(m.openers[0]!);
    type(m.input('nick'), '레이서');
    const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true });
    m.input('nick').dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(m.input('nick'));
  });

  it('성공: 게임과 같은 로그인 기억(번호·닉네임) + 마지막 닉네임을 쓰고 창을 닫은 뒤 알린다', async () => {
    const m = mount();
    click(m.openers[0]!);
    type(m.input('password'), PW);
    click(m.submit);
    expect(m.submit.getAttribute('aria-busy')).toBe('true');
    expect(m.submit.textContent).toBe(SUBMIT_LABEL.login.busy);
    await settle();
    expect(JSON.parse(m.storage.map.get(ACCOUNT_KEY)!)).toEqual(ME);
    expect(JSON.parse(m.storage.map.get(LAST_NICK_KEY)!)).toEqual({ nickname: ME.nickname });
    expect(m.dialog.open).toBe(false);
    expect(m.signedIn).toHaveBeenCalledExactlyOnceWith(ME, true);
    // 다시 열면 비밀번호는 비어 있다
    click(m.openers[0]!);
    expect(m.input('password').value).toBe('');
  });

  it('실패: 단추 위 한 줄(읽어 주는 alert) + 비밀번호를 비우고 그 칸에 포커스, 창은 그대로', async () => {
    const m = mount();
    m.api.login.mockResolvedValueOnce({ ok: false, error: 'auth' });
    click(m.openers[0]!);
    type(m.input('password'), PW);
    m.submit.focus();
    click(m.submit);
    await settle();
    expect(m.dialog.open).toBe(true);
    expect(m.error.textContent).toBe(ACCOUNT_TEXT.wrongLogin);
    expect(m.input('password').value).toBe('');
    // 단추가 꺼졌으니 초점은 고칠 칸으로
    expect(document.activeElement).toBe(m.input('password'));
    expect(m.storage.map.has(ACCOUNT_KEY)).toBe(false);
    expect(m.signedIn).not.toHaveBeenCalled();
    // 다시 치면 그 한 줄은 글자만 비운다(자리는 그대로 DOM에)
    type(m.input('password'), 'x');
    expect(m.error.textContent).toBe('');
    expect(m.error.isConnected).toBe(true);
  });

  it('보내는 중에 닫아도 늦게 온 성공은 로그인 기억을 쓰고 알린다(shown 거짓 — 초점은 옮기지 않는다)', async () => {
    const m = mount();
    let reply!: (r: ApiResult<AccountAnswer>) => void;
    m.api.login.mockReturnValueOnce(new Promise((r) => (reply = r)));
    click(m.openers[0]!);
    type(m.input('password'), PW);
    click(m.submit);
    click(m.q('[data-login-close]'));
    reply({ ok: true, value: ME });
    await settle();
    expect(JSON.parse(m.storage.map.get(ACCOUNT_KEY)!)).toEqual(ME);
    expect(m.signedIn).toHaveBeenCalledExactlyOnceWith(ME, false);
  });
});
