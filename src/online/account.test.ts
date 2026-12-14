import { describe, expect, expectTypeOf, it } from 'vitest';
import type { StorageChange, StorageEventSource, StorageLike } from '../save/store';
import { ACCOUNT_KEY, AccountState, asAccount, LAST_NICK_KEY } from './account';
import type { Api, ApiFailure, ApiResult } from './api';
import type { AccountAnswer } from './types';

class MemStorage implements StorageLike {
  map = new Map<string, string>();
  failWrites = false;
  failReads = false;
  /** setItem·removeItem을 부른 횟수(실패한 것도 센다). */
  writes = 0;
  getItem(k: string): string | null {
    if (this.failReads) throw new Error('SecurityError');
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.writes++;
    if (this.failWrites) throw new DOMException('가득', 'QuotaExceededError');
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.writes++;
    if (this.failWrites) throw new Error('SecurityError');
    this.map.delete(k);
  }
}

/** 계정(번호 + 닉네임). */
const acct = (nickname: string, id = 1): AccountAnswer => ({ id, nickname });
/** 로그인 키에 기억하는 꼴. */
const stored = (nickname: string, id = 1): string => JSON.stringify({ nickname, id });

/** 계정이 기억된 저장소(로그인한 뒤의 꼴 — 로그인 계정과 마지막 닉네임 둘 다). */
function storedAs(nickname: string, id = 1): MemStorage {
  const mem = new MemStorage();
  mem.setItem(ACCOUNT_KEY, stored(nickname, id));
  mem.setItem(LAST_NICK_KEY, JSON.stringify({ nickname }));
  return mem;
}

/** 알림의 닉네임을 차례로 모은다. */
function watch(account: AccountState): { seen: (string | undefined)[]; stop: () => void } {
  const seen: (string | undefined)[] = [];
  const stop = account.subscribe((a) => seen.push(a?.nickname));
  return { seen, stop };
}

const ok = (nickname: string, id = 1): ApiResult<AccountAnswer> => ({ ok: true, value: { id, nickname } });
const fail = (error: ApiFailure): ApiResult<AccountAnswer> => ({ ok: false, error });

/** me()만 있는 가짜 API — 답은 부른 차례대로 resolve로 정해 준다(날아가는 동안을 흉내 낸다). */
function fakeApi(): { api: Pick<Api, 'me'>; calls: number; resolve: (i: number, r: ApiResult<AccountAnswer>) => void } {
  const pending: ((r: ApiResult<AccountAnswer>) => void)[] = [];
  const fake = {
    api: { me: () => new Promise<ApiResult<AccountAnswer>>((res) => pending.push(res)) },
    get calls() {
      return pending.length;
    },
    resolve: (i: number, r: ApiResult<AccountAnswer>) => pending[i](r),
  };
  return fake;
}

/** 바로 답하는 가짜 API. */
const answers = (r: ApiResult<AccountAnswer>): Pick<Api, 'me'> => ({ me: () => Promise.resolve(r) });

/** 다른 탭이 같은 저장소를 바꾼 것처럼 storage 이벤트를 보내는 가짜 window. */
class FakeWindow implements StorageEventSource {
  listeners = new Set<(e: StorageChange) => void>();
  addEventListener(_type: 'storage', fn: (e: StorageChange) => void): void {
    this.listeners.add(fn);
  }
  removeEventListener(_type: 'storage', fn: (e: StorageChange) => void): void {
    this.listeners.delete(fn);
  }
  fire(key: string | null): void {
    for (const fn of this.listeners) fn({ key });
  }
}

describe('asAccount — 서버 답·기억에서 읽은 계정', () => {
  it('번호(1 이상 정수)와 닉네임(비지 않은 글자)이 있으면 그 두 칸만', () => {
    expect(asAccount({ id: 7, nickname: '달리는거북이', extra: 1 })).toEqual({ id: 7, nickname: '달리는거북이' });
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['배열', [7, '김GT']],
    ['글자', '김GT'],
    ['빈 객체', {}],
    ['닉네임 없음', { id: 7 }],
    ['빈 닉네임', { id: 7, nickname: '' }],
    ['공백뿐', { id: 7, nickname: '  ' }],
    ['닉네임이 글자 아님', { id: 7, nickname: 3 }],
    ['번호 없음', { nickname: '김GT' }],
    ['번호가 글자', { id: '7', nickname: '김GT' }],
    ['번호가 0', { id: 0, nickname: '김GT' }],
    ['번호가 정수 아님', { id: 7.5, nickname: '김GT' }],
    ['번호가 너무 큼', { id: 2 ** 53, nickname: '김GT' }],
  ])('%s → 없음(화면은 서버 오류로 다룬다)', (_why, v) => {
    expect(asAccount(v)).toBeUndefined();
  });
});

