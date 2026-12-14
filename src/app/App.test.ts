import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_KEY, AccountState } from '../online/account';
import { httpApi } from '../online/api';
import { RecordSync } from '../online/recordSync';
import type { AccountAnswer, RankState } from '../online/types';
import { Uploader, type RunRef } from '../online/uploader';
import { DeferredWriter } from '../save/deferredWriter';
import { defaultSave, type StorageChange, type StorageEventSource, type StorageLike } from '../save/store';
import { AccountRecords } from './accountRecords';
import { afterLogin, dropSharedGhosts, firstScreen, followOtherTabLogin, launchFor, launchRoute, openFirst, recordSyncStarter, recordsLoadOf, skipsMenu, uploadedCourses } from './App';
import type { ResultBoardState } from './challengeRank';
import { parseLaunchParams } from './launchParams';
import { QUICK_START_KEY, markQuickStart } from './quickStart';

describe('skipsMenu', () => {
  const skips = (q: string, loggedIn = true): boolean => skipsMenu(parseLaunchParams(q), q, loggedIn);

  it('주소에 레이스 옵션이 없으면 메뉴부터', () => {
    expect(skips('')).toBe(false);
    expect(skips('?quality=low')).toBe(false);
    expect(skips('?perfcheck=slow')).toBe(false);
    // keepinputs는 자동 주행 판의 조작 기록 스위치일 뿐 레이스 옵션이 아니다.
    expect(skips('?keepinputs=1')).toBe(false);
    // screen=account(랜딩의 로그인 단추)도 레이스 옵션이 아니다 — 메뉴 위에 계정 화면을 연다.
    expect(skips('?screen=account')).toBe(false);
    expect(skips('?screen=account', false)).toBe(false);
  });

  it('시험·개발용 옵션이 있으면 바로 레이스', () => {
    for (const q of ['?autopilot=1', '?car=mazda-rx7', '?paint=2366c4', '?tod=night', '?laps=1', '?ai=0', '?autostart=1', '?mode=challenge']) {
      expect(skips(q), q).toBe(true);
    }
  });

  it('로그인 전에 주소로 여는 기록 도전은 메뉴부터(로그인 문) — 자동 주행이면 그대로 바로(저장하지 않는 메모리 사본)', () => {
    expect(skips('?mode=challenge', false)).toBe(false);
    expect(skips('?mode=challenge&autostart=1&track=city', false)).toBe(false);
    expect(skips('?mode=challenge&autopilot=1', false)).toBe(true);
    // 로그인 전이어도 레이스는 바로
    expect(skips('?laps=1', false)).toBe(true);
  });
});

describe('firstScreen — 메뉴로 시작할 때 처음 여는 화면', () => {
  const first = (q: string, loggedIn: boolean): string => firstScreen(parseLaunchParams(q), loggedIn);

  it('보통은 타이틀', () => {
    expect(first('', false)).toBe('title');
    expect(first('?quality=low', true)).toBe('title');
  });

  it('screen=account(랜딩의 로그인 단추): 로그인 전이면 메인 위 계정 화면, 이미 로그인했으면 메인', () => {
    expect(first('?screen=account', false)).toBe('account');
    expect(first('?screen=account', true)).toBe('main');
    // 모르는 화면 이름은 타이틀
    expect(first('?screen=garage', false)).toBe('title');
  });

  it('주소로 연 기록 도전이 메뉴로 왔으면 기록 도전 — 로그인 전이면 메뉴의 로그인 문이 계정 화면으로 바꾸고, 로그인했으면 설정 그대로(카드 없음)', () => {
    expect(first('?mode=challenge', false)).toBe('challenge');
    expect(first('?mode=challenge', true)).toBe('challenge');
  });
});

