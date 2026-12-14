import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_KEY, AccountState } from '../online/account';
import type { Api } from '../online/api';
import type { AccountAnswer, RankState } from '../online/types';
import { defaultSave, type StorageChange, type StorageEventSource, type StorageLike } from '../save/store';
import type { RunRef } from '../online/uploader';
import { afterLogin, followOtherTabLogin, launchFor, skipsMenu, syncOnline, uploadedCourses } from './App';
import type { ResultBoardState } from './challengeRank';
import { parseLaunchParams } from './launchParams';

describe('skipsMenu', () => {
  it('주소에 레이스 옵션이 없으면 메뉴부터', () => {
    expect(skipsMenu(parseLaunchParams(''), '')).toBe(false);
    expect(skipsMenu(parseLaunchParams('?quality=low'), '?quality=low')).toBe(false);
    expect(skipsMenu(parseLaunchParams('?perfcheck=slow'), '?perfcheck=slow')).toBe(false);
    // keepinputs는 자동 주행 판의 조작 기록 스위치일 뿐 레이스 옵션이 아니다.
    expect(skipsMenu(parseLaunchParams('?keepinputs=1'), '?keepinputs=1')).toBe(false);
  });

  it('시험·개발용 옵션이 있으면 바로 레이스', () => {
    for (const q of ['?autopilot=1', '?car=mazda-rx7', '?paint=2366c4', '?tod=night', '?laps=1', '?ai=0', '?autostart=1', '?mode=challenge']) {
      expect(skipsMenu(parseLaunchParams(q), q), q).toBe(true);
    }
  });
});

describe('launchFor', () => {
  it('그래픽 품질: 주소에 없으면 저장된 설정(설정 메뉴에서 고른 것), 있으면 주소 값', () => {
    const save = defaultSave();
    save.settings.quality = 'medium';
    expect(launchFor(parseLaunchParams(''), false, save).quality).toBe('medium');
    expect(launchFor(parseLaunchParams('?ai=3'), true, save).quality).toBe('medium');
    expect(launchFor(parseLaunchParams('?quality=low'), false, save).quality).toBe('low');
  });

  it('메뉴로 시작하면 마지막으로 고른 차·조건, 바로 달리면 주소 그대로', () => {
    const save = defaultSave();
    save.last.carId = 'mazda-rx7';
    save.last.timeOfDay = 'night';
    const menu = launchFor(parseLaunchParams('?quality=low'), false, save);
    expect(menu.car).toBe('mazda-rx7');
    expect(menu.timeOfDay).toBe('night');
    const direct = launchFor(parseLaunchParams('?tod=day'), true, save);
    expect(direct.car).toBeUndefined();
    expect(direct.timeOfDay).toBe('day');
  });

  it('메뉴로 시작하면 저장된 차 색으로 배경 차를 칠한다(새로 고쳐도 차고에서 고른 색 그대로)', () => {
    const save = defaultSave();
    save.last.carId = 'lamborghini-aventador-svj';
    save.last.paint = 0x2366c4;
    expect(launchFor(parseLaunchParams(''), false, save).paint).toBe(0x2366c4);
    // 색을 고른 적이 없으면 모델 원래 색
    expect(launchFor(parseLaunchParams(''), false, defaultSave()).paint).toBeUndefined();
  });

  it('바로 달리면 차 색도 주소 그대로(저장된 색은 저장된 차의 것이라 쓰지 않는다)', () => {
    const save = defaultSave();
    save.last.paint = 0x2366c4;
    expect(launchFor(parseLaunchParams('?car=mazda-rx7'), true, save).paint).toBeUndefined();
    expect(launchFor(parseLaunchParams('?car=mazda-rx7&paint=b5121b'), true, save).paint).toBe(0xb5121b);
  });

  it('메뉴로 시작하면 마지막으로 고른 트랙으로 배경을 짓고, 바로 달리면 주소의 트랙', () => {
    const save = defaultSave();
    save.last.trackId = 'coast';
    expect(launchFor(parseLaunchParams(''), false, save).track).toBe('coast');
    expect(launchFor(parseLaunchParams('?track=city'), true, save).track).toBe('city');
    // 바로 달리면서 트랙을 주지 않으면 기본 트랙(저장값을 쓰지 않는다)
    expect(launchFor(parseLaunchParams('?autopilot=1'), true, save).track).toBeUndefined();
  });
});

