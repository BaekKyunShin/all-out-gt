import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_KEY, AccountState } from '../online/account';
import { httpApi } from '../online/api';
import { RecordSync } from '../online/recordSync';
import type { AccountAnswer, RankState } from '../online/types';
import { Uploader, type RunRef } from '../online/uploader';
import { DeferredWriter } from '../save/deferredWriter';
import { MemStorage } from '../save/storageTestKit';
import { defaultSave, type StorageEventSource } from '../save/store';
import { AccountRecords } from './accountRecords';
import { afterLogin, bootEnd, courseBestFor, dropSharedGhosts, firstScreen, launchFor, launchRoute, openFirst, openLoginIfSignedOut, recordSyncStarter, recordsLoadFor, recordsLoadOf, rivalFor, skipsMenu, syncAtReveal, uploadedCourses } from './App';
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
    // room(초대 주소)도 마찬가지다 — 방에는 메뉴를 거쳐 들어간다.
    expect(skips('?room=482913')).toBe(false);
    expect(skips('?room=482913', false)).toBe(false);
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
  const first = (q: string, loggedIn: boolean, room: string | null = null): string => firstScreen(parseLaunchParams(q), loggedIn, room);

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

describe('firstScreen — 들어갈 방이 있을 때', () => {
  it('로그인했든 아니든, 주소에 무엇이 더 있든 그 방', () => {
    for (const q of ['?room=482913', '?mode=challenge', '?screen=account', '']) for (const loggedIn of [true, false]) expect(firstScreen(parseLaunchParams(q), loggedIn, '482913'), q).toBe('room');
  });
});

