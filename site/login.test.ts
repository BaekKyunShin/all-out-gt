import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../src/online/api';
import type { AccountAnswer, NickAnswer } from '../src/online/types';
import { ACCOUNT_TEXT, NICK_CHECK_DELAY_MS } from '../src/ui/online/accountModel';
import { loginController, type LoginDeps, type LoginView } from './login';

const ME: AccountAnswer = { id: 7, nickname: 'GT_레이서' };
const PW = 'pass-1234';

/** 답을 붙잡아 두는 약속(보내는 중 꼴을 보고 나중에 푼다). */
function held<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** 서버 흉내 — 부를 때마다 정해 둔 답(없으면 성공 기본값). */
function fakeApi() {
  return {
    nickname: vi.fn<(name: string) => Promise<ApiResult<NickAnswer>>>(async () => ({ ok: true, value: { available: true } })),
    signup: vi.fn<(n: string, p: string) => Promise<ApiResult<AccountAnswer>>>(async () => ({ ok: true, value: ME })),
    login: vi.fn<(n: string, p: string) => Promise<ApiResult<AccountAnswer>>>(async () => ({ ok: true, value: ME })),
  };
}

/** last: 이 기기에서 마지막으로 로그인한 닉네임(null = 처음 온 기기). */
function setup(over: Partial<LoginDeps> = {}, last: string | null = ME.nickname) {
  const api = fakeApi();
  const views: LoginView[] = [];
  const signedIn = vi.fn<(a: AccountAnswer) => void>();
  const c = loginController({ api, lastNickname: () => last ?? undefined, signedIn, render: (v) => views.push({ ...v }), now: () => Date.now(), ...over });
  return { c, api, views, signedIn };
}

/** 미룬 약속(서버 답)이 풀리게 한 차례 돌린다. */
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('loginController — 열기', () => {
  it('랜딩의 로그인 창은 늘 로그인 탭으로 연다: 이 기기에서 로그인한 적이 있으면 닉네임을 미리 채우고 첫 칸은 비밀번호', () => {
    const { c } = setup();
    c.open();
    expect(c.view).toMatchObject({ mode: 'login', nick: ME.nickname, password: '', again: '', busy: false, locked: false });
    expect(c.view.error).toBeUndefined();
    expect(c.firstField()).toBe('password');
  });

  it('처음 온 기기(마지막 닉네임 없음)도 로그인 탭 — 다른 PC에서 만든 계정으로 들어오는 사람이 누른다. 첫 칸은 닉네임', () => {
    const { c } = setup({}, null);
    c.open();
    expect(c.view).toMatchObject({ mode: 'login', nick: '' });
    expect(c.firstField()).toBe('nick');
  });

  it('다시 열면 지난번에 친 비밀번호·실패 한 줄은 지우고 처음 꼴로', async () => {
    const { c, api } = setup();
    api.login.mockResolvedValueOnce({ ok: false, error: 'server' });
    c.open();
    c.input('password', PW, false);
    await c.submit();
    expect(c.view.error).toBe(ACCOUNT_TEXT.server);
    c.close();
    c.open();
    expect(c.view).toMatchObject({ mode: 'login', nick: ME.nickname, password: '' });
    expect(c.view.error).toBeUndefined();
  });
});

describe('loginController — touched(무엇이든 쳤나: 바깥 누르기로 닫지 않는다)', () => {
  it('연 그대로(미리 채운 닉네임 포함)면 거짓, 비밀번호·확인을 쳤거나 닉네임을 바꿨으면 참. 다시 열면 거짓', () => {
    const { c } = setup();
    c.open();
    expect(c.touched()).toBe(false);
    c.input('password', 'x', false);
    expect(c.touched()).toBe(true);
    c.input('password', '', false);
    expect(c.touched()).toBe(false);
    c.input('nick', 'other', false);
    expect(c.touched()).toBe(true);
    c.input('nick', ME.nickname, false);
    c.setMode('signup');
    c.input('again', 'y', false);
    expect(c.touched()).toBe(true);
    c.close();
    c.open();
    expect(c.touched()).toBe(false);
  });
});