describe('처음 상태', () => {
  it('기억한 계정(번호 · 닉네임)을 읽는다', () => {
    const account = new AccountState(storedAs('김GT', 7));
    expect(account.nickname).toBe('김GT');
    expect(account.id).toBe(7);
  });

  it('기억이 없으면 로그인 전', () => {
    const account = new AccountState(new MemStorage());
    expect(account.nickname).toBeUndefined();
    expect(account.id).toBeUndefined();
  });

  it('번호 없는 옛 꼴(`{"nickname":…}` — 개발 계정뿐)은 로그인 전으로 읽는다 — 마지막 닉네임(로그인 탭 미리 채우기)은 그대로', () => {
    const mem = new MemStorage();
    mem.setItem(ACCOUNT_KEY, JSON.stringify({ nickname: '김GT' }));
    mem.setItem(LAST_NICK_KEY, JSON.stringify({ nickname: '김GT' }));
    const account = new AccountState(mem);
    expect(account.nickname).toBeUndefined();
    expect(account.id).toBeUndefined();
    expect(account.lastNickname).toBe('김GT');
  });

  it.each([
    ['JSON 아님', '{not json'],
    ['글자만', '"김GT"'],
    ['null', 'null'],
    ['배열', '["김GT"]'],
    ['닉네임 없음', '{}'],
    ['닉네임이 글자 아님', '{"nickname":3,"id":1}'],
    ['빈 닉네임', '{"nickname":"","id":1}'],
    ['공백뿐', '{"nickname":"   ","id":1}'],
    ['번호 없음(옛 꼴)', '{"nickname":"김GT"}'],
    ['번호가 글자', '{"nickname":"김GT","id":"1"}'],
    ['번호가 정수 아님', '{"nickname":"김GT","id":1.5}'],
    ['번호가 0', '{"nickname":"김GT","id":0}'],
    ['번호가 음수', '{"nickname":"김GT","id":-3}'],
  ])('기억의 모양이 틀리면(%s) 로그인 전으로 보되 지우지는 않는다(배포 뒤 옛 탭·새 탭의 저장 꼴이 다를 수 있다)', (_why, raw) => {
    const mem = new MemStorage();
    mem.setItem(ACCOUNT_KEY, raw);
    mem.writes = 0;
    expect(new AccountState(mem).nickname).toBeUndefined();
    expect(mem.getItem(ACCOUNT_KEY)).toBe(raw);
    expect(mem.writes).toBe(0);
  });

  it('저장소를 읽을 수 없으면 로그인 전', () => {
    const mem = storedAs('김GT');
    mem.failReads = true;
    expect(new AccountState(mem).nickname).toBeUndefined();
  });
});

