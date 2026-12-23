import { afterEach, describe, expect, it, vi } from 'vitest';
import { httpApi, isPermanent, REQUEST_TIMEOUT_MS, type Api, type ApiResult } from './api';
import type { Submission } from './submission';
import { ACCOUNT_HEADER, type Board, type CourseBestAnswer, type MyRecordsAnswer, type RaceResult, type RivalAnswer, type RoomAnswer, type RoomEntryAnswer, type SubmitAnswer } from './types';

/** 가짜 fetch: 부른 인자를 남기고, 정한 답을 돌려준다(답 함수가 던지면 fetch가 던진 것과 같다). */
interface Call {
  url: string;
  init: RequestInit;
}
function fakeFetch(reply: (call: Call) => Response | Promise<Response>): { fn: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init: init ?? {} };
    calls.push(call);
    return reply(call);
  }) as typeof fetch;
  return { fn, calls };
}

/** 우리 서버처럼 JSON으로 답한다. */
const json = (status: number, body: unknown, headers?: Record<string, string>): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });

/** 배포 앞단(Vercel 404·게이트웨이 오류·방화벽)처럼 HTML로 답한다. */
const html = (status: number): Response => new Response('<!doctype html><h1>Not Found</h1>', { status, headers: { 'content-type': 'text/html' } });

/** signal이 끊기면 거절하는 약속(진짜 fetch처럼 — 끊기 전에는 끝나지 않는다). */
const untilAbort = (signal: AbortSignal | null | undefined): Promise<never> =>
  new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

const SUB: Submission = { trackId: 'coast', surface: 'wet', carId: 'porsche-911-gt3-rs', assists: 1, sim: 2, inputs: 'AAEC', clientLapMs: 81234.5 };
const RACE: RaceResult = {
  id: '3f2a6c1e-8b7d-4e0f-9a1b-2c3d4e5f6a7b',
  trackId: 'city',
  carId: 'porsche-911-gt3-rs',
  timeOfDay: 'night',
  weather: 'rain',
  bestLapMs: 92345.5,
  won: true,
  distanceKm: 14.2,
};

/** 열세 메서드를 한 번씩 부르는 법(모든 메서드에 같은 규칙이 걸리는지 볼 때). */
const EVERY_METHOD: readonly [string, (api: Api) => Promise<ApiResult<unknown>>][] = [
  ['nickname', (a) => a.nickname('김GT')],
  ['signup', (a) => a.signup('김GT', 'password1')],
  ['login', (a) => a.login('김GT', 'password1')],
  ['logout', (a) => a.logout()],
  ['deleteAccount', (a) => a.deleteAccount('password1')],
  ['submit', (a) => a.submit(SUB, 7)],
  ['board', (a) => a.board({ trackId: 'coast', surface: 'dry' })],
  ['myRecords', (a) => a.myRecords()],
  ['courseBest', (a) => a.courseBest({ trackId: 'coast', surface: 'dry' }, 7)],
  ['rival', (a) => a.rival({ trackId: 'coast', surface: 'dry', nickname: '김GT' }, 7)],
  ['race', (a) => a.race(RACE, 7)],
  ['room', (a) => a.room('048291')],
  ['enterRoom', (a) => a.enterRoom({ code: '048291' }, 7)],
];

afterEach(() => {
  vi.useRealTimers();
});