describe('bootEnd — 첫 화면 로딩(index.html의 #boot)을 언제 걷나', () => {
  it('hud=0(소개용 캡처)이면 바로 숨긴다 — 어떤 길이든', () => {
    expect(bootEnd({ hud: false, direct: true, quick: false, first: 'title' })).toBe('now');
    expect(bootEnd({ hud: false, direct: false, quick: false, first: 'title' })).toBe('now');
  });

  it('주소로 바로 달리면 첫 프레임을 그린 뒤', () => {
    expect(bootEnd({ hud: true, direct: true, quick: false, first: 'title' })).toBe('frame');
  });

  it('타이틀로 시작하면 장면이 밝아지기 시작할 때(로고는 타이틀이 같은 자리에서 먼저 넘겨받는다)', () => {
    expect(bootEnd({ hud: true, direct: false, quick: false, first: 'title' })).toBe('reveal');
  });

  it('품질을 바꿔 다시 연 바로 출발도 장면이 밝아지기 시작할 때(메뉴 없이 가림막만 — 앞 페이지의 마지막 화면과 같은 로딩 화면이 이어진다)', () => {
    expect(bootEnd({ hud: true, direct: false, quick: true, first: 'title' })).toBe('reveal');
    expect(bootEnd({ hud: true, direct: false, quick: true, first: 'account' })).toBe('reveal');
  });

  it('타이틀이 아닌 첫 화면(메인·계정 화면·기록 도전·친구 방)은 메뉴가 서자마자 — 로고 자리에 다른 것이 선다', () => {
    for (const first of ['main', 'account', 'challenge', 'room'] as const) expect(bootEnd({ hud: true, direct: false, quick: false, first }), first).toBe('menu');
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

  it('떠날 때의 자리가 있으면 그 항목에 포커스를 둔다(설정에서 품질을 바꾸고 돌아온 메인)', () => {
    const show = vi.fn(), mark = { index: 4, count: 7 };
    openFirst({ show, go: vi.fn(), openAccount: vi.fn() }, 'main', mark);
    expect(show).toHaveBeenCalledExactlyOnceWith('main', mark);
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

  it('친구 방은 바로 연다 — 메인에 닿으면 메뉴가 방에서 나온다', () => {
    const menu = fakeMenu();
    openFirst(menu, 'room');
    expect(menu.log).toEqual([['show', 'room']]);
  });
});

describe('launchRoute — 이번 실행을 여는 길', () => {
  const route = (q: string, loggedIn: boolean, s: MemStorage | null): ReturnType<typeof launchRoute> => launchRoute(parseLaunchParams(q), q, loggedIn, s);

  it('바로 출발 표시가 없으면 주소대로(skipsMenu)', () => {
    expect(route('?mode=challenge', true, new MemStorage())).toEqual({ direct: true, quick: null, room: null });
    expect(route('?mode=challenge', false, new MemStorage())).toEqual({ direct: false, quick: null, room: null });
    expect(route('', true, null)).toEqual({ direct: false, quick: null, room: null });
  });

  it('품질을 바꿔 다시 열린 실행은 주소가 메뉴를 건너뛰어도 마지막 설정으로 바로 출발하고 표시를 지운다(손님 mode=challenge → 로그인 → 낮추고 출발)', () => {
    const s = new MemStorage();
    markQuickStart(s, 'challenge');
    expect(route('?mode=challenge', true, s)).toEqual({ direct: false, quick: 'challenge', room: null });
    // 표시가 남지 않는다 — 이 탭의 다음 메뉴 출발이 기록 도전으로 건너뛰지 않게
    expect(s.map.has(QUICK_START_KEY)).toBe(false);
    expect(route('?mode=challenge', true, s)).toEqual({ direct: true, quick: null, room: null });
  });

  it('초대 주소면 메뉴를 거쳐 그 방으로. 레이스 주소가 같이 있으면 레이스가 먼저다', () => {
    expect(route('?room=482913', true, null)).toEqual({ direct: false, quick: null, room: '482913' });
    expect(route('?room=482913', false, null)).toEqual({ direct: false, quick: null, room: '482913' });
    expect(route('?room=482913&track=city', true, null)).toEqual({ direct: true, quick: null, room: null });
  });

  it('방에서 품질을 낮춰 다시 열렸으면 주소가 무엇이든 그 방으로 돌아가고 표시를 지운다', () => {
    for (const q of ['?track=city', '?room=000123', '']) {
      const s = new MemStorage();
      markQuickStart(s, { room: '482913' });
      expect(route(q, true, s), q).toEqual({ direct: false, quick: null, room: '482913' });
      expect(s.map.has(QUICK_START_KEY)).toBe(false);
    }
  });

  it('설정에서 품질을 바꿔 다시 열렸으면 주소가 무엇이든 메인의 떠날 때 자리로 돌아가고 표시를 지운다', () => {
    for (const q of ['?track=city', '?room=482913', '?screen=account', '']) {
      const s = new MemStorage();
      markQuickStart(s, { main: { index: 4, count: 7 } });
      expect(route(q, true, s), q).toEqual({ direct: false, quick: null, room: null, main: { index: 4, count: 7 } });
      expect(s.map.has(QUICK_START_KEY)).toBe(false);
    }
  });

  it('바로 출발이면 주소의 방에 들어가지 않는다', () => {
    const s = new MemStorage();
    markQuickStart(s, 'race');
    expect(route('?room=482913', true, s)).toEqual({ direct: false, quick: 'race', room: null });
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
    save.paints = { 'lamborghini-aventador-svj': 0x2366c4, 'mazda-rx7': 0xb5121b };
    expect(launchFor(parseLaunchParams(''), false, save).paint).toBe(0x2366c4);
    // 색을 고른 적이 없으면 모델 원래 색
    expect(launchFor(parseLaunchParams(''), false, defaultSave()).paint).toBeUndefined();
  });

  it('바로 달리면 차 색도 주소 그대로(그 차에 저장된 색이 있어도)', () => {
    const save = defaultSave();
    save.paints = { 'mazda-rx7': 0x2366c4 };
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

describe('openLoginIfSignedOut — 랜딩의 로그인 단추(screen=account)로 왔는데 로그인 기억만 남은 경우', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  /** 계정 카드를 연 기록만 남기는 메뉴 흉내. */
  const fakeMenu = (visible = true) => ({ visible, opened: [] as unknown[], openAccount(i: unknown) { this.opened.push(i); } });
  const signedOut = () => Promise.resolve(new Response(JSON.stringify({ error: 'auth' }), { status: 401 }));

  it('첫 「내 기록」 받기가 로그인 풀림(401)으로 로그아웃시키면 계정 화면(로그인 탭)을 연다 — 기억만 보고 메인을 연 뒤', async () => {
    const o = online(undefined, signedOut);
    const menu = fakeMenu();
    const first = recordSyncStarter(o.sync, o.records)();
    openLoginIfSignedOut(o.account, first, menu);
    await first;
    await vi.waitFor(() => expect(menu.opened).toEqual([{ kind: 'login', tab: 'login' }]));
    expect(o.account.nickname).toBeUndefined();
  });

  it('첫 받기가 되면 그만 본다 — 나중에 직접 로그아웃해도 카드를 열지 않는다', async () => {
    const o = online();
    const menu = fakeMenu();
    const first = recordSyncStarter(o.sync, o.records)();
    openLoginIfSignedOut(o.account, first, menu);
    await first;
    o.account.clear();
    await new Promise((r) => setTimeout(r, 0));
    expect(menu.opened).toEqual([]);
  });

  it('메뉴가 닫혀 있으면(그사이 출발했다) 열지 않는다', async () => {
    const o = online(undefined, signedOut);
    const menu = fakeMenu(false);
    const first = recordSyncStarter(o.sync, o.records)();
    openLoginIfSignedOut(o.account, first, menu);
    await first;
    await new Promise((r) => setTimeout(r, 0));
    expect(o.account.nickname).toBeUndefined();
    expect(menu.opened).toEqual([]);
  });
});

describe('syncAtReveal(첫 화면이 밝아지기 시작할 때 「내 기록」 맞추기를 바로 잇나)', () => {
  it('메뉴로 시작했으면 늘 잇는다', () => {
    expect(syncAtReveal(null, true)).toBe(true);
    expect(syncAtReveal(null, false)).toBe(true);
  });

  it('품질을 바꿔 다시 연 바로 출발: 기록 도전이면 잇고(출발 전에 답을 기다리는 판 — 안 이으면 받지도 않으면서 판마다 8초를 기다린다), 레이스면 첫 결승·메뉴 뒤로', () => {
    expect(syncAtReveal('challenge', false)).toBe(true);
    expect(syncAtReveal('race', false)).toBe(false);
  });

  it('바로 출발이 로그인 문에 걸려 메뉴가 떴으면(그사이 다른 탭에서 로그아웃) 메뉴로 시작한 것처럼 잇는다', () => {
    expect(syncAtReveal('race', true)).toBe(true);
    expect(syncAtReveal('challenge', true)).toBe(true);
  });
});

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

  it('여러 계기가 불러도(첫 결승 · 메뉴로) 처음 한 번만 잇는다 — 받기 한 번, 사본이 바뀌면 한 번씩. 부를 때마다 첫 받기를 돌려준다', async () => {
    const o = online();
    const start = recordSyncStarter(o.sync, o.records);
    const first = start();
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    expect(first).toBeInstanceOf(Promise);
    expect(start()).toBe(first);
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

  it('사본 없는 계정: 받기가 아직 시작되지 않았어도(idle — 메뉴로 시작하면 첫 화면이 밝아질 때 잇는다) 받는 중 → 답이 오면 없음(받은 사본을 그린다)', async () => {
    const h = held();
    const o = online(undefined, h.respond);
    // 아직 받지 않은 사본을 「기록 없음」으로 그렸다가 받기가 시작되면 빈 막대로 바뀌지 않게(그사이 옮긴 포커스도 잃는다 — e2e challenge.spec 기록 도전 줄)
    expect(o.sync.status).toBe('idle');
    expect(recordsLoadOf(o.records.current, o.sync)?.state).toBe('loading');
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
    expect(sync.status).toBe('idle');
    expect(recordsLoadOf(again.current, sync)).toBeUndefined();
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

  it('recordsLoadFor(기록 도전 판의 사본): 그 판의 사본이 지금 계정 사본일 때만 그 받기 상태 — 다른 사본(달리는 사이 다른 계정으로 바뀜 · 손님 메모리 사본)이면 없음', async () => {
    const h = held();
    const o = online(undefined, h.respond);
    const mine = o.records.current!.ghosts;
    const memory = o.records.memory();
    void o.sync.sync();
    await vi.waitFor(() => expect(h.pending()).toBe(1));
    expect(recordsLoadFor(mine, o.records.current, o.sync)).toBe('loading');
    expect(recordsLoadFor(memory, o.records.current, o.sync)).toBeUndefined();
    // 카운트다운 중 다른 탭에서 다른 계정으로 로그인: 새 사본이 받는 중이어도 이 판의 사본(mine)은 기다리지 않는다
    o.account.set({ id: 8, nickname: '두번째' });
    await vi.waitFor(() => expect(o.records.current?.id).toBe(8));
    void o.sync.sync();
    // 앞 계정의 받기가 끝나면 이어서 새 사본을 받는다
    h.release();
    await vi.waitFor(() => expect(h.pending()).toBe(1));
    expect(recordsLoadOf(o.records.current, o.sync)?.state).toBe('loading');
    expect(recordsLoadFor(mine, o.records.current, o.sync)).toBeUndefined();
    expect(recordsLoadFor(o.records.current!.ghosts, o.records.current, o.sync)).toBe('loading');
    h.release(true);
    await vi.waitFor(() => expect(o.sync.status).toBe('failed'));
    expect(recordsLoadFor(o.records.current!.ghosts, o.records.current, o.sync)).toBe('failed');
    o.account.clear();
    expect(recordsLoadFor(mine, o.records.current, o.sync)).toBeUndefined();
  });

  it('courseBestFor(반투명한 차의 조작 기록 받기): 그 사본이 지금 계정 사본일 때만 그 계정 번호를 실어 묻는다 — 손님 메모리 · 지난 계정 사본 · 로그아웃이면 묻지 않는다', async () => {
    const api = { courseBest: vi.fn(() => Promise.resolve({ ok: true, value: {} } as const)) };
    const o = online();
    const mine = o.records.current!.ghosts;
    const course = { trackId: 'coast', surface: 'wet' } as const;
    expect(await courseBestFor(api, o.records.current, mine, course)).toEqual({ ok: true, value: {} });
    expect(api.courseBest).toHaveBeenCalledWith(course, 7);
    expect(courseBestFor(api, o.records.current, o.records.memory(), course)).toBeUndefined();
    o.account.set({ id: 8, nickname: '두번째' });
    await vi.waitFor(() => expect(o.records.current?.id).toBe(8));
    expect(courseBestFor(api, o.records.current, mine, course)).toBeUndefined();
    o.account.clear();
    expect(courseBestFor(api, o.records.current, mine, course)).toBeUndefined();
    expect(api.courseBest).toHaveBeenCalledTimes(1);
  });

  it('rivalFor(랭킹에서 고른 상대 받기): 로그인했으면 지금 계정 번호를 실어 묻고, 로그인 전이면 묻지 않는다', async () => {
    const api = { rival: vi.fn(() => Promise.resolve({ ok: true, value: {} } as const)) };
    const o = online();
    const q = { trackId: 'coast', surface: 'dry', nickname: 'rivalA' } as const;
    expect(await rivalFor(api, o.records.current, q)).toEqual({ ok: true, value: {} });
    expect(api.rival).toHaveBeenCalledWith(q, 7);
    o.account.set({ id: 8, nickname: '두번째' });
    await vi.waitFor(() => expect(o.records.current?.id).toBe(8));
    await rivalFor(api, o.records.current, q);
    expect(api.rival).toHaveBeenLastCalledWith(q, 8);
    o.account.clear();
    expect(rivalFor(api, o.records.current, q)).toBeUndefined();
    expect(api.rival).toHaveBeenCalledTimes(2);
  });

  it('recordsLoadFor: 아직 받지 않은 사본의 받기가 아직 시작되지 않았으면(idle — 주소로 바로 연 판은 첫 프레임 뒤에 잇는다) 받는 중으로 본다 — 받은 사본이면 없음', async () => {
    const h = held();
    const o = online(undefined, h.respond);
    const mine = o.records.current!.ghosts;
    expect(o.sync.status).toBe('idle');
    // 기록 화면(recordsLoadOf)도 기록 도전 출발 전(recordsLoadFor)도 곧 시작할 받기를 받는 중으로 본다
    expect(recordsLoadOf(o.records.current, o.sync)?.state).toBe('loading');
    expect(recordsLoadFor(mine, o.records.current, o.sync)).toBe('loading');
    void o.sync.sync();
    await vi.waitFor(() => expect(h.pending()).toBe(1));
    h.release();
    await vi.waitFor(() => expect(o.sync.status).toBe('ready'));
    expect(recordsLoadFor(mine, o.records.current, o.sync)).toBeUndefined();
    // 받은 사본은 계정이 바뀌어 idle이 되어도(같은 사본으로 돌아옴) 기다리지 않는다
    o.account.clear();
    o.account.set({ id: 7, nickname: '달리는사람' });
    await vi.waitFor(() => expect(o.records.current).toBeDefined());
    expect(o.records.current!.race.fetched).toBe(true);
    expect(recordsLoadFor(o.records.current!.ghosts, o.records.current, o.sync)).toBeUndefined();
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
    const game = { onlineRun: vi.fn(() => run) };
    const uploader = { flush: vi.fn((_first?: RunRef) => Promise.resolve()) };
    return { game, uploader };
  }

  it('결과 판의 판이 아직 올라가지 않았으면(달리는 사이 로그아웃해 못 올린 판) 그 판부터 올린다', () => {
    const f = fakes(RUN);
    afterLogin(f.game, f.uploader);
    expect(f.uploader.flush).toHaveBeenCalledTimes(1);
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
    for (const kind of ['pending', 'failed', 'rejected', 'version'] as const) notify!('k', { kind }, RUN);
    expect(got).toEqual([{ trackId: 'city', surface: 'snow' }]);
    stop();
    expect(notify).toBeUndefined();
  });
});