describe('set · clear', () => {
  it('set은 계정(닉네임 · 번호)을 작은 JSON으로 저장하고 알린다 — 다시 열어도 남는다', () => {
    const mem = new MemStorage();
    const account = new AccountState(mem);
    const got: (AccountAnswer | undefined)[] = [];
    account.subscribe((a) => got.push(a));
    account.set(acct('김GT', 7));
    expect(account.nickname).toBe('김GT');
    expect(account.id).toBe(7);
    expect(mem.getItem(ACCOUNT_KEY)).toBe('{"nickname":"김GT","id":7}');
    expect(got).toEqual([{ id: 7, nickname: '김GT' }]);
    const again = new AccountState(mem);
    expect([again.id, again.nickname]).toEqual([7, '김GT']);
  });

  it('답에 덧붙은 칸은 기억하지 않는다(번호 · 닉네임만)', () => {
    const mem = new MemStorage();
    new AccountState(mem).set({ ...acct('김GT'), extra: 'x' } as AccountAnswer);
    expect(mem.getItem(ACCOUNT_KEY)).toBe('{"nickname":"김GT","id":1}');
  });

  it('닉네임이 같아도 번호가 다르면(지운 계정의 닉네임을 다시 쓴 다른 계정) 바뀐 것 — 저장하고 알린다', () => {
    const mem = storedAs('김GT', 1);
    const account = new AccountState(mem);
    const { seen } = watch(account);
    account.set(acct('김GT', 2));
    expect(account.id).toBe(2);
    expect(mem.getItem(ACCOUNT_KEY)).toBe('{"nickname":"김GT","id":2}');
    expect(seen).toEqual(['김GT']);
  });

  it('clear는 키를 지우고 undefined를 알린다', () => {
    const mem = storedAs('김GT');
    const account = new AccountState(mem);
    const { seen } = watch(account);
    account.clear();
    expect(account.nickname).toBeUndefined();
    expect(account.id).toBeUndefined();
    expect(mem.map.has(ACCOUNT_KEY)).toBe(false);
    expect(seen).toEqual([undefined]);
  });

  it('바뀔 때만 저장소에 쓴다(같은 값의 set·clear는 쓰지 않는다)', () => {
    const mem = storedAs('김GT');
    mem.writes = 0;
    const account = new AccountState(mem);
    account.set(acct('김GT'));
    expect(mem.writes).toBe(0);
    account.clear();
    expect(mem.writes).toBe(1);
    account.clear();
    expect(mem.writes).toBe(1);
  });

  it('같은 값이면 알리지 않는다', () => {
    const account = new AccountState(storedAs('김GT'));
    const { seen } = watch(account);
    account.set(acct('김GT'));
    account.clear();
    account.clear();
    expect(seen).toEqual([undefined]);
  });

  it('구독을 끊으면 더는 알리지 않는다', () => {
    const account = new AccountState(new MemStorage());
    const { seen, stop } = watch(account);
    account.set(acct('김GT'));
    stop();
    account.clear();
    expect(seen).toEqual(['김GT']);
  });

  it('쓰기가 실패해도(용량·차단) 메모리 값은 바뀌고 알린다', () => {
    const mem = new MemStorage();
    mem.failWrites = true;
    const account = new AccountState(mem);
    const { seen } = watch(account);
    account.set(acct('김GT'));
    expect(account.nickname).toBe('김GT');
    account.clear();
    expect(account.nickname).toBeUndefined();
    expect(seen).toEqual(['김GT', undefined]);
  });

  it('저장소가 없으면 메모리에만 둔다', () => {
    const account = new AccountState(null);
    expect(account.nickname).toBeUndefined();
    account.set(acct('김GT'));
    expect(account.nickname).toBe('김GT');
  });

  it('빈 닉네임·틀린 번호는 받지 않는다(부른 쪽 버그 — 기억이 깨지지 않게)', () => {
    const account = new AccountState(storedAs('김GT'));
    for (const bad of [acct(''), acct('  '), acct('나', 0), acct('나', 1.5), acct('나', NaN), { nickname: '나' } as AccountAnswer]) {
      expect(() => account.set(bad), JSON.stringify(bad)).toThrow();
    }
    expect([account.id, account.nickname]).toEqual([1, '김GT']);
  });

  it('구독자가 던지면 오류는 부른 쪽으로 가지만, 값·저장은 이미 바뀌어 있다(SaveStore와 같다)', () => {
    const mem = new MemStorage();
    const account = new AccountState(mem);
    account.subscribe(() => {
      throw new Error('화면 버그');
    });
    expect(() => account.set(acct('김GT'))).toThrow('화면 버그');
    expect(account.nickname).toBe('김GT');
    expect(mem.getItem(ACCOUNT_KEY)).toBe('{"nickname":"김GT","id":1}');
  });
});