describe('openFirst — 처음 화면 열기', () => {
  /** 메뉴 흉내: 부른 순서대로 적는다. */
  function fakeMenu(): { log: unknown[]; show(s: string): void; go(s: string): void; openAccount(i: unknown): void } {
    const log: unknown[] = [];
    return { log, show: (s) => log.push(['show', s]), go: (s) => log.push(['go', s]), openAccount: (i) => log.push(['account', i]) };
  }

  it('타이틀·메인은 그 화면', () => {
    for (const s of ['title', 'main'] as const) {
      const menu = fakeMenu();
      openFirst(menu, s);
      expect(menu.log).toEqual([['show', s]]);
    }
  });

  it('계정 화면(screen=account — 랜딩의 로그인 단추)은 메인 위에 로그인 탭으로(Esc로 메인)', () => {
    const menu = fakeMenu();
    openFirst(menu, 'account');
    expect(menu.log).toEqual([['show', 'main'], ['account', { kind: 'login', tab: 'login' }]]);
  });

  it('기록 도전은 메인에서 앞으로 간다 — 카드를 직접 열지 않고 메뉴의 로그인 문이 정한다(Esc로 메인)', () => {
    const menu = fakeMenu();
    openFirst(menu, 'challenge');
    expect(menu.log).toEqual([['show', 'main'], ['go', 'challenge']]);
  });
});