describe('syncOnline(시작할 때 로그인 상태를 서버에 맞추고 못 올린 기록을 올린다)', () => {
  const api = {} as Pick<Api, 'me'>;
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** 기억한 닉네임 + 답을 손으로 주는 refresh. */
  function fakeAccount(nickname: string | undefined) {
    const order: string[] = [];
    let settle: { ok: () => void; fail: (e: unknown) => void } | undefined;
    const account = {
      nickname,
      refresh: vi.fn(
        () =>
          new Promise<void>((ok, fail) => {
            order.push('refresh');
            settle = { ok, fail };
          }),
      ),
    };
    const uploader = {
      flush: vi.fn(() => {
        order.push('flush');
        return Promise.resolve();
      }),
    };
    return { account, uploader, order, settle: () => settle! };
  }

  it('로그인을 기억하고 있으면 서버에 맞춘 뒤 못 올린 기록을 올린다(맞추기가 끝나기 전에는 올리지 않는다)', async () => {
    const f = fakeAccount('달리는사람');
    const done = syncOnline(f.account, api, f.uploader);
    expect(f.account.refresh).toHaveBeenCalledWith(api);
    expect(f.order).toEqual(['refresh']);
    f.settle().ok();
    await done;
    expect(f.order).toEqual(['refresh', 'flush']);
  });

  it('맞추기가 거절돼도(계정 구독자가 던짐) 올리기는 돌고, 오류는 남기되 처리 안 된 거절은 남지 않는다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const f = fakeAccount('달리는사람');
    const done = syncOnline(f.account, api, f.uploader);
    f.settle().fail(new Error('구독자 버그'));
    await expect(done).resolves.toBeUndefined();
    expect(f.order).toEqual(['refresh', 'flush']);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('올리기가 거절해도 처리 안 된 거절은 남지 않는다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const f = fakeAccount('달리는사람');
    f.uploader.flush.mockImplementation(() => Promise.reject(new Error('올리기 버그')));
    const done = syncOnline(f.account, api, f.uploader);
    f.settle().ok();
    await expect(done).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('로그인을 기억하지 않으면(로그인 전) 서버에 묻지 않는다 — 401 답이 요청마다 콘솔 오류 줄을 남긴다', async () => {
    const f = fakeAccount(undefined);
    await syncOnline(f.account, api, f.uploader);
    expect(f.account.refresh).not.toHaveBeenCalled();
    expect(f.uploader.flush).not.toHaveBeenCalled();
  });
});

describe('afterLogin(계정 화면에서 로그인·계정 만들기에 성공한 뒤)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const RUN: RunRef = { trackId: 'coast', surface: 'dry', carId: 'mazda-rx7', lapMs: 92_410 };

  function fakes(run: RunRef | undefined) {
    const order: string[] = [];
    const game = {
      onlineLoggedIn: vi.fn(() => void order.push('loggedIn')),
      onlineRun: vi.fn(() => {
        order.push('run');
        return run;
      }),
    };
    const uploader = {
      flush: vi.fn((_first?: RunRef) => {
        order.push('flush');
        return Promise.resolve();
      }),
    };
    return { game, uploader, order };
  }

  it('결과 판을 「확인 중」으로 바꾼 뒤 결과 판의 판부터 올린다(계획 4부 — 순서)', () => {
    const f = fakes(RUN);
    afterLogin(f.game, f.uploader);
    expect(f.order).toEqual(['loggedIn', 'run', 'flush']);
    expect(f.uploader.flush).toHaveBeenCalledWith(RUN);
  });

  it('결과 판이 없거나 이미 올라갔으면 밀린 기록만 올린다', () => {
    const f = fakes(undefined);
    afterLogin(f.game, f.uploader);
    expect(f.uploader.flush).toHaveBeenCalledWith(undefined);
  });

  it('올리기가 거절해도 처리 안 된 거절은 남지 않는다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const f = fakes(RUN);
    f.uploader.flush.mockImplementation(() => Promise.reject(new Error('올리기 버그')));
    afterLogin(f.game, f.uploader);
    await new Promise((r) => setTimeout(r, 0));
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe('uploadedCourses(기록이 순위표에 올라가면 그 코스 — 랭킹 화면이 한 번 더 묻는다)', () => {
  it('순위로 끝난 판만 그 코스(트랙·노면)로 알리고, 돌려준 함수로 끊는다', () => {
    let notify: ((key: string, state: RankState, run: RunRef) => void) | undefined;
    const uploader = {
      onRank: (fn: (key: string, state: RankState, run: RunRef) => void) => {
        notify = fn;
        return () => (notify = undefined);
      },
    };
    const got: unknown[] = [];
    const stop = uploadedCourses(uploader, (c) => got.push(c));
    const RUN: RunRef = { trackId: 'city', surface: 'snow', carId: 'mazda-rx7', lapMs: 92_410 };
    notify!('k', { kind: 'rank', rank: 3, total: 9, lapMs: 92_410 }, RUN);
    for (const kind of ['failed', 'rejected', 'version', 'login'] as const) notify!('k', { kind }, RUN);
    expect(got).toEqual([{ trackId: 'city', surface: 'snow' }]);
    stop();
    expect(notify).toBeUndefined();
  });
});

describe('followOtherTabLogin(다른 탭에서 로그인 — 이 탭 결과 판이 로그인을 권하던 판이면 같은 길을 한 번)', () => {
  const RUN: RunRef = { trackId: 'coast', surface: 'dry', carId: 'mazda-rx7', lapMs: 92_410 };
  /** 계정 둘(번호가 다르다). */
  const KIM: AccountAnswer = { id: 1, nickname: '김GT' };
  const PARK: AccountAnswer = { id: 2, nickname: '박GT' };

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

  /** 결과 판 상태를 들고 있는 가짜 게임(onlineLoggedIn은 ChallengeRank처럼 login → pending) + 진짜 계정 상태(다른 탭은 저장소 + 이벤트). */
  function setup(state: RankState | undefined, outcome: ResultBoardState['outcome'] | undefined = 'first') {
    const storage: StorageLike & { map: Map<string, string> } = {
      map: new Map(),
      getItem(k) {
        return this.map.get(k) ?? null;
      },
      setItem(k, v) {
        this.map.set(k, v);
      },
      removeItem(k) {
        this.map.delete(k);
      },
    };
    const win = new FakeWindow();
    const account = new AccountState(storage);
    account.listen(win);
    let board: ResultBoardState | undefined = outcome === undefined ? undefined : { outcome, ...(state ? { state } : {}) };
    const game = {
      onlineResult: () => board,
      onlineLoggedIn: vi.fn(() => {
        if (board?.state?.kind === 'login') board = { ...board, state: { kind: 'pending' } };
      }),
      onlineRun: vi.fn(() => (board?.state ? RUN : undefined)),
    };
    const uploader = { flush: vi.fn((_first?: RunRef) => Promise.resolve()) };
    const stop = followOtherTabLogin(account, game, uploader);
    const otherTab = {
      login(signedIn: AccountAnswer): void {
        storage.setItem(ACCOUNT_KEY, JSON.stringify(signedIn));
        win.fire(ACCOUNT_KEY);
      },
      logout(): void {
        storage.removeItem(ACCOUNT_KEY);
        win.fire(ACCOUNT_KEY);
      },
    };
    return { account, game, uploader, otherTab, stop, setBoard: (b: ResultBoardState | undefined) => (board = b) };
  }

  it('결과 판이 login이면 계정 화면 성공과 같은 길(확인 중으로 → 결과 판의 판부터 올리기)을 탄다', () => {
    const f = setup({ kind: 'login' });
    f.otherTab.login(KIM);
    expect(f.game.onlineLoggedIn).toHaveBeenCalledTimes(1);
    expect(f.uploader.flush).toHaveBeenCalledTimes(1);
    expect(f.uploader.flush).toHaveBeenCalledWith(RUN);
    expect(f.game.onlineResult()).toEqual({ outcome: 'first', state: { kind: 'pending' } });
  });

  it('한 번만: 다른 탭이 다시 로그아웃·로그인해도(결과 판은 이미 login이 아니다) 더 타지 않는다', () => {
    const f = setup({ kind: 'login' });
    f.otherTab.login(KIM);
    f.otherTab.logout();
    f.otherTab.login(PARK);
    expect(f.game.onlineLoggedIn).toHaveBeenCalledTimes(1);
    expect(f.uploader.flush).toHaveBeenCalledTimes(1);
  });

  it('결과 판이 login이 아니거나(확인 중·순위·못 올림·순위 줄 없는 판) 결과 판이 없으면 아무것도 하지 않는다 — 열린 탭이 모두 같이 올리지 않게', () => {
    for (const state of [{ kind: 'pending' }, { kind: 'failed' }, { kind: 'rank', rank: 3, total: 9, lapMs: 1 }, undefined] as const) {
      const f = setup(state);
      f.otherTab.login(KIM);
      expect(f.game.onlineLoggedIn, state?.kind).not.toHaveBeenCalled();
      expect(f.uploader.flush, state?.kind).not.toHaveBeenCalled();
    }
    const none = setup(undefined, undefined);
    none.otherTab.login(KIM);
    expect(none.uploader.flush).not.toHaveBeenCalled();
  });

  it('이 탭의 로그인(계정 화면 → account.set)에는 타지 않는다 — 계정 화면이 loggedIn으로 같은 길을 부르니 두 번 타지 않게', () => {
    const f = setup({ kind: 'login' });
    f.account.set(KIM);
    expect(f.game.onlineLoggedIn).not.toHaveBeenCalled();
    expect(f.uploader.flush).not.toHaveBeenCalled();
  });

  it('다른 탭의 로그아웃에는 타지 않는다, 끊으면 더는 듣지 않는다', () => {
    const f = setup({ kind: 'login' });
    f.account.set(KIM);
    f.otherTab.logout();
    expect(f.uploader.flush).not.toHaveBeenCalled();
    f.stop();
    f.otherTab.login(KIM);
    expect(f.uploader.flush).not.toHaveBeenCalled();
  });
});