describe('refresh — 서버(me)로 맞추기', () => {
  it('서버 닉네임이 기억과 같으면 그대로(알림 없음)', async () => {
    const account = new AccountState(storedAs('김GT'));
    const { seen } = watch(account);
    await account.refresh(answers(ok('김GT')));
    expect(account.nickname).toBe('김GT');
    expect(seen).toEqual([]);
  });

  it('서버 닉네임이 다르면(다른 기기에서 로그인·대소문자만 다름) 서버 것으로 바꾼다', async () => {
    const mem = storedAs('kimgt');
    const account = new AccountState(mem);
    const { seen } = watch(account);
    await account.refresh(answers(ok('KimGT')));
    expect(account.nickname).toBe('KimGT');
    expect(seen).toEqual(['KimGT']);
    expect(new AccountState(mem).nickname).toBe('KimGT');
  });

  it('기억이 없어도 서버가 로그인이라 하면 그 계정으로(번호까지)', async () => {
    const mem = new MemStorage();
    const account = new AccountState(mem);
    await account.refresh(answers(ok('김GT', 7)));
    expect([account.id, account.nickname]).toEqual([7, '김GT']);
    expect(mem.getItem(ACCOUNT_KEY)).toBe('{"nickname":"김GT","id":7}');
  });

  it('서버 번호가 기억과 다르면(같은 닉네임의 다른 계정) 서버 것으로 바꾸고 알린다', async () => {
    const mem = storedAs('김GT', 1);
    const account = new AccountState(mem);
    const { seen } = watch(account);
    await account.refresh(answers(ok('김GT', 9)));
    expect(account.id).toBe(9);
    expect(seen).toEqual(['김GT']);
    expect(new AccountState(mem).id).toBe(9);
  });

  it('auth(로그인이 풀림)면 지운다', async () => {
    const mem = storedAs('김GT');
    const account = new AccountState(mem);
    const { seen } = watch(account);
    await account.refresh(answers(fail('auth')));
    expect(account.nickname).toBeUndefined();
    expect(mem.map.has(ACCOUNT_KEY)).toBe(false);
    expect(seen).toEqual([undefined]);
  });

  it.each<ApiFailure>(['offline', 'server', 'limited', 'version'])('%s면 기억한 닉네임을 그대로 둔다', async (error) => {
    const account = new AccountState(storedAs('김GT'));
    const { seen } = watch(account);
    await account.refresh(answers(fail(error)));
    expect(account.nickname).toBe('김GT');
    expect(seen).toEqual([]);
  });

  it('성공 답의 닉네임이 글자가 아니거나 비었거나, 번호가 없거나 틀리면 그대로 둔다', async () => {
    const account = new AccountState(storedAs('김GT'));
    const { seen } = watch(account);
    for (const value of [{}, { nickname: '다른닉' }, { nickname: '다른닉', id: '2' }, { nickname: '다른닉', id: -2 }] as AccountAnswer[]) {
      await account.refresh({ me: () => Promise.resolve({ ok: true, value }) });
    }
    await account.refresh(answers(ok('')));
    expect([account.id, account.nickname]).toEqual([1, '김GT']);
    expect(seen).toEqual([]);
  });

  it('날아가는 동안 화면이 로그인하면(set) 늦게 온 답을 버린다', async () => {
    const account = new AccountState(new MemStorage());
    const f = fakeApi();
    const done = account.refresh(f.api);
    account.set(acct('새닉'));
    f.resolve(0, ok('옛닉', 2));
    await done;
    expect(account.nickname).toBe('새닉');
  });

  it('날아가는 동안 로그아웃하면(clear) 늦게 온 성공 답이 되살리지 않는다', async () => {
    const account = new AccountState(storedAs('김GT'));
    const f = fakeApi();
    const done = account.refresh(f.api);
    account.clear();
    f.resolve(0, ok('김GT'));
    await done;
    expect(account.nickname).toBeUndefined();
  });

  it('날아가는 동안 같은 계정으로 다시 로그인해도 늦게 온 auth 답이 지우지 않는다', async () => {
    // 기억은 남았지만 열쇠가 만료된 채 시작 → me가 날아가는 동안 같은 계정으로 로그인(값은 그대로라 알림은 없다)
    const account = new AccountState(storedAs('김GT'));
    const f = fakeApi();
    const done = account.refresh(f.api);
    account.set(acct('김GT'));
    f.resolve(0, fail('auth'));
    await done;
    expect(account.nickname).toBe('김GT');
  });

  it('날아가는 동안 다른 탭이 바꾸면 늦게 온 답을 버린다', async () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const account = new AccountState(mem);
    account.listen(win);
    const f = fakeApi();
    const done = account.refresh(f.api);
    mem.setItem(ACCOUNT_KEY, stored('김GT'));
    win.fire(ACCOUNT_KEY);
    f.resolve(0, fail('auth'));
    await done;
    expect(account.nickname).toBe('김GT');
    expect(mem.getItem(ACCOUNT_KEY)).toBe('{"nickname":"김GT","id":1}');
  });

  it('두 번 부르면 나중에 부른 것만 반영한다(먼저 부른 답이 늦게 와도)', async () => {
    const account = new AccountState(new MemStorage());
    const f = fakeApi();
    const first = account.refresh(f.api);
    const second = account.refresh(f.api);
    expect(f.calls).toBe(2);
    f.resolve(1, ok('나중'));
    await second;
    f.resolve(0, fail('auth'));
    await first;
    expect(account.nickname).toBe('나중');
  });
});