describe('launchRoute — 이번 실행을 여는 길', () => {
  function session(): StorageLike & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
  }
  const route = (q: string, loggedIn: boolean, s: StorageLike | null): ReturnType<typeof launchRoute> => launchRoute(parseLaunchParams(q), q, loggedIn, s);

  it('바로 출발 표시가 없으면 주소대로(skipsMenu)', () => {
    expect(route('?mode=challenge', true, session())).toEqual({ direct: true, quick: null });
    expect(route('?mode=challenge', false, session())).toEqual({ direct: false, quick: null });
    expect(route('', true, null)).toEqual({ direct: false, quick: null });
  });

  it('품질을 바꿔 다시 열린 실행은 주소가 메뉴를 건너뛰어도 마지막 설정으로 바로 출발하고 표시를 지운다(손님 mode=challenge → 로그인 → 낮추고 출발)', () => {
    const s = session();
    markQuickStart(s, 'challenge');
    expect(route('?mode=challenge', true, s)).toEqual({ direct: false, quick: 'challenge' });
    // 표시가 남지 않는다 — 이 탭의 다음 메뉴 출발이 기록 도전으로 건너뛰지 않게
    expect(s.data.has(QUICK_START_KEY)).toBe(false);
    expect(route('?mode=challenge', true, s)).toEqual({ direct: true, quick: null });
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

  it('메뉴로 시작하면 주소의 mode=challenge를 넘기지 않는다(메뉴 배경은 레이스 그리드 — 기록 도전은 메뉴에서 출발할 때), 바로 달리면 그대로', () => {
    const save = defaultSave();
    expect(launchFor(parseLaunchParams('?mode=challenge'), false, save).mode).toBe('race');
    expect(launchFor(parseLaunchParams('?mode=challenge'), true, save).mode).toBe('challenge');
  });
});

/** 메모리 저장소(키 목록도 — 계정 사본). */
class MemStorage implements StorageLike {
  readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}
const noEvents: StorageEventSource = { addEventListener: () => {}, removeEventListener: () => {} };

/**
 * App과 같은 온라인 묶음(진짜 계정·사본·올리기·동기화 + 가짜 fetch). 계정 7로 로그인을 기억한 채 시작한다.
 * 쿠키의 계정은 cookie(없으면 기억한 계정 — 「내 기록」 답의 계정). respond로 답을 붙잡거나 실패시킨다(ok = 성공 답 짓기 — 기본은 바로 성공).
 */
function online(cookie?: AccountAnswer, respond: (ok: () => Response) => Promise<Response> = (ok) => Promise.resolve(ok())) {
  const mem = new MemStorage();
  mem.setItem(ACCOUNT_KEY, JSON.stringify({ id: 7, nickname: '달리는사람' }));
  const asked: string[] = [];
  const fetchFn = vi.fn((url: RequestInfo | URL) => {
    asked.push(String(url));
    const account = cookie ?? (JSON.parse(mem.getItem(ACCOUNT_KEY)!) as AccountAnswer);
    return respond(() => new Response(JSON.stringify({ ...account, challenge: [], race: [] }), { status: 200 }));
  });
  const api = httpApi('/api', fetchFn as typeof fetch);
  const account = new AccountState(mem);
  const records = new AccountRecords(mem, account, new DeferredWriter(() => false), noEvents);
  const uploader = new Uploader(api, () => records.current?.ghosts, account);
  const sync = new RecordSync(api, account, records, uploader);
  return { mem, asked, account, records, sync };
}

describe('recordSyncStarter(「내 기록」 맞추기를 처음 계기에 한 번 잇기)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('묶음·잇는 함수를 짓기만 해서는 묻지 않고(첫 화면 전), 부르면 「내 기록」을 받는다', async () => {
    const o = online();
    const start = recordSyncStarter(o.sync, o.records);
    await new Promise((r) => setTimeout(r, 0));
    expect(o.asked).toEqual([]);
    start();
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    expect(o.asked).toEqual(['/api/records']);
  });

  it('여러 계기가 불러도(첫 결승 · 메뉴로) 처음 한 번만 잇는다 — 받기 한 번, 사본이 바뀌면 한 번씩', async () => {
    const o = online();
    const start = recordSyncStarter(o.sync, o.records);
    start();
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    start();
    await new Promise((r) => setTimeout(r, 0));
    expect(o.asked).toHaveLength(1);
    o.account.set({ id: 8, nickname: '두번째' });
    await vi.waitFor(() => expect(o.records.current?.id).toBe(8));
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    expect(o.asked).toHaveLength(2);
  });

  it('그 뒤로는 계정 사본이 바뀔 때마다 다시: 로그아웃이면 묻지 않고 idle, 다른 계정으로 로그인하면 그 사본을 받는다', async () => {
    const o = online();
    recordSyncStarter(o.sync, o.records)();
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    const seen: string[] = [];
    o.sync.subscribe((status) => seen.push(status));
    o.account.clear();
    await vi.waitFor(() => expect(seen).toEqual(['idle']));
    expect(o.asked).toHaveLength(1);
    o.account.set({ id: 8, nickname: '두번째' });
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    expect(o.asked).toHaveLength(2);
    expect(o.records.current?.id).toBe(8);
  });

  it('기억한 계정(7)과 쿠키의 계정(8)이 다르면 답의 계정으로 바로잡고 그 사본으로 다시 받는다 — 기억한 계정의 판은 보내지 않는다', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const o = online({ id: 8, nickname: '두번째' });
    o.records.current!.race.add({
      id: '00000000-0000-4000-8000-000000000001',
      trackId: 'coast',
      carId: 'mazda-rx7',
      timeOfDay: 'day',
      weather: 'clear',
      bestLapMs: 90_000,
      won: false,
      distanceKm: 10,
    });
    recordSyncStarter(o.sync, o.records)();
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    expect([o.account.id, o.account.nickname]).toEqual([8, '두번째']);
    expect(o.records.current?.id).toBe(8);
    expect(o.asked).toEqual(['/api/records', '/api/records']);
    expect(JSON.parse(o.mem.getItem(ACCOUNT_KEY)!)).toEqual({ nickname: '두번째', id: 8 });
  });
});