describe('요청 모양', () => {
  it.each([
    ['nickname', (a: Api) => a.nickname('김GT'), 'GET', '/api/nickname?name=%EA%B9%80GT', undefined],
    ['signup', (a: Api) => a.signup('김GT', 'pass word'), 'POST', '/api/signup', { nickname: '김GT', password: 'pass word' }],
    ['login', (a: Api) => a.login('김GT', 'pass word'), 'POST', '/api/login', { nickname: '김GT', password: 'pass word' }],
    ['logout', (a: Api) => a.logout(), 'POST', '/api/logout', undefined],
    ['deleteAccount', (a: Api) => a.deleteAccount('pass word'), 'DELETE', '/api/me', { password: 'pass word' }],
    ['submit', (a: Api) => a.submit(SUB, 7), 'POST', '/api/records', SUB],
    ['board(전체)', (a: Api) => a.board({ trackId: 'coast', surface: 'dry' }), 'GET', '/api/board?track=coast&surface=dry', undefined],
    ['board(등급 탭)', (a: Api) => a.board({ trackId: 'city', surface: 'snow', carClass: 'A' }), 'GET', '/api/board?track=city&surface=snow&class=A', undefined],
    ['myRecords', (a: Api) => a.myRecords(), 'GET', '/api/records', undefined],
    ['courseBest', (a: Api) => a.courseBest({ trackId: 'city', surface: 'wet' }, 7), 'GET', '/api/records?track=city&surface=wet', undefined],
    ['rival(전체)', (a: Api) => a.rival({ trackId: 'coast', surface: 'dry', nickname: '김GT' }, 7), 'GET', '/api/board?track=coast&surface=dry&rival=%EA%B9%80GT', undefined],
    [
      'rival(등급 탭)',
      (a: Api) => a.rival({ trackId: 'city', surface: 'snow', carClass: 'A', nickname: '김GT' }, 7),
      'GET',
      '/api/board?track=city&surface=snow&class=A&rival=%EA%B9%80GT',
      undefined,
    ],
    ['race', (a: Api) => a.race(RACE, 7), 'POST', '/api/race', RACE],
    ['room', (a: Api) => a.room('048291'), 'GET', '/api/room?code=048291', undefined],
    ['enterRoom(만들기)', (a: Api) => a.enterRoom({ create: true }, 7), 'POST', '/api/room', { create: true }],
    ['enterRoom(코드)', (a: Api) => a.enterRoom({ code: '048291' }, 7), 'POST', '/api/room', { code: '048291' }],
  ] as const)('%s → %s %s', async (_, call, method, url, body) => {
    const f = fakeFetch(() => json(200, {}));
    await call(httpApi('/api', f.fn));
    expect(f.calls).toHaveLength(1);
    const { url: got, init } = f.calls[0]!;
    expect(got).toBe(url);
    expect(init.method).toBe(method);
    expect(init.credentials).toBe('same-origin');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const type = new Headers(init.headers).get('content-type');
    if (body === undefined) {
      expect(init.body).toBeUndefined();
      expect(type).toBeNull();
    } else {
      expect(type).toBe('application/json');
      expect(JSON.parse(init.body as string)).toEqual(body);
    }
    // GET은 브라우저 캐시를 쓰지 않는다(서버도 no-store를 주지만 휴리스틱 캐시를 피한다)
    expect(init.cache).toBe(method === 'GET' ? 'no-store' : undefined);
    // 판을 올리는 요청(기록 · 레이스 판)과 조작 기록 받기(코스 최고 · 상대) · 입장권 받기만 계정 번호를 싣는다
    const carries = (url === '/api/records' && method === 'POST') || url === '/api/race' || url === '/api/room' || url.startsWith('/api/records?track=') || url.includes('&rival=');
    expect(new Headers(init.headers).get(ACCOUNT_HEADER)).toBe(carries ? '7' : null);
  });

  it('닉네임의 한글·공백·&·=·#도 그대로 서버에 닿는다(주소 인코딩)', async () => {
    const f = fakeFetch(() => json(200, { available: true }));
    const name = '김 GT&x=1#y+z';
    await httpApi('/api', f.fn).nickname(name);
    const url = new URL(f.calls[0]!.url, 'http://local.test');
    expect(url.pathname).toBe('/api/nickname');
    expect([...url.searchParams.keys()]).toEqual(['name']);
    expect(url.searchParams.get('name')).toBe(name);
  });

  it('base를 바꾸면 그 아래로 부른다', async () => {
    const f = fakeFetch(() => json(200, { nickname: '김GT' }));
    await httpApi('https://example.test/v1', f.fn).myRecords();
    expect(f.calls[0]!.url).toBe('https://example.test/v1/records');
  });

  it('fetch를 넘기지 않으면 전역 fetch를 부를 때마다 찾는다(나중에 바뀐 fetch도 쓴다)', async () => {
    const api = httpApi();
    const f = fakeFetch(() => json(200, { nickname: '김GT' }));
    vi.stubGlobal('fetch', f.fn);
    try {
      expect(await api.myRecords()).toEqual({ ok: true, value: { nickname: '김GT' } });
      expect(f.calls[0]!.url).toBe('/api/records');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('성공 답', () => {
  it('nickname: 쓸 수 없어도 200 — 답(available·problem)을 그대로', async () => {
    const f = fakeFetch(() => json(200, { available: false, problem: 'taken' }));
    expect(await httpApi('/api', f.fn).nickname('김GT')).toEqual({ ok: true, value: { available: false, problem: 'taken' } });
  });

  it.each([
    ['signup', (a: Api) => a.signup('김GT', 'password1')],
    ['login', (a: Api) => a.login('김GT', 'password1')],
  ] as const)('%s → 닉네임', async (_, call) => {
    const f = fakeFetch(() => json(200, { nickname: '김GT' }));
    expect(await call(httpApi('/api', f.fn))).toEqual({ ok: true, value: { nickname: '김GT' } });
  });

  it.each([
    ['logout', (a: Api) => a.logout()],
    ['deleteAccount', (a: Api) => a.deleteAccount('password1')],
    ['race', (a: Api) => a.race(RACE, 7)],
  ] as const)('%s → null', async (_, call) => {
    const f = fakeFetch(() => json(200, { ok: true }));
    expect(await call(httpApi('/api', f.fn))).toEqual({ ok: true, value: null });
  });

  it('submit → 서버 랩과 순위', async () => {
    const answer: SubmitAnswer = { lapMs: 81234.25, improved: true, rank: 3, prevRank: 7, total: 42 };
    const f = fakeFetch(() => json(200, answer));
    expect(await httpApi('/api', f.fn).submit(SUB, 7)).toEqual({ ok: true, value: answer });
  });

  it('myRecords → 계정 번호·닉네임과 내 기록', async () => {
    const mine: MyRecordsAnswer = {
      id: 7,
      nickname: '김GT',
      challenge: [{ sim: 2, trackId: 'coast', surface: 'dry', carId: 'porsche-911-gt3-rs', assists: 0, lapMs: 80000, date: '2026-12-14T01:02:03.000Z' }],
      race: [{ trackId: 'city', races: 2, wins: 1, distanceKm: 28.4 }],
    };
    const f = fakeFetch(() => json(200, mine));
    expect(await httpApi('/api', f.fn).myRecords()).toEqual({ ok: true, value: mine });
  });

  it('courseBest → 그 코스의 내 최고와 조작 기록(없으면 best 없는 답 그대로)', async () => {
    const best: CourseBestAnswer = {
      best: { sim: 2, trackId: 'coast', surface: 'dry', carId: 'porsche-911-gt3-rs', assists: 0, lapMs: 80000, date: '2026-12-14T01:02:03.000Z', inputs: 'AAEC' },
    };
    expect(await httpApi('/api', fakeFetch(() => json(200, best)).fn).courseBest({ trackId: 'coast', surface: 'dry' }, 7)).toEqual({ ok: true, value: best });
    expect(await httpApi('/api', fakeFetch(() => json(200, {})).fn).courseBest({ trackId: 'coast', surface: 'dry' }, 7)).toEqual({ ok: true, value: {} });
  });

  it('rival → 상대 줄과 조작 기록(범위 밖·없으면 rival 없는 답 그대로)', async () => {
    const rival: RivalAnswer = { rival: { nickname: '달리는거북이', rank: 3, carId: 'ferrari-812-competizione', assists: 1, lapMs: 78123.5, inputs: 'AAEC' } };
    const q = { trackId: 'coast', surface: 'dry', nickname: '달리는거북이' } as const;
    expect(await httpApi('/api', fakeFetch(() => json(200, rival)).fn).rival(q, 7)).toEqual({ ok: true, value: rival });
    expect(await httpApi('/api', fakeFetch(() => json(200, {})).fn).rival(q, 7)).toEqual({ ok: true, value: {} });
  });

  it('room → 방장 닉네임, enterRoom → 코드 · 방 주소 · 입장권(없는 방이면 둘 다 빈 답 그대로)', async () => {
    const found: RoomAnswer = { room: { host: '김GT' } };
    const entry: RoomEntryAnswer = { code: '048291', url: 'wss://room.example', ticket: 'a.b' };
    expect(await httpApi('/api', fakeFetch(() => json(200, found)).fn).room('048291')).toEqual({ ok: true, value: found });
    expect(await httpApi('/api', fakeFetch(() => json(200, {})).fn).room('048291')).toEqual({ ok: true, value: {} });
    expect(await httpApi('/api', fakeFetch(() => json(200, entry)).fn).enterRoom({ create: true }, 7)).toEqual({ ok: true, value: entry });
    expect(await httpApi('/api', fakeFetch(() => json(200, {})).fn).enterRoom({ code: '048291' }, 7)).toEqual({ ok: true, value: {} });
  });

  it('board → 순위표', async () => {
    const board: Board = {
      top: [{ rank: 1, nickname: '김GT', lapMs: 80000, carId: 'porsche-911-gt3-rs', assists: 0, me: true }],
      me: { rank: 1, nickname: '김GT', lapMs: 80000, carId: 'porsche-911-gt3-rs', assists: 0, me: true },
      total: 1,
    };
    const f = fakeFetch(() => json(200, board));
    expect(await httpApi('/api', f.fn).board({ trackId: 'coast', surface: 'dry' })).toEqual({ ok: true, value: board });
  });
});

describe('실패 답 → 오류 종류(상태 · 서버 오류 코드)', () => {
  it.each<[string, Response, { error: string; detail?: string }]>([
    // 로그인 필요·틀림 — 계정 지우기에서 비밀번호만 틀리면 detail 'password'(화면이 로그인 풀림과 가른다)
    ['401 auth', json(401, { error: 'auth' }), { error: 'auth' }],
    ['401 auth + password', json(401, { error: 'auth', detail: 'password' }), { error: 'auth', detail: 'password' }],
    // 가입 규칙 — 칸 아래 안내에 쓴다
    ['400 nick', json(400, { error: 'nick', detail: 'banned' }), { error: 'nick', detail: 'banned' }],
    ['400 password', json(400, { error: 'password', detail: 'short' }), { error: 'password', detail: 'short' }],
    ['409 taken', json(409, { error: 'taken' }), { error: 'taken' }],
    ['409 version', json(409, { error: 'version' }), { error: 'version' }],
    ['409 account', json(409, { error: 'account' }), { error: 'account' }],
    // 확인되지 않은 기록(설계 2-5) — detail은 서버의 까닭(로그·디버깅용)
    ['400 cell', json(400, { error: 'cell' }), { error: 'rejected', detail: 'cell' }],
    ['400 decode', json(400, { error: 'decode' }), { error: 'rejected', detail: 'decode' }],
    ['400 ticks', json(400, { error: 'ticks' }), { error: 'rejected', detail: 'ticks' }],
    ['400 empty', json(400, { error: 'empty' }), { error: 'rejected', detail: 'empty' }],
    ['400 order', json(400, { error: 'order' }), { error: 'rejected', detail: 'order' }],
    ['400 mode', json(400, { error: 'mode' }), { error: 'rejected', detail: 'mode' }],
    ['400 value', json(400, { error: 'value' }), { error: 'rejected', detail: 'value' }],
    ['400 repeat', json(400, { error: 'repeat' }), { error: 'rejected', detail: 'repeat' }],
    ['400 recover', json(400, { error: 'recover' }), { error: 'rejected', detail: 'recover' }],
    ['422 rejected unfinished', json(422, { error: 'rejected', detail: 'unfinished' }), { error: 'rejected', detail: 'unfinished' }],
    ['422 rejected overrun', json(422, { error: 'rejected', detail: 'overrun' }), { error: 'rejected', detail: 'overrun' }],
    ['429 limited', json(429, { error: 'limited' }), { error: 'limited' }],
    ['429 HTML(앞단 방화벽)', html(429), { error: 'limited' }],
    // 서버 오류
    ['500 server', json(500, { error: 'server' }), { error: 'server', detail: 'server' }],
    ['502 HTML(게이트웨이)', html(502), { error: 'server', detail: 'http 502' }],
    ['504 빈 몸통', new Response('', { status: 504 }), { error: 'server', detail: 'http 504' }],
    ['503 room(친구 방을 쓸 수 없음)', json(503, { error: 'room' }), { error: 'server', detail: 'room' }],
    ['503 + 다른 코드도 server', json(503, { error: 'auth' }), { error: 'server', detail: 'auth' }],
    // 우리 쪽 버그·배포 문제 — 사람이 고칠 수 없으니 server(detail로 디버깅)
    ['400 body', json(400, { error: 'body' }), { error: 'server', detail: 'body' }],
    ['400 query', json(400, { error: 'query' }), { error: 'server', detail: 'query' }],
    ['403 origin', json(403, { error: 'origin' }), { error: 'server', detail: 'origin' }],
    ['405 method', json(405, { error: 'method' }), { error: 'server', detail: 'method' }],
    ['413 size', json(413, { error: 'size' }), { error: 'server', detail: 'size' }],
    ['415 type', json(415, { error: 'type' }), { error: 'server', detail: 'type' }],
    ['404 HTML(배포 — 모르는 경로)', html(404), { error: 'server', detail: 'http 404' }],
    ['404 route(개발 서버 — 모르는 경로)', json(404, { error: 'route' }), { error: 'server', detail: 'route' }],
    ['401 HTML(배포 보호) — 로그인 풀림으로 읽지 않는다', html(401), { error: 'server', detail: 'http 401' }],
    ['418 모르는 상태', json(418, {}), { error: 'server', detail: 'http 418' }],
    ['400 모르는 코드', json(400, { error: 'teapot' }), { error: 'server', detail: 'teapot' }],
    ['400 코드가 객체의 기본 속성 이름', json(400, { error: 'toString' }), { error: 'server', detail: 'toString' }],
    ['400 코드가 글자가 아님', json(400, { error: 42, detail: 7 }), { error: 'server', detail: 'http 400' }],
    ['400 몸통이 배열', json(400, ['nick']), { error: 'server', detail: 'http 400' }],
  ])('%s', async (_, res, want) => {
    const f = fakeFetch(() => res);
    expect(await httpApi('/api', f.fn).myRecords()).toStrictEqual({ ok: false, ...want });
  });

  it.each<[string, Response, { error: string; retryAfterSec?: number }]>([
    ['401 auth(로그인 전·만료 — 상대 받기는 로그인해야 한다)', json(401, { error: 'auth' }), { error: 'auth' }],
    ['429 limited(한도)', json(429, { error: 'limited' }, { 'retry-after': '600' }), { error: 'limited', retryAfterSec: 600 }],
  ])('rival: %s', async (_, res, want) => {
    const f = fakeFetch(() => res);
    expect(await httpApi('/api', f.fn).rival({ trackId: 'coast', surface: 'dry', nickname: '김GT' }, 7)).toStrictEqual({ ok: false, ...want });
  });

  it.each(EVERY_METHOD)('%s도 같은 규칙으로 답한다', async (_, call) => {
    const f = fakeFetch(() => json(409, { error: 'version' }));
    expect(await call(httpApi('/api', f.fn))).toStrictEqual({ ok: false, error: 'version' });
  });
});

describe('429 Retry-After(초)', () => {
  it.each<[string, Record<string, string>, number | undefined]>([
    ['정수 초', { 'retry-after': '3600' }, 3600],
    ['0초', { 'retry-after': '0' }, 0],
    ['앞뒤 공백', { 'retry-after': ' 90 ' }, 90],
    ['머리글 없음', {}, undefined],
    ['HTTP 날짜', { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }, undefined],
    ['소수', { 'retry-after': '1.5' }, undefined],
    ['음수', { 'retry-after': '-5' }, undefined],
    ['글자', { 'retry-after': 'soon' }, undefined],
    ['빈 값', { 'retry-after': '' }, undefined],
  ])('%s', async (_, headers, want) => {
    const f = fakeFetch(() => json(429, { error: 'limited' }, headers));
    const r = await httpApi('/api', f.fn).submit(SUB, 7);
    expect(r).toStrictEqual(want === undefined ? { ok: false, error: 'limited' } : { ok: false, error: 'limited', retryAfterSec: want });
  });

  it('429가 아니면 Retry-After를 보지 않는다', async () => {
    const f = fakeFetch(() => json(503, { error: 'server' }, { 'retry-after': '60' }));
    expect(await httpApi('/api', f.fn).myRecords()).toStrictEqual({ ok: false, error: 'server', detail: 'server' });
  });
});

describe('닿지 못함 · 이상한 답 — 메서드는 던지지 않는다', () => {
  it.each(EVERY_METHOD)('%s: fetch가 거절하면 offline', async (_, call) => {
    const f = fakeFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(call(httpApi('/api', f.fn))).resolves.toStrictEqual({ ok: false, error: 'offline' });
  });

  it.each(EVERY_METHOD)('%s: fetch가 바로 던져도 offline', async (_, call) => {
    const fn = (() => {
      throw new TypeError('bad');
    }) as unknown as typeof fetch;
    await expect(call(httpApi('/api', fn))).resolves.toStrictEqual({ ok: false, error: 'offline' });
  });

  it('요청을 만들다 던지면(우리 쪽 버그 — 몸통을 JSON으로 못 바꿈) offline으로 감추지 않고 보내지도 않는다', async () => {
    const f = fakeFetch(() => json(200, {}));
    const bad = { ...SUB, clientLapMs: 1n } as unknown as Submission;
    await expect(httpApi('/api', f.fn).submit(bad, 7)).rejects.toThrow(TypeError);
    expect(f.calls).toHaveLength(0);
  });

  it('몸통을 읽다 끊기면 offline', async () => {
    const f = fakeFetch(() => new Response(new ReadableStream({ start: (c) => c.error(new TypeError('network')) }), { status: 200 }));
    expect(await httpApi('/api', f.fn).myRecords()).toStrictEqual({ ok: false, error: 'offline' });
  });

  it.each<[string, Response]>([
    ['HTML', html(200)],
    ['빈 몸통', new Response('', { status: 200 })],
    ['JSON 글자', json(200, 'ok')],
    ['JSON null', json(200, null)],
    ['JSON 배열', json(200, [])],
  ])('2xx인데 몸통이 객체가 아니면 server(%s)', async (_, res) => {
    const f = fakeFetch(() => res);
    expect(await httpApi('/api', f.fn).myRecords()).toStrictEqual({ ok: false, error: 'server', detail: 'http 200' });
  });

  it('logout·deleteAccount·race도 2xx 몸통이 JSON이 아니면 server', async () => {
    const f = fakeFetch(() => html(200));
    expect(await httpApi('/api', f.fn).logout()).toStrictEqual({ ok: false, error: 'server', detail: 'http 200' });
    expect(await httpApi('/api', f.fn).deleteAccount('password1')).toStrictEqual({ ok: false, error: 'server', detail: 'http 200' });
    expect(await httpApi('/api', f.fn).race(RACE, 7)).toStrictEqual({ ok: false, error: 'server', detail: 'http 200' });
  });

  it('race: 몸통 검사 실패(400 body)는 server + detail body — 브라우저가 보내기 전에 같은 검사(checkRaceResult)를 하므로 우리 쪽 버그다', async () => {
    const f = fakeFetch(() => json(400, { error: 'body' }));
    expect(await httpApi('/api', f.fn).race(RACE, 7)).toStrictEqual({ ok: false, error: 'server', detail: 'body' });
  });
});

describe('isPermanent — 다시 보내도 결코 성공하지 않는 실패', () => {
  it.each(['body', 'size', 'type', 'method', 'query'])('server + detail %s(우리 쪽 버그인 4xx)는 영구 실패', (detail) => {
    expect(isPermanent({ ok: false, error: 'server', detail })).toBe(true);
  });

  it('서버 오류·출처·앞단 상태·그 밖의 실패·성공은 영구 실패가 아니다(다음에 다시)', () => {
    const retry: ApiResult<null>[] = [
      { ok: false, error: 'server', detail: 'server' },
      { ok: false, error: 'server', detail: 'origin' },
      { ok: false, error: 'server', detail: 'http 502' },
      { ok: false, error: 'server' },
      { ok: false, error: 'offline' },
      { ok: false, error: 'limited', retryAfterSec: 60 },
      { ok: false, error: 'auth' },
      { ok: false, error: 'rejected', detail: 'body' },
      { ok: true, value: null },
    ];
    expect(retry.filter(isPermanent)).toEqual([]);
  });

  it('실제 400 body 답(race)도 영구 실패로 읽힌다', async () => {
    const f = fakeFetch(() => json(400, { error: 'body' }));
    expect(isPermanent(await httpApi('/api', f.fn).race(RACE, 7))).toBe(true);
  });
});

describe('제한 시간', () => {
  it(`답이 없으면 기본 ${REQUEST_TIMEOUT_MS / 1000}초 뒤 끊고 offline`, async () => {
    vi.useFakeTimers();
    const f = fakeFetch((c) => untilAbort(c.init.signal));
    let result: ApiResult<unknown> | undefined;
    void httpApi('/api', f.fn)
      .board({ trackId: 'coast', surface: 'dry' })
      .then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect(result).toBeUndefined();
    expect(f.calls[0]!.init.signal!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.calls[0]!.init.signal!.aborted).toBe(true);
    expect(result).toStrictEqual({ ok: false, error: 'offline' });
  });

  it('제한 시간은 httpApi에서 바꿀 수 있다', async () => {
    vi.useFakeTimers();
    const f = fakeFetch((c) => untilAbort(c.init.signal));
    let result: ApiResult<unknown> | undefined;
    void httpApi('/api', f.fn, 50)
      .myRecords()
      .then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(49);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toStrictEqual({ ok: false, error: 'offline' });
  });

  it('머리글은 왔는데 몸통이 오다 멈춰도 제한 시간에 끝난다', async () => {
    vi.useFakeTimers();
    const f = fakeFetch((c) => {
      const signal = c.init.signal!;
      const body = new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(new TextEncoder().encode('{"nick'));
          signal.addEventListener('abort', () => ctrl.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    });
    let result: ApiResult<unknown> | undefined;
    void httpApi('/api', f.fn, 50)
      .myRecords()
      .then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(50);
    expect(result).toStrictEqual({ ok: false, error: 'offline' });
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ['성공', () => json(200, { nickname: '김GT' })],
    ['오류 답', () => json(500, { error: 'server' })],
    ['fetch 거절', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('끝나면 타이머를 치운다(%s)', async (_, reply) => {
    vi.useFakeTimers();
    const f = fakeFetch(reply);
    await httpApi('/api', f.fn).myRecords();
    expect(vi.getTimerCount()).toBe(0);
  });
});