describe('다른 탭(storage 이벤트)', () => {
  it('브라우저 window를 그대로 넘길 수 있다', () => {
    expectTypeOf<Window>().toExtend<StorageEventSource>();
  });

  it('다른 탭이 로그인하면 그 계정을 번호까지 알린다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const account = new AccountState(mem);
    account.listen(win);
    const got: (AccountAnswer | undefined)[] = [];
    account.subscribe((a) => got.push(a));
    mem.setItem(ACCOUNT_KEY, stored('김GT', 7));
    win.fire(ACCOUNT_KEY);
    expect([account.id, account.nickname]).toEqual([7, '김GT']);
    expect(got).toEqual([{ id: 7, nickname: '김GT' }]);
  });

  it('다른 탭이 같은 닉네임의 다른 계정으로 로그인해도(번호만 다름) 따라가 알린다', () => {
    const mem = storedAs('김GT', 1);
    const win = new FakeWindow();
    const account = new AccountState(mem);
    account.listen(win);
    const { seen } = watch(account);
    mem.setItem(ACCOUNT_KEY, stored('김GT', 2));
    win.fire(ACCOUNT_KEY);
    expect(account.id).toBe(2);
    expect(seen).toEqual(['김GT']);
  });

  it('다른 탭이 로그아웃하면 지운 것을 알린다', () => {
    const mem = storedAs('김GT');
    const win = new FakeWindow();
    const account = new AccountState(mem);
    account.listen(win);
    const { seen } = watch(account);
    mem.removeItem(ACCOUNT_KEY);
    win.fire(ACCOUNT_KEY);
    expect(account.nickname).toBeUndefined();
    expect(seen).toEqual([undefined]);
  });

  it('저장소 전체를 비우면(key null) 로그인 전으로', () => {
    const mem = storedAs('김GT');
    const win = new FakeWindow();
    const account = new AccountState(mem);
    account.listen(win);
    const { seen } = watch(account);
    mem.map.clear();
    win.fire(null);
    expect(account.nickname).toBeUndefined();
    expect(seen).toEqual([undefined]);
  });

  it('다른 키의 이벤트는 무시한다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const account = new AccountState(mem);
    account.listen(win);
    const { seen } = watch(account);
    mem.setItem(ACCOUNT_KEY, stored('김GT'));
    win.fire('apex-overdrive:save');
    expect(account.nickname).toBeUndefined();
    expect(seen).toEqual([]);
  });

  it('다시 읽은 값이 같으면 알리지 않는다', () => {
    const mem = storedAs('김GT');
    const win = new FakeWindow();
    const account = new AccountState(mem);
    account.listen(win);
    const { seen } = watch(account);
    win.fire(ACCOUNT_KEY);
    expect(seen).toEqual([]);
  });

  it('다른 탭의 바뀜을 따라갈 때 저장소에 다시 쓰지 않는다(모양이 틀린 값도 그대로 둔다)', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const account = new AccountState(mem);
    account.listen(win);
    const otherTab = (raw: string | null): void => {
      if (raw === null) mem.map.delete(ACCOUNT_KEY);
      else mem.map.set(ACCOUNT_KEY, raw);
      win.fire(ACCOUNT_KEY);
    };
    otherTab(stored('김GT'));
    otherTab(null);
    otherTab('{"nick":"새 꼴"}');
    expect(account.nickname).toBeUndefined();
    mem.map.set(ACCOUNT_KEY, stored('김GT'));
    mem.map.delete('apex-overdrive:save');
    win.fire(null);
    expect(account.nickname).toBe('김GT');
    expect(mem.writes).toBe(0);
    expect(mem.getItem(ACCOUNT_KEY)).toBe('{"nickname":"김GT","id":1}');
  });

  it('듣기를 끊으면 무시한다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const account = new AccountState(mem);
    const stop = account.listen(win);
    stop();
    expect(win.listeners.size).toBe(0);
    mem.setItem(ACCOUNT_KEY, stored('김GT'));
    win.fire(ACCOUNT_KEY);
    expect(account.nickname).toBeUndefined();
  });

  it('알림의 둘째 값으로 어디서 바뀌었는지 알린다: 다른 탭이면 otherTab, 이 탭의 set·clear·refresh면 here', async () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const account = new AccountState(mem);
    account.listen(win);
    const from: [AccountAnswer | undefined, string][] = [];
    account.subscribe((a, where) => from.push([a, where]));
    mem.setItem(ACCOUNT_KEY, stored('김GT', 1));
    win.fire(ACCOUNT_KEY);
    account.clear();
    account.set(acct('박GT', 2));
    mem.removeItem(ACCOUNT_KEY);
    win.fire(null);
    await account.refresh(answers(ok('최GT', 3)));
    expect(from).toEqual([
      [acct('김GT', 1), 'otherTab'],
      [undefined, 'here'],
      [acct('박GT', 2), 'here'],
      [undefined, 'otherTab'],
      [acct('최GT', 3), 'here'],
    ]);
  });
});