describe('recordsLoadOf(기록 화면의 「내 기록」 받기 — 이 PC에 그 계정의 사본이 없을 때만)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** 답을 붙잡아 두는 fetch: release로 그때까지 온 요청을 성공(또는 fail이면 서버 오류)으로 푼다. */
  function held() {
    const waiting: { ok: () => Response; done: (r: Response) => void }[] = [];
    const respond = (ok: () => Response): Promise<Response> => new Promise((done) => waiting.push({ ok, done }));
    const release = (fail = false): void => {
      for (const w of waiting.splice(0)) w.done(fail ? new Response('{}', { status: 500 }) : w.ok());
    };
    return { respond, release, pending: () => waiting.length };
  }

  it('사본 없는 계정: 잇기 전(idle)은 없음 → 받는 중이면 loading → 답이 오면 없음(받은 사본을 그린다)', async () => {
    const h = held();
    const o = online(undefined, h.respond);
    expect(recordsLoadOf(o.records.current, o.sync)).toBeUndefined();
    void o.sync.sync();
    await vi.waitFor(() => expect(h.pending()).toBe(1));
    expect(recordsLoadOf(o.records.current, o.sync)?.state).toBe('loading');
    h.release();
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    expect(recordsLoadOf(o.records.current, o.sync)).toBeUndefined();
  });

  it('못 받으면 failed — 다시 불러오기(retry)가 다시 받는다: 받는 중 → 받으면 없음', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = held();
    const o = online(undefined, h.respond);
    void o.sync.sync();
    await vi.waitFor(() => expect(h.pending()).toBe(1));
    h.release(true);
    await vi.waitFor(() => expect(o.sync.status).toBe('failed'));
    const load = recordsLoadOf(o.records.current, o.sync);
    expect(load?.state).toBe('failed');
    load!.retry();
    await vi.waitFor(() => expect(h.pending()).toBe(1));
    expect(o.asked).toEqual(['/api/records', '/api/records']);
    expect(recordsLoadOf(o.records.current, o.sync)?.state).toBe('loading');
    h.release();
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    expect(recordsLoadOf(o.records.current, o.sync)).toBeUndefined();
  });

  it('이 PC에 사본이 있으면(한 번이라도 받았다 — 새로 고쳐도) 받는 중·못 받음이어도 없음: 사본을 그대로 그린다', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = held();
    const o = online(undefined, h.respond);
    void o.sync.sync();
    await vi.waitFor(() => expect(h.pending()).toBe(1));
    h.release();
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    // 새로 고친 페이지: 같은 저장소의 사본으로 다시 받는다
    const again = new AccountRecords(o.mem, o.account, new DeferredWriter(() => false), noEvents);
    const api = httpApi('/api', ((_url: RequestInfo | URL) => h.respond(() => new Response('{}'))) as typeof fetch);
    const sync = new RecordSync(api, o.account, again, { flush: () => Promise.resolve() });
    void sync.sync();
    await vi.waitFor(() => expect(sync.status).toBe('loading'));
    expect(recordsLoadOf(again.current, sync)).toBeUndefined();
    h.release(true);
    await vi.waitFor(() => expect(sync.status).toBe('failed'));
    expect(recordsLoadOf(again.current, sync)).toBeUndefined();
  });

  it('로그인 전(사본 없음)이면 없음', async () => {
    const o = online();
    o.account.clear();
    await o.sync.sync();
    expect(o.records.current).toBeUndefined();
    expect(recordsLoadOf(o.records.current, o.sync)).toBeUndefined();
  });
});

describe('dropSharedGhosts(계정별 사본 전의 공용 기록 도전 키)', () => {
  it('옛 공용 키와 그 백업만 지운다 — 계정 사본·메인 저장은 그대로, 저장소가 없거나 막혀도 던지지 않는다', () => {
    const items = new Map([
      ['apex-overdrive:ghosts', '{}'],
      ['apex-overdrive:ghosts:backup', '{}'],
      ['apex-overdrive:acct:7:ghosts', '{}'],
      ['apex-overdrive:save', '{}'],
    ]);
    dropSharedGhosts({ removeItem: (k) => void items.delete(k) });
    expect([...items.keys()]).toEqual(['apex-overdrive:acct:7:ghosts', 'apex-overdrive:save']);
    expect(() => dropSharedGhosts(null)).not.toThrow();
    expect(() =>
      dropSharedGhosts({
        removeItem: () => {
          throw new Error('SecurityError');
        },
      }),
    ).not.toThrow();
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