describe('loginController — 탭 바꾸기', () => {
  it('미리 채운 내 닉네임 그대로 계정 만들기로 가면 비우고, 비운 채 돌아오면 다시 채운다(nickOnSwitch). 친 닉네임은 그대로', () => {
    const { c, api } = setup();
    c.open();
    c.setMode('signup');
    expect(c.view).toMatchObject({ mode: 'signup', nick: '' });
    c.setMode('login');
    expect(c.view.nick).toBe(ME.nickname);
    c.input('nick', 'newracer', false);
    c.setMode('signup');
    expect(c.view.nick).toBe('newracer');
    // 로그인 탭에서 친 닉네임은 계정 만들기로 오면 바로 묻는다(멈출 일이 없었다)
    expect(api.nickname).toHaveBeenCalledWith('newracer');
  });

  it('보내는 동안에는 탭을 바꾸지 않는다(답이 다른 탭에 붙지 않게)', async () => {
    const { c, api } = setup();
    const answer = held<ApiResult<AccountAnswer>>();
    api.login.mockReturnValueOnce(answer.promise);
    c.open();
    c.input('password', PW, false);
    const sent = c.submit();
    expect(c.view.busy).toBe(true);
    c.setMode('signup');
    expect(c.view.mode).toBe('login');
    answer.resolve({ ok: true, value: ME });
    await sent;
  });
});

describe('loginController — 닉네임 확인(계정 만들기)', () => {
  it('멈춘 뒤 400ms에 묻고, 답이 오면 칸의 상태가 된다', async () => {
    const { c, api } = setup({}, null);
    c.open();
    c.setMode('signup');
    c.input('nick', 'racer01', false);
    await vi.advanceTimersByTimeAsync(NICK_CHECK_DELAY_MS - 1);
    expect(api.nickname).not.toHaveBeenCalled();
    expect(c.view.nickCheck).toEqual({ kind: 'idle' });
    await vi.advanceTimersByTimeAsync(1);
    expect(api.nickname).toHaveBeenCalledWith('racer01');
    await flush();
    expect(c.view.nickCheck).toEqual({ kind: 'ok' });
  });

  it('한글 조합 중에는 묻지 않고, 조합이 끝난 입력부터 잰다', async () => {
    const { c, api } = setup({}, null);
    c.open();
    c.setMode('signup');
    c.input('nick', '레이ㅅ', true);
    await vi.advanceTimersByTimeAsync(NICK_CHECK_DELAY_MS * 3);
    expect(api.nickname).not.toHaveBeenCalled();
    c.input('nick', '레이서', false);
    await vi.advanceTimersByTimeAsync(NICK_CHECK_DELAY_MS);
    expect(api.nickname).toHaveBeenCalledExactlyOnceWith('레이서');
  });

  it('규칙에 걸리면 서버에 묻지 않고 칸 아래 문제로', async () => {
    const { c, api } = setup({}, null);
    c.open();
    c.setMode('signup');
    c.input('nick', 'a', false);
    await vi.advanceTimersByTimeAsync(NICK_CHECK_DELAY_MS);
    expect(api.nickname).not.toHaveBeenCalled();
    expect(c.view.nickCheck).toEqual({ kind: 'problem', problem: 'short' });
  });

  it('묻는 사이 글자가 바뀌면 늦게 온 답을 버린다', async () => {
    const { c, api } = setup({}, null);
    const answer = held<ApiResult<NickAnswer>>();
    api.nickname.mockReturnValueOnce(answer.promise);
    c.open();
    c.setMode('signup');
    c.input('nick', 'racer01', false);
    await vi.advanceTimersByTimeAsync(NICK_CHECK_DELAY_MS);
    expect(c.view.nickCheck).toEqual({ kind: 'checking' });
    c.input('nick', 'racer012', false);
    answer.resolve({ ok: true, value: { available: false, problem: 'taken' } });
    await flush();
    expect(c.view.nickCheck).toEqual({ kind: 'idle' });
  });

  it('창을 닫으면 물을 차례를 버린다', async () => {
    const { c, api } = setup({}, null);
    c.open();
    c.setMode('signup');
    c.input('nick', 'racer01', false);
    c.close();
    await vi.advanceTimersByTimeAsync(NICK_CHECK_DELAY_MS * 2);
    expect(api.nickname).not.toHaveBeenCalled();
  });
});

