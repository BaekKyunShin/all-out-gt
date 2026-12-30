import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { isChallengeTrack, TRACKS } from '../src/data/tracks';
import { ACCOUNT_KEY, LAST_NICK_KEY } from '../src/online/account';
import type { MyRecordsAnswer } from '../src/online/types';
import { SIM_VERSION } from '../src/sim/version';
import {
  accountBest,
  accountLaps,
  cleanNickname,
  getSession,
  initAuth,
  initialOf,
  LAP_MAX_MS,
  parseLap,
  RECORDS_URL,
  rememberedAccount,
  sessionFromAnswer,
  signOut,
} from './auth';
import { fillHeadScript } from './params';

/** 시험용 저장소(localStorage 꼴). */
function memory(items: Record<string, unknown> = {}) {
  const map = new Map(Object.entries(items).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}
const ME = { nickname: 'GT_레이서', id: 7 };
const signedIn = () => memory({ [ACCOUNT_KEY]: ME, [LAST_NICK_KEY]: { nickname: ME.nickname } });

/** 「내 기록」 답(바꿀 칸만). */
const answer = (over: Partial<MyRecordsAnswer> = {}): MyRecordsAnswer => ({ id: ME.id, nickname: ME.nickname, challenge: [], race: [], ...over });
const challengeRow = (trackId: string, lapMs: number, sim = SIM_VERSION): MyRecordsAnswer['challenge'][number] => ({
  sim,
  trackId,
  surface: 'dry',
  carId: 'mazda-rx7',
  assists: 0,
  lapMs,
  date: '2026-12-14T00:00:00.000Z',
});
const raceRow = (trackId: string, lapMs?: number): MyRecordsAnswer['race'][number] => ({
  trackId,
  ...(lapMs === undefined ? {} : { best: { lapMs, carId: 'mazda-rx7', timeOfDay: 'day', weather: 'clear', date: '2026-12-14T00:00:00.000Z' } }),
  races: 1,
  wins: 0,
  distanceKm: 10,
});

/** 서버 흉내: 부를 때마다 답 하나(Response · 던질 오류). 받은 주소·설정을 calls에 남긴다. */
function server(...replies: (Response | Error)[]) {
  const calls: [string, RequestInit | undefined][] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push([String(url), init]);
    const r = replies.shift() ?? new Error('답 없음');
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const fail = (status: number, error = 'server') => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });

describe('「내 기록」 답 → 화면 세션(sessionFromAnswer)', () => {
  it('닉네임과 서킷별 두 값: 레이스 최고 랩 · 기록 도전 최고(지금 물리 버전에서 노면·차 상관없이 가장 빠른 것)', () => {
    const s = sessionFromAnswer(
      answer({
        nickname: ' GT_레이서 ',
        race: [raceRow('coast', 70_000), raceRow('canyon', 82_250), raceRow('alpine', 83_412), raceRow('city', 64_905)],
        challenge: [challengeRow('coast', 69_000), { ...challengeRow('coast', 68_412), surface: 'snow', carId: 'ferrari-812' }, challengeRow('city', 66_000)],
      }),
    );
    expect(s).toEqual({ nickname: 'GT_레이서', race: { coast: 70_000, canyon: 82_250, alpine: 83_412, city: 64_905 }, challenge: { coast: 68_412, city: 66_000 } });
  });

  it('옛 물리 버전 기록 도전 · 숨은 트랙(proving) · 완주 못 한 레이스 · 깨진 랩은 세지 않는다', () => {
    const s = sessionFromAnswer(
      answer({
        race: [raceRow('city'), raceRow('proving', 20_000), raceRow('coast', LAP_MAX_MS)],
        challenge: [challengeRow('coast', 50_000, SIM_VERSION - 1), challengeRow('proving', 10_000), challengeRow('city', 0)],
      }),
    );
    expect(s).toEqual({ nickname: ME.nickname, race: {}, challenge: {} });
  });

  it('모양이 틀린 답은 던지지 않고 세션이 아니다(닉네임 없음 · 줄 목록이 배열이 아님 · 객체가 아님)', () => {
    expect(sessionFromAnswer({ ...answer(), nickname: '  ' })).toBeNull();
    expect(sessionFromAnswer({ ...answer(), nickname: 3 })).toBeNull();
    expect(sessionFromAnswer({ ...answer(), race: undefined })).toBeNull();
    expect(sessionFromAnswer({ ...answer(), challenge: {} })).toBeNull();
    for (const v of [null, undefined, 'x', 3, [answer()]]) expect(sessionFromAnswer(v), String(v)).toBeNull();
  });

  it('줄 하나가 틀린 모양이면 그 줄만 건너뛴다', () => {
    const s = sessionFromAnswer({ ...answer(), race: [null, 'x', { trackId: 'coast', best: 'fast' }, raceRow('city', 64_905)], challenge: [7, { trackId: 'coast' }] });
    expect(s).toEqual({ nickname: ME.nickname, race: { city: 64_905 }, challenge: {} });
  });
});