describe('stamp · clearIf — 보낼 때의 상태가 그대로일 때만 지우기(늦게 온 auth 답)', () => {
  /** 답하지 않는 me — refresh를 부르기만 한다. */
  const silent: Pick<Api, 'me'> = { me: () => new Promise<ApiResult<AccountAnswer>>(() => {}) };

  it('표식을 받은 뒤 아무 일도 없었으면 지우고 참', () => {
    const mem = storedAs('김GT');
    const account = new AccountState(mem);
    const { seen } = watch(account);
    const stamp = account.stamp();
    expect(account.clearIf(stamp)).toBe(true);
    expect(account.nickname).toBeUndefined();
    expect(mem.map.has(ACCOUNT_KEY)).toBe(false);
    expect(seen).toEqual([undefined]);
  });

  it('표식을 받기만 해서는 아무것도 바뀌지 않는다(알림·쓰기 없음)', () => {
    const mem = storedAs('김GT');
    mem.writes = 0;
    const account = new AccountState(mem);
    const { seen } = watch(account);
    account.stamp();
    account.stamp();
    expect(account.nickname).toBe('김GT');
    expect(seen).toEqual([]);
    expect(mem.writes).toBe(0);
  });

  it.each<[string, (a: AccountState) => void]>([
    ['다른 계정으로 로그인', (a) => a.set(acct('다른닉', 2))],
    ['같은 계정으로 다시 로그인(값은 그대로)', (a) => a.set(acct('김GT'))],
    ['로그아웃 뒤 다시 로그인', (a) => (a.clear(), a.set(acct('김GT')))],
    ['서버에 다시 맞추기(refresh)', (a) => void a.refresh(silent)],
  ])('표식을 받은 뒤 %s 했으면 지우지 않고 거짓', (_why, change) => {
    const account = new AccountState(storedAs('김GT'));
    const stamp = account.stamp();
    change(account);
    const now = account.nickname;
    expect(account.clearIf(stamp)).toBe(false);
    expect(account.nickname).toBe(now);
    expect(now).toBeDefined();
  });

  it('표식을 받은 뒤 다른 탭이 로그인을 바꿨으면 지우지 않는다', () => {
    const mem = storedAs('김GT');
    const win = new FakeWindow();
    const account = new AccountState(mem);
    account.listen(win);
    const stamp = account.stamp();
    mem.setItem(ACCOUNT_KEY, stored('다른닉', 2));
    win.fire(ACCOUNT_KEY);
    expect(account.clearIf(stamp)).toBe(false);
    expect(account.nickname).toBe('다른닉');
  });

  it('지운 뒤에는 옛 표식이 다시 지우지 못한다(다시 로그인한 것을 지키게)', () => {
    const account = new AccountState(storedAs('김GT'));
    const stamp = account.stamp();
    expect(account.clearIf(stamp)).toBe(true);
    account.set(acct('김GT'));
    expect(account.clearIf(stamp)).toBe(false);
    expect(account.nickname).toBe('김GT');
  });
});