describe('loginController — Enter', () => {
  it('다 맞으면 보내기, 아니면 고칠 칸(지금 칸이 그 칸이면 다음 칸) — 게임 계정 카드와 같은 규칙(enterTarget)', () => {
    const { c } = setup({}, null);
    c.open();
    c.input('nick', 'racer01', false);
    expect(c.enterTarget('nick')).toBe('password');
    c.input('password', PW, false);
    expect(c.enterTarget('password')).toBe('submit');
  });
});

describe('loginController — 나이 확인(계정 만들기만)', () => {
  it('표시하면 view에 남고 탭을 오가도 그대로지만, 창을 다시 열면 표시가 없다. 표시도 친 것으로 친다(바깥 누르기로 닫지 않는다)', () => {
    const { c } = setup({}, null);
    c.open();
    c.setMode('signup');
    expect([c.view.age, c.touched()]).toEqual([false, false]);
    c.setAge(true);
    expect([c.view.age, c.touched()]).toEqual([true, true]);
    c.setMode('login');
    c.setMode('signup');
    expect(c.view.age).toBe(true);
    c.close();
    c.open();
    expect(c.view.age).toBe(false);
  });

  it('칸을 다 채우면 Enter는 나이 확인으로, 거기서는 표시한 뒤 보내기', async () => {
    const { c } = setup({}, null);
    c.open();
    c.setMode('signup');
    c.input('nick', 'racer01', false);
    await vi.advanceTimersByTimeAsync(NICK_CHECK_DELAY_MS);
    await flush();
    c.input('password', PW, false);
    c.input('again', PW, false);
    expect([c.enterTarget('again'), c.enterTarget('age')]).toEqual(['age', 'check']);
    c.setAge(true);
    expect(c.enterTarget('age')).toBe('submit');
  });
});