describe('로그인 기억(게임의 apex-overdrive:account — 랜딩은 읽기만)', () => {
  it('번호·닉네임이 맞는 기억만 로그인 기억으로 본다(게임 AccountState와 같은 판정)', () => {
    expect(rememberedAccount(signedIn())).toEqual(ME);
    expect(rememberedAccount(memory())).toBeUndefined();
    expect(rememberedAccount(memory({ [ACCOUNT_KEY]: { nickname: 'a' } }))).toBeUndefined(); // 번호 없는 옛 꼴
    expect(rememberedAccount(memory({ [ACCOUNT_KEY]: '{oops' }))).toBeUndefined();
    expect(rememberedAccount(null)).toBeUndefined();
    expect(
      rememberedAccount({
        getItem: () => {
          throw new Error('막힘');
        },
      }),
    ).toBeUndefined();
  });
});

describe('getSession: 로그인 기억이 있을 때만 서버에 한 번 묻는다', () => {
  it('기억이 없으면 묻지 않는다(요청 0 — null)', () => {
    const { fetchFn } = server();
    expect(getSession(memory(), fetchFn)).toBeNull();
    expect(getSession(memory({ [ACCOUNT_KEY]: { nickname: 'a' } }), fetchFn)).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('답이 오면 세션 — 「내 기록」(랩만), 쿠키를 싣고 캐시 없이', async () => {
    const { fetchFn, calls } = server(ok(answer({ race: [raceRow('coast', 63_061)] })));
    expect(await getSession(signedIn(), fetchFn)).toEqual({ nickname: ME.nickname, race: { coast: 63_061 }, challenge: {} });
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe(RECORDS_URL);
    expect(RECORDS_URL).toBe('/api/records');
    expect(calls[0]![1]).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
  });

  it('401(로그인이 풀림) · 서버 오류 · 끊김 · JSON이 아닌 답이면 손님(null) — 기억은 지우지 않는다(게임이 지운다)', async () => {
    for (const reply of [fail(401, 'auth'), fail(500), new TypeError('Failed to fetch'), new Response('<html>', { status: 200 })]) {
      const storage = signedIn();
      const { fetchFn } = server(reply);
      expect(await getSession(storage, fetchFn), String(reply)).toBeNull();
      expect(storage.map.has(ACCOUNT_KEY)).toBe(true);
    }
  });
});

describe('signOut: 게임과 같은 POST /api/logout 뒤 로그인 기억을 지운다', () => {
  it('성공하면 로그인 기억만 지운다(마지막 닉네임은 남는다 — 게임 계정 카드의 미리 채우기)', async () => {
    const storage = signedIn();
    const { fetchFn, calls } = server(ok({ ok: true }));
    expect(await signOut(storage, fetchFn)).toBe(true);
    expect(calls).toEqual([['/api/logout', expect.objectContaining({ method: 'POST', credentials: 'same-origin' })]]);
    expect(storage.map.has(ACCOUNT_KEY)).toBe(false);
    expect(storage.map.has(LAST_NICK_KEY)).toBe(true);
  });

  it('서버 오류·끊김이면 로그인 상태 그대로(열쇠가 살아 있을 수 있다 — 지우면 로그아웃한 줄 알고 떠난다)', async () => {
    for (const reply of [fail(500), fail(429, 'limited'), new TypeError('Failed to fetch')]) {
      const storage = signedIn();
      expect(await signOut(storage, server(reply).fetchFn)).toBe(false);
      expect(storage.map.has(ACCOUNT_KEY)).toBe(true);
    }
  });
});

describe('initAuth: html[data-auth]와 화면 세션', () => {
  const setup = (storage: ReturnType<typeof memory>, ask: boolean, ...replies: (Response | Error)[]) => {
    const root = { dataset: {} as DOMStringMap };
    const seen: (string | null)[] = [];
    const { fetchFn, calls } = server(...replies);
    const auth = initAuth((s) => seen.push(s ? s.nickname : null), { storage, ask, fetchFn, root });
    return { root, seen, calls, auth };
  };

  it('기억이 없으면 바로 로그인 전(out), 묻지 않는다', () => {
    const { root, seen, calls } = setup(memory(), true);
    expect(root.dataset.auth).toBe('out');
    expect(seen).toEqual([null]);
    expect(calls).toHaveLength(0);
  });

  it('게임을 할 수 없는 기기(ask 거짓)는 기억이 있어도 묻지 않는다', () => {
    const { root, calls } = setup(signedIn(), false);
    expect(root.dataset.auth).toBe('out');
    expect(calls).toHaveLength(0);
  });

  it('signedInElsewhere: 지난번에 물은 뒤 로그인 기억이 새로 생기거나 다른 계정으로 바뀌었나(다른 탭·게임에서 로그인) — 물으면 다시 거짓', () => {
    const storage = memory();
    const { auth } = setup(storage, true, fail(401, 'auth'), fail(401, 'auth'));
    expect(auth.signedInElsewhere()).toBe(false);
    storage.setItem(ACCOUNT_KEY, JSON.stringify(ME));
    expect(auth.signedInElsewhere()).toBe(true);
    auth.refresh();
    expect(auth.signedInElsewhere()).toBe(false);
    // 서버 로그인이 풀린 채 남은 같은 기억(401)은 다른 곳의 로그인이 아니다 — 로그인 창을 열어야 한다
    expect(auth.signedInElsewhere()).toBe(false);
    storage.setItem(ACCOUNT_KEY, JSON.stringify({ nickname: '다른계정', id: 8 }));
    expect(auth.signedInElsewhere()).toBe(true);
    // 기억이 사라진 것(다른 탭의 로그아웃)은 로그인이 아니다
    storage.removeItem(ACCOUNT_KEY);
    expect(auth.signedInElsewhere()).toBe(false);
  });

  it('기억이 있으면 받는 중(loading) → 답이 오면 로그인 후(in), 401이면 로그인 전', async () => {
    const a = setup(signedIn(), true, ok(answer()));
    expect(a.root.dataset.auth).toBe('loading');
    await vi.waitFor(() => expect(a.root.dataset.auth).toBe('in'));
    expect(a.seen).toEqual([null, ME.nickname]);
    const b = setup(signedIn(), true, fail(401, 'auth'));
    await vi.waitFor(() => expect(b.root.dataset.auth).toBe('out'));
  });

  it('다시 묻기(refresh): 로그인 후 꼴은 답이 올 때까지 그대로 두고, 먼저 보낸 늦은 답은 버린다', async () => {
    let first!: (r: Response) => void;
    const late = new Promise<Response>((resolve) => (first = resolve));
    const storage = signedIn();
    const root = { dataset: {} as DOMStringMap };
    const seen: (string | null)[] = [];
    const replies = [late, Promise.resolve(ok(answer({ nickname: '새이름' })))];
    const fetchFn = vi.fn(() => replies.shift()!) as unknown as typeof fetch;
    const auth = initAuth((s) => seen.push(s ? s.nickname : null), { storage, ask: true, fetchFn, root });
    auth.refresh();
    await vi.waitFor(() => expect(root.dataset.auth).toBe('in'));
    first(ok(answer({ nickname: '옛이름' })));
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([null, '새이름']);
    // 로그인 후에 다시 물으면 숫자를 빈 막대로 바꾸지 않는다
    replies.push(Promise.resolve(ok(answer())));
    auth.refresh();
    expect(root.dataset.auth).toBe('in');
    await vi.waitFor(() => expect(seen.at(-1)).toBe(ME.nickname));
  });

  it('게임이 이 문서를 이어받은 뒤(endLanding) 온 답은 버린다 — 게임 화면의 html에 적지 않는다', async () => {
    vi.resetModules();
    const [{ initAuth }, { endLanding }] = await Promise.all([import('./auth'), import('./life')]);
    let answered!: (r: Response) => void;
    const root = { dataset: {} as DOMStringMap };
    const seen: (string | null)[] = [];
    const fetchFn = (() => new Promise<Response>((resolve) => (answered = resolve))) as unknown as typeof fetch;
    initAuth((s) => seen.push(s ? s.nickname : null), { storage: signedIn(), ask: true, fetchFn, root });
    endLanding();
    root.dataset = {};
    answered(ok(answer()));
    await new Promise((r) => setTimeout(r, 0));
    expect([root.dataset.auth, seen]).toEqual([undefined, [null]]);
  });

  it('게임이 이어받은 뒤에는 로그인 창의 늦은 답(refresh)도 묻거나 적지 않는다', async () => {
    vi.resetModules();
    const [{ initAuth }, { endLanding }] = await Promise.all([import('./auth'), import('./life')]);
    const root = { dataset: {} as DOMStringMap };
    const { fetchFn, calls } = server(ok(answer()));
    const storage = memory();
    const auth = initAuth(() => {}, { storage, ask: true, fetchFn, root });
    endLanding();
    root.dataset = {};
    storage.setItem(ACCOUNT_KEY, JSON.stringify(ME));
    auth.refresh();
    expect([root.dataset.auth, calls.length]).toEqual([undefined, 0]);
  });

  it('로그아웃: 성공하면 로그인 전, 실패하면 그대로', async () => {
    const a = setup(signedIn(), true, ok(answer()), ok({ ok: true }));
    await vi.waitFor(() => expect(a.root.dataset.auth).toBe('in'));
    expect(await a.auth.logout()).toBe(true);
    expect(a.root.dataset.auth).toBe('out');
    const b = setup(signedIn(), true, ok(answer()), fail(500));
    await vi.waitFor(() => expect(b.root.dataset.auth).toBe('in'));
    expect(await b.auth.logout()).toBe(false);
    expect(b.root.dataset.auth).toBe('in');
  });
});

describe('그리기 전 인라인 스크립트(site/index.html)도 같은 판정', () => {
  /** 머리의 인라인 스크립트를 브라우저 흉내 속에서 돌린다(html 흉내와 스크립트가 건 시계). */
  function runInline(items: Record<string, unknown>, userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)') {
    const html = fillHeadScript(readFileSync(new URL('./index.html', import.meta.url), 'utf8'));
    const code = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
    const root = { classList: { add() {}, remove() {} }, dataset: {} as DOMStringMap, style: {} };
    const timers: [fn: () => void, ms: number][] = [];
    runInNewContext(code, {
      document: { documentElement: root },
      location: { pathname: '/', search: '', hash: '' },
      URLSearchParams,
      matchMedia: () => ({ matches: false }),
      navigator: { userAgent, platform: 'MacIntel' },
      localStorage: memory(items),
      sessionStorage: { getItem: () => '1' },
      setTimeout: (fn: () => void, ms: number) => timers.push([fn, ms]),
    });
    return { root, timers };
  }
  /** html[data-auth](그린 뒤 initAuth가 같은 값으로 이어 간다). */
  const inlineAuth = (items: Record<string, unknown>, userAgent?: string): string | undefined => runInline(items, userAgent).root.dataset.auth;

  const cases: [string, Record<string, unknown>][] = [
    ['기억 없음', {}],
    ['로그인 기억', { [ACCOUNT_KEY]: ME }],
    ['번호 없는 옛 꼴', { [ACCOUNT_KEY]: { nickname: 'a' } }],
    ['번호 0', { [ACCOUNT_KEY]: { nickname: 'a', id: 0 } }],
    ['번호가 글자', { [ACCOUNT_KEY]: { nickname: 'a', id: '7' } }],
    ['번호가 소수', { [ACCOUNT_KEY]: { nickname: 'a', id: 1.5 } }],
    ['빈 닉네임', { [ACCOUNT_KEY]: { nickname: '  ', id: 1 } }],
    ['배열', { [ACCOUNT_KEY]: [] }],
    ['깨진 값', { [ACCOUNT_KEY]: '{oops' }],
  ];
  it.each(cases)('%s', (_, items) => {
    expect(inlineAuth(items)).toBe(rememberedAccount(memory(items)) ? 'loading' : undefined);
  });

  it('휴대폰은 기억이 있어도 받는 중으로 그리지 않는다(묻지 않는다)', () => {
    expect(inlineAuth({ [ACCOUNT_KEY]: ME }, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148')).toBeUndefined();
  });

  it('랜딩 JS가 못 오거나 멈추면 15초 뒤 로그인 전(out)으로 되돌린다 — 빈 막대·숨은 「로그인」이 남지 않게', () => {
    const { root, timers } = runInline({ [ACCOUNT_KEY]: ME });
    expect(root.dataset.auth).toBe('loading');
    expect(timers.map(([, ms]) => ms)).toEqual([15_000]);
    timers[0]![0]();
    expect(root.dataset.auth).toBe('out');
    // 기억이 없으면 시계도 없다
    expect(runInline({}).timers).toEqual([]);
  });

  it('게임이 이 문서를 이어받았으면(html을 비웠다 — site/handover.ts) 그 시계는 아무것도 적지 않는다', () => {
    const { root, timers } = runInline({ [ACCOUNT_KEY]: ME });
    delete root.dataset.auth;
    timers[0]![0]();
    expect(root.dataset.auth).toBeUndefined();
  });

  it('랜딩 JS가 맡았으면(initAuth) 그 시계는 아무것도 바꾸지 않는다 — 답을 기다리는 중이어도', () => {
    const { root, timers } = runInline({ [ACCOUNT_KEY]: ME });
    const pending = new Promise<Response>(() => {});
    initAuth(() => {}, { storage: signedIn(), ask: true, fetchFn: (() => pending) as unknown as typeof fetch, root });
    expect(root.dataset.auth).toBe('loading');
    timers[0]![0]();
    expect(root.dataset.auth).toBe('loading');
  });
});

describe('화면 도우미', () => {
  it('랩 값: 0 이하·한 시간 이상·숫자 아닌 값은 버린다', () => {
    expect(parseLap(0)).toBeNull();
    expect(parseLap(-1)).toBeNull();
    expect(parseLap(LAP_MAX_MS)).toBeNull();
    expect(parseLap(NaN)).toBeNull();
    expect(parseLap('1:08.4')).toBeNull();
    expect(parseLap(68_400.4)).toBe(68_400);
    expect(parseLap(LAP_MAX_MS - 1)).toBe(LAP_MAX_MS - 1);
  });

  it('닉네임은 16글자(코드 포인트)까지, 이모지를 반쪽으로 자르지 않는다. 아바타는 첫 글자(영문 대문자)', () => {
    expect(cleanNickname('가'.repeat(30))).toHaveLength(16);
    expect([...cleanNickname('😀'.repeat(20))!]).toHaveLength(16);
    expect(cleanNickname(42)).toBeNull();
    expect(initialOf('gt_racer')).toBe('G');
    expect(initialOf('레이서')).toBe('레');
    expect(initialOf('👍🏽fast')).toBe('👍🏽');
  });

  it('계정 기록: 서킷마다 싱글 레이스 · 기록 도전 두 칸, 순서대로. 기록 없는 칸도 있다(랩 없음)', () => {
    const s = { nickname: 'x', race: { coast: 63_061, canyon: 82_250, city: 64_905 }, challenge: { alpine: 84_120, city: 68_412 } };
    expect(accountLaps(s).map((l) => [l.key, l.name, l.kindName, l.ms, l.time])).toEqual([
      ['coast:race', '크레센트 베이', '싱글 레이스', 63_061, '1:03.061'],
      ['coast:challenge', '크레센트 베이', '기록 도전', null, null],
      ['alpine:race', '알프스 밸리', '싱글 레이스', null, null],
      ['alpine:challenge', '알프스 밸리', '기록 도전', 84_120, '1:24.120'],
      ['canyon:race', '레드 캐니언', '싱글 레이스', 82_250, '1:22.250'],
      ['canyon:challenge', '레드 캐니언', '기록 도전', null, null],
      ['city:race', '네오 시티', '싱글 레이스', 64_905, '1:04.905'],
      ['city:challenge', '네오 시티', '기록 도전', 68_412, '1:08.412'],
    ]);
    expect(accountLaps({ nickname: 'x', race: {}, challenge: {} }).map((l) => l.time)).toEqual(Array(8).fill(null));
  });

  it('서킷은 게임에서 고르는 것 모두, 같은 순서 · 같은 이름(「서킷」만 뗀다)', () => {
    const inGame = TRACKS.filter(isChallengeTrack);
    const shown = accountLaps({ nickname: 'x', race: {}, challenge: {} }).filter((l) => l.key.endsWith(':race'));
    expect(shown.map((l) => [l.key, l.name])).toEqual(inGame.map((t) => [`${t.id}:race`, t.name.ko.replace(/ 서킷$/, '')]));
  });

  it('가장 빠른 랩 하나(기록 띠): 두 종류 · 모든 서킷에서, 기록 있는 칸만', () => {
    expect(accountBest({ nickname: 'x', race: { coast: 70_000 }, challenge: { city: 64_905, coast: 69_000 } })).toMatchObject({
      key: 'city:challenge',
      name: '네오 시티',
      kindName: '기록 도전',
      time: '1:04.905',
    });
    expect(accountBest({ nickname: 'x', race: { coast: 63_061 }, challenge: {} })).toMatchObject({ key: 'coast:race', time: '1:03.061' });
    expect(accountBest({ nickname: 'x', race: {}, challenge: {} })).toBeNull();
  });

  describe('내 기록 표(site/index.html) — 로그인 전·받는 중·로그인 후가 같은 짜임', () => {
    const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
    const table = /<table class="laps"[\s\S]*?<\/table>/.exec(html)?.[0] ?? '';
    const all = accountLaps({ nickname: 'x', race: {}, challenge: {} });
    const SKEL = '<span class="skel"><span class="sr-only">불러오는 중</span></span>';

    it('줄은 서킷 이름, 열은 「싱글 레이스」·「기록 도전」, 칸 이름(data-lap)은 계정 기록과 같은 순서', () => {
      const rows = [...table.matchAll(/<th scope="row">([^<]+)<\/th>/g)].map((m) => m[1]);
      const cols = [...table.matchAll(/<th scope="col">([^<]+?) <span/g)].map((m) => m[1]);
      const cells = [...table.matchAll(/data-lap="([^"]+)"/g)].map((m) => m[1]);
      expect(rows).toEqual([...new Set(all.map((l) => l.name))]);
      expect(cols).toEqual([...new Set(all.map((l) => l.kindName))]);
      expect(cells).toEqual(all.map((l) => l.key));
    });

    it('열 이름 아래 짧은 설명 한 줄(같은 머리 칸 안 — 읽는 프로그램에는 「싱글 레이스 AI와 대결」)', () => {
      const heads = [...table.matchAll(/<th scope="col">([\s\S]*?)<\/th>/g)].map((m) => m[1]);
      expect(heads).toEqual(['싱글 레이스 <span class="laps__note">AI와 대결</span>', '기록 도전 <span class="laps__note">혼자 한 바퀴</span>']);
    });

    it('칸마다 받는 중의 빈 막대(읽어 주는 프로그램에는 「불러오는 중」)와 로그인 전의 빈 랩(–:––.–––, 「기록 없음」)', () => {
      const cells = [...table.matchAll(/<td data-lap="[^"]+">([\s\S]*?)<\/td>/g)].map((m) => m[1]);
      expect(cells).toHaveLength(all.length);
      for (const c of cells)
        expect(c).toBe(`${SKEL}<span class="lap is-none"><span aria-hidden="true">–:––.–––</span><span class="sr-only">기록 없음</span></span>`);
    });

    it('머리 왼쪽 칸 「최고 랩」은 화면에만 — 칸은 접근성 트리에 남아 열 머리가 밀리지 않는다', () => {
      expect(table).toMatch(/<thead>\s*<tr>\s*<td><span aria-hidden="true">최고 랩<\/span><\/td>\s*<th scope="col">/);
    });

    it('기록 띠 최고 랩 칸의 받는 중 빈 막대도 「불러오는 중」, 쓰이지 않는 이름표 표시(data-best-label)는 없다', () => {
      const best = /<li class="strip__cell strip__cell--best[\s\S]*?<\/li>/.exec(html)?.[0] ?? '';
      expect(best).toContain(SKEL);
      expect(html).not.toContain('data-best-label');
    });

    it('로그인 후에만 쓰던 따로 된 꼴(받는 중 · 로그인 후 목록)과 「기록이 없어요」 문장은 없다', () => {
      for (const gone of ['records__wait', 'records__acct', 'records__facts', 'data-acct-empty', '아직 계정에 남은 기록이 없어요']) expect(html).not.toContain(gone);
    });
  });
});