describe('마지막 닉네임 — 로그인 카드를 열면 로그인 탭에 미리 채운다(로그아웃 뒤에도 남는다)', () => {
  /** 마지막 닉네임만 기억된 저장소(로그아웃한 뒤의 꼴). */
  function lastOnly(nickname: string): MemStorage {
    const mem = new MemStorage();
    mem.setItem(LAST_NICK_KEY, JSON.stringify({ nickname }));
    return mem;
  }

  it('이 기기에서 로그인한 적이 없으면 없다', () => {
    expect(new AccountState(new MemStorage()).lastNickname).toBeUndefined();
  });

  it('로그인 키와 따로 둔다(그 키의 다른 탭 따라가기 규칙을 건드리지 않게) — 저장 키 접두어는 옛 이름 그대로', () => {
    expect(LAST_NICK_KEY).not.toBe(ACCOUNT_KEY);
    expect(LAST_NICK_KEY.startsWith('apex-overdrive:')).toBe(true);
  });

  it('로그인(set)하면 기억하고, 다시 열어도 남는다', () => {
    const mem = new MemStorage();
    const account = new AccountState(mem);
    account.set(acct('김GT'));
    expect(account.lastNickname).toBe('김GT');
    expect(mem.getItem(LAST_NICK_KEY)).toBe('{"nickname":"김GT"}');
    expect(new AccountState(mem).lastNickname).toBe('김GT');
  });

  it('다른 닉네임으로 로그인하면 그것으로 바뀐다', () => {
    const mem = storedAs('김GT');
    const account = new AccountState(mem);
    account.set(acct('다른닉', 2));
    expect(account.lastNickname).toBe('다른닉');
    expect(new AccountState(mem).lastNickname).toBe('다른닉');
  });

  it('로그아웃(clear)해도 남는다 — 로그인 키만 지운다', () => {
    const mem = storedAs('김GT');
    const account = new AccountState(mem);
    account.clear();
    expect(account.nickname).toBeUndefined();
    expect(account.lastNickname).toBe('김GT');
    expect(mem.map.has(ACCOUNT_KEY)).toBe(false);
    const again = new AccountState(mem);
    expect(again.nickname).toBeUndefined();
    expect(again.lastNickname).toBe('김GT');
  });

  it('로그인이 풀려도(refresh의 auth · clearIf) 남는다', async () => {
    const account = new AccountState(storedAs('김GT'));
    await account.refresh(answers(fail('auth')));
    expect(account.lastNickname).toBe('김GT');
    const other = new AccountState(storedAs('김GT'));
    other.clearIf(other.stamp());
    expect(other.lastNickname).toBe('김GT');
  });

  it('계정을 지우면(clear forget) 잊는다 — 로그아웃도 함께', () => {
    const mem = storedAs('김GT');
    const account = new AccountState(mem);
    const { seen } = watch(account);
    account.clear({ forget: true });
    expect(account.nickname).toBeUndefined();
    expect(account.lastNickname).toBeUndefined();
    expect(mem.map.has(ACCOUNT_KEY)).toBe(false);
    expect(mem.map.has(LAST_NICK_KEY)).toBe(false);
    expect(seen).toEqual([undefined]);
    expect(new AccountState(mem).lastNickname).toBeUndefined();
  });

  it('로그아웃한 뒤에도 잊을 수 있다(알림은 없다 — 로그인 상태는 그대로)', () => {
    const mem = lastOnly('김GT');
    const account = new AccountState(mem);
    const { seen } = watch(account);
    account.clear({ forget: true });
    expect(account.lastNickname).toBeUndefined();
    expect(mem.map.has(LAST_NICK_KEY)).toBe(false);
    expect(seen).toEqual([]);
  });

  it('잊은 뒤 알림을 받는 구독자도 잊은 것을 본다(알리기 전에 잊는다)', () => {
    const account = new AccountState(storedAs('김GT'));
    let lastSeen: string | undefined = 'none';
    account.subscribe(() => (lastSeen = account.lastNickname));
    account.clear({ forget: true });
    expect(lastSeen).toBeUndefined();
  });

  it('로그인을 알리는 구독자는 새 마지막 닉네임을 본다(알리기 전에 기억한다)', () => {
    const account = new AccountState(new MemStorage());
    let lastSeen: string | undefined;
    account.subscribe(() => (lastSeen = account.lastNickname));
    account.set(acct('김GT'));
    expect(lastSeen).toBe('김GT');
  });

  it('서버에 맞춘 닉네임(refresh 성공)도 기억한다', async () => {
    const mem = lastOnly('kimgt');
    const account = new AccountState(mem);
    await account.refresh(answers(ok('KimGT')));
    expect(account.lastNickname).toBe('KimGT');
    expect(new AccountState(mem).lastNickname).toBe('KimGT');
  });

  it('바뀔 때만 쓴다(같은 닉네임으로 다시 로그인해도 쓰지 않는다)', () => {
    const mem = lastOnly('김GT');
    mem.writes = 0;
    const account = new AccountState(mem);
    account.set(acct('김GT'));
    expect(mem.writes).toBe(1); // 로그인 키 하나
    account.clear();
    account.set(acct('김GT'));
    expect(mem.writes).toBe(3); // 로그인 키 지우기 · 쓰기
  });

  it.each([
    ['JSON 아님', '{not json'],
    ['닉네임 없음', '{}'],
    ['빈 닉네임', '{"nickname":""}'],
  ])('모양이 틀리면(%s) 없는 것으로 보되 지우지는 않는다', (_why, raw) => {
    const mem = new MemStorage();
    mem.setItem(LAST_NICK_KEY, raw);
    mem.writes = 0;
    expect(new AccountState(mem).lastNickname).toBeUndefined();
    expect(mem.getItem(LAST_NICK_KEY)).toBe(raw);
    expect(mem.writes).toBe(0);
  });

  it('쓰기가 실패해도(용량·차단) 이 실행 동안은 메모리에 남는다', () => {
    const mem = new MemStorage();
    mem.failWrites = true;
    const account = new AccountState(mem);
    account.set(acct('김GT'));
    account.clear();
    expect(account.lastNickname).toBe('김GT');
    account.clear({ forget: true });
    expect(account.lastNickname).toBeUndefined();
  });

  it('저장소가 없으면 메모리에만 둔다', () => {
    const account = new AccountState(null);
    account.set(acct('김GT'));
    account.clear();
    expect(account.lastNickname).toBe('김GT');
  });

  it('저장소를 읽을 수 없으면 없다', () => {
    const mem = lastOnly('김GT');
    mem.failReads = true;
    expect(new AccountState(mem).lastNickname).toBeUndefined();
  });

  describe('다른 탭', () => {
    it('다른 탭이 계정을 지우면(마지막 닉네임 키가 지워짐) 따라 잊고, 저장소에 쓰지 않는다', () => {
      const mem = storedAs('김GT');
      const win = new FakeWindow();
      const account = new AccountState(mem);
      account.listen(win);
      mem.writes = 0;
      mem.map.delete(ACCOUNT_KEY);
      win.fire(ACCOUNT_KEY);
      mem.map.delete(LAST_NICK_KEY);
      win.fire(LAST_NICK_KEY);
      expect(account.nickname).toBeUndefined();
      expect(account.lastNickname).toBeUndefined();
      expect(mem.writes).toBe(0);
    });

    it('다른 탭이 로그인하면 그 닉네임을 기억한다', () => {
      const mem = new MemStorage();
      const win = new FakeWindow();
      const account = new AccountState(mem);
      account.listen(win);
      mem.map.set(LAST_NICK_KEY, JSON.stringify({ nickname: '김GT' }));
      win.fire(LAST_NICK_KEY);
      expect(account.lastNickname).toBe('김GT');
    });

    it('저장소 전체를 비우면(key null) 잊는다', () => {
      const mem = storedAs('김GT');
      const win = new FakeWindow();
      const account = new AccountState(mem);
      account.listen(win);
      mem.map.clear();
      win.fire(null);
      expect(account.lastNickname).toBeUndefined();
    });

    it('마지막 닉네임만 바뀐 이벤트는 로그인 상태를 건드리지 않는다(알림 없음 · 표식 그대로)', () => {
      const mem = storedAs('김GT');
      const win = new FakeWindow();
      const account = new AccountState(mem);
      account.listen(win);
      const { seen } = watch(account);
      const stamp = account.stamp();
      mem.map.set(LAST_NICK_KEY, JSON.stringify({ nickname: '다른닉' }));
      win.fire(LAST_NICK_KEY);
      expect(seen).toEqual([]);
      expect(account.nickname).toBe('김GT');
      expect(account.clearIf(stamp)).toBe(true);
    });
  });
});