describe('loginController — 보내기', () => {
  it('로그인 성공: 친 닉네임·비밀번호를 보내고, 서버가 답한 계정을 알린다(로그인 기억은 받는 쪽이 쓴다)', async () => {
    const { c, api, signedIn, views } = setup();
    c.open();
    c.input('password', PW, false);
    expect(await c.submit()).toBe('ok');
    expect(api.login).toHaveBeenCalledWith(ME.nickname, PW);
    expect(signedIn).toHaveBeenCalledExactlyOnceWith(ME);
    // 보내는 중 꼴을 한 번 그렸다(단추에 진행 막대)
    expect(views.some((v) => v.busy)).toBe(true);
    expect(c.view.busy).toBe(false);
    expect(c.view.password).toBe('');
  });

  it('계정 만들기 성공: 확인 칸까지 맞으면 보낸다', async () => {
    const { c, api, signedIn } = setup({}, null);
    c.open();
    c.setMode('signup');
    c.input('nick', 'racer01', false);
    await vi.advanceTimersByTimeAsync(NICK_CHECK_DELAY_MS);
    await flush();
    c.input('password', PW, false);
    expect(await c.submit()).toBe('ignored'); // 확인 칸이 비었다
    c.input('again', PW, false);
    expect(await c.submit()).toBe('ignored'); // 「만 14세 이상입니다」에 표시하지 않았다
    c.setAge(true);
    expect(await c.submit()).toBe('ok');
    expect(api.signup).toHaveBeenCalledWith('racer01', PW);
    expect(signedIn).toHaveBeenCalledWith(ME);
  });

  it('틀리면 단추 위 한 줄 + 비밀번호를 비운다', async () => {
    const { c, api, signedIn } = setup();
    api.login.mockResolvedValueOnce({ ok: false, error: 'auth' });
    c.open();
    c.input('password', PW, false);
    expect(await c.submit()).toBe('failed');
    expect(c.view).toMatchObject({ error: ACCOUNT_TEXT.wrongLogin, password: '', busy: false });
    expect(signedIn).not.toHaveBeenCalled();
    // 다시 치기 시작하면 그 한 줄은 걷힌다
    c.input('password', 'x', false);
    expect(c.view.error).toBeUndefined();
  });

  it('성공 답에 계정이 없으면(앞단 버그) 서버 오류로 — 틀린 계정으로 로그인 상태를 두지 않는다', async () => {
    const { c, api, signedIn } = setup();
    api.login.mockResolvedValueOnce({ ok: true, value: { nickname: '' } as unknown as AccountAnswer });
    c.open();
    c.input('password', PW, false);
    expect(await c.submit()).toBe('failed');
    expect(c.view.error).toBe(ACCOUNT_TEXT.server);
    expect(signedIn).not.toHaveBeenCalled();
  });

  it('가입 때 닉네임을 거절하면(그사이 남이 가져감) 단추 위가 아니라 닉네임 칸에 알린다', async () => {
    const { c, api } = setup({}, null);
    api.signup.mockResolvedValueOnce({ ok: false, error: 'taken' });
    c.open();
    c.setMode('signup');
    c.input('nick', 'racer01', false);
    await vi.advanceTimersByTimeAsync(NICK_CHECK_DELAY_MS);
    await flush();
    c.input('password', PW, false);
    c.input('again', PW, false);
    c.setAge(true);
    expect(await c.submit()).toBe('failed');
    expect(c.view.nickCheck).toEqual({ kind: 'problem', problem: 'taken' });
    expect(c.view.error).toBeUndefined();
    expect(c.view.password).toBe(PW); // 가입은 비밀번호를 비우지 않는다
  });

  it('횟수 제한: 알려 준 시간 동안 단추를 끄고(그 한 줄), 로그인은 다른 닉네임으로 고치면 풀리고 되돌리면 다시 걸린다. 시간이 지나면 풀린다', async () => {
    const { c, api } = setup();
    api.login.mockResolvedValueOnce({ ok: false, error: 'limited', retryAfterSec: 900 });
    c.open();
    c.input('password', PW, false);
    await c.submit();
    const text = '로그인을 너무 여러 번 시도했습니다. 15분 뒤에 다시 해 주세요';
    expect(c.view).toMatchObject({ locked: true, error: text });
    expect(c.enterTarget('password')).toBeNull();
    expect(await c.submit()).toBe('ignored');
    c.input('nick', 'other', false);
    expect(c.view).toMatchObject({ locked: false });
    expect(c.view.error).toBeUndefined();
    c.input('nick', ME.nickname, false);
    expect(c.view).toMatchObject({ locked: true, error: text });
    // 창을 닫았다 다시 열어도 같은 한도면 그대로(새로 고치기 전까지 이 페이지가 기억한다)
    c.close();
    c.open();
    expect(c.view).toMatchObject({ locked: true, error: text });
    await vi.advanceTimersByTimeAsync(900_000);
    expect(c.view.locked).toBe(false);
    expect(c.view.error).toBeUndefined();
  });

  it('보내는 중에 닫아도 늦게 온 성공은 알린다(서버에서는 이미 로그인했다). 늦은 실패는 버린다', async () => {
    const { c, api, signedIn, views } = setup();
    const ok = held<ApiResult<AccountAnswer>>();
    api.login.mockReturnValueOnce(ok.promise);
    c.open();
    c.input('password', PW, false);
    const sent = c.submit();
    c.close();
    ok.resolve({ ok: true, value: ME });
    await sent;
    expect(signedIn).toHaveBeenCalledWith(ME);

    const bad = held<ApiResult<AccountAnswer>>();
    api.login.mockReturnValueOnce(bad.promise);
    c.open();
    c.input('password', PW, false);
    const again = c.submit();
    c.close();
    const drawn = views.length;
    bad.resolve({ ok: false, error: 'auth' });
    await again;
    expect(views.length).toBe(drawn);
  });
});
