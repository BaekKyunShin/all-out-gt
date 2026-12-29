import { afterEach, describe, expect, it, vi } from 'vitest';
import { fromBase64, toBase64 } from '../../src/core/base64';
import { CARS } from '../../src/data/cars';
import { SURFACES } from '../../src/data/challenge';
import { isChallengeTrack, TRACKS } from '../../src/data/tracks';
import { checkNick, nickKey } from '../../src/online/nickname';
import type { Submission } from '../../src/online/submission';
import { openTicket } from '../../src/online/room/ticket';
import { ACCOUNT_HEADER, type Board, type CourseBestAnswer, type MyRecordsAnswer, type RoomEntry } from '../../src/online/types';
import { decodeInputs, encodeInputs } from '../../src/sim/race/ghostCodec';
import { checkInputLog, MAX_CHANGES, MAX_RECOVERS } from '../../src/sim/race/inputLogCheck';
import fixture from '../../src/sim/race/lapFixture.json';
import { MAX_RECORD_TICKS } from '../../src/sim/step';
import { SIM_VERSION } from '../../src/sim/version';
import { DEVICE_COOKIE, newDevice, SESSION_COOKIE } from '../auth/token';
import type { Db } from '../db/db';
import { deviceSubject, ipSubject, LIMITS, nickSubject, type LimitKind } from '../limits';
import type { RoomServer } from '../rooms';
import { fixtureSubmission, raceBody, useMemoryDb } from '../testKit';
import { handle, MAX_BODY, type Deps, type Route } from './handlers';

/** HTTP 처리기(설계 3-2 · 6절). Request를 직접 만들어 부른다. PGlite 하나를 파일 전체가 같이 쓰고 시험마다 표를 비운다. */

const SALT = 'test-salt-0123456789';
const SITE = 'https://alloutgt.com';
const IP = '203.0.113.7';
const PW = '비밀번호-12345';

const { db, fill, count } = useMemoryDb();
const deps: Deps = { db, ipSalt: SALT };
afterEach(() => {
  vi.restoreAllMocks();
});

interface Call {
  method?: string;
  /** JSON으로 보낼 몸통. */
  body?: unknown;
  /** 그대로 보낼 몸통(JSON이 아닌 것 · 큰 것). */
  raw?: string;
  cookie?: string;
  /** 기본은 같은 출처. null이면 머리글 없음. */
  origin?: string | null;
  type?: string;
  query?: string;
  /** 처리기가 받는 요청 주소의 출처(앞단을 거치면 http·내부 호스트일 수 있다). */
  site?: string;
  /** 더 붙일 머리글(x-forwarded-proto 등). */
  headers?: Record<string, string>;
}
function request(route: Route, c: Call = {}): Request {
  const site = c.site ?? SITE;
  const method = c.method ?? 'GET';
  const headers = new Headers({ 'x-forwarded-for': IP, ...c.headers });
  const origin = c.origin === undefined ? site : c.origin;
  if (origin !== null) headers.set('origin', origin);
  if (c.cookie) headers.set('cookie', c.cookie);
  const body = c.raw ?? (c.body === undefined ? undefined : JSON.stringify(c.body));
  if (body !== undefined) headers.set('content-type', c.type ?? 'application/json');
  return new Request(`${site}/api/${route}${c.query ?? ''}`, { method, headers, body });
}
const call = (route: Route, c: Call = {}) => handle(route, request(route, c), deps);
const post = (route: Route, body?: unknown, c: Call = {}) => call(route, { method: 'POST', body, ...c });
const read = async <T = unknown>(res: Response) => ({ status: res.status, body: (await res.json()) as T });

/** 답의 Set-Cookie 중 로그인 쿠키(없으면 undefined). */
const sessionSetCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
/** 다음 요청의 Cookie 머리글로 쓸 꼴. */
const cookieFrom = (res: Response) => sessionSetCookie(res)!.split(';')[0]!;
/** 답의 Set-Cookie 중 가입 브라우저 쿠키(없으면 undefined). */
const deviceSetCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith(`${DEVICE_COOKIE}=`));

async function join(nickname = 'kim'): Promise<string> {
  const res = await post('signup', { nickname, password: PW });
  expect(res.status).toBe(200);
  return cookieFrom(res);
}
const myIp = () => ipSubject(request('signup'), SALT);
const BOARD = `?track=${fixture.trackId}&surface=dry`;
const playerId = async (nickname: string) => (await db.query<{ id: number }>(`SELECT id FROM players WHERE nickname = $1`, [nickname]))[0]!.id;

describe('흐름: 가입 → 쿠키 → 기록 올리기 → 순위표에 내 줄', () => {
  it('끝까지', async () => {
    const signup = await post('signup', { nickname: 'Speed_Kim', password: PW });
    expect(await read(signup.clone())).toEqual({ status: 200, body: { id: 1, nickname: 'Speed_Kim' } }); // 시험마다 번호를 1부터(RESTART IDENTITY)
    expect(sessionSetCookie(signup)).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{43}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=31536000; Secure$`));
    const cookie = cookieFrom(signup);

    expect(await read(await call('records', { cookie }))).toEqual({ status: 200, body: { id: 1, nickname: 'Speed_Kim', challenge: [], race: [] } });
    expect(await read(await post('records', fixtureSubmission({ clientLapMs: fixture.lapMs }), { cookie }))).toEqual({
      status: 200,
      body: { lapMs: fixture.lapMs, improved: true, rank: 1, total: 1 },
    });
    const mine = { rank: 1, nickname: 'Speed_Kim', lapMs: fixture.lapMs, carId: fixture.carId, assists: 0, me: true };
    expect(await read(await call('board', { query: BOARD, cookie }))).toEqual({ status: 200, body: { top: [mine], me: mine, total: 1 } });
    expect(await read(await call('board', { query: BOARD }))).toEqual({ status: 200, body: { top: [{ ...mine, me: false }], total: 1 } });
  });

  it('답은 늘 JSON · 저장 금지(Cache-Control: no-store) — 성공도 오류도', async () => {
    for (const res of [await call('board', { query: BOARD }), await call('records'), await call('signup'), await post('signup', undefined, { origin: null })]) {
      expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('http(개발 서버)에서는 쿠키에 Secure를 붙이지 않는다', async () => {
    const res = await post('signup', { nickname: 'kim', password: PW }, { site: 'http://localhost:5173' });
    expect(sessionSetCookie(res)).not.toContain('Secure');
    expect(deviceSetCookie(res)).not.toContain('Secure');
  });

  it('배포(secureCookies)에서는 요청 주소·앞단 머리글이 http여도 모든 로그인 쿠키에 Secure — 가입 · 로그인 · 다시 주기 · 지우기', async () => {
    const prod: Deps = { ...deps, secureCookies: true };
    const plain = { site: 'http://alloutgt.com', headers: { 'x-forwarded-proto': 'http' } };
    const send = (route: Route, c: Call) => handle(route, request(route, { ...plain, ...c }), prod);
    const signup = await send('signup', { method: 'POST', body: { nickname: 'kim', password: PW } });
    const login = await send('login', { method: 'POST', body: { nickname: 'kim', password: PW } });
    const cookie = cookieFrom(login);
    await db.query(`UPDATE sessions SET last_seen = now() - interval '2 days'`);
    const renewed = await send('records', { cookie });
    const unknown = await send('records', { cookie: `${SESSION_COOKIE}=unknown-token` });
    const logout = await send('logout', { method: 'POST', cookie });
    for (const res of [signup, login, renewed, unknown, logout]) expect(sessionSetCookie(res)).toMatch(/; Secure$/);
    expect(deviceSetCookie(signup)).toMatch(/; Secure$/);
  });
});

describe('공통 규칙(설계 6절)', () => {
  it('GET이 아닌 요청은 같은 출처만 — Origin이 없거나 다르면 403, 아무것도 하지 않는다', async () => {
    expect(await read(await post('signup', { nickname: 'kim', password: PW }, { origin: null }))).toEqual({ status: 403, body: { error: 'origin' } });
    expect(await read(await post('signup', { nickname: 'kim', password: PW }, { origin: 'https://evil.example' }))).toEqual({ status: 403, body: { error: 'origin' } });
    expect(await read(await post('signup', { nickname: 'kim', password: PW }, { origin: 'http://alloutgt.com' }))).toMatchObject({ status: 403 });
    expect((await db.query(`SELECT 1 FROM players`)).length).toBe(0);
    const cookie = await join();
    expect((await call('me', { method: 'DELETE', body: { password: PW }, cookie, origin: 'https://evil.example' })).status).toBe(403);
    expect((await post('logout', undefined, { cookie, origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('records', { cookie })).status).toBe(200);
  });

  describe('앞단(Vercel)을 거쳐 함수가 받는 주소가 http·내부 호스트일 때 — 공개 출처는 전달 머리글로', () => {
    const behind = { site: 'http://internal:3000', origin: SITE };
    const forwarded = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'alloutgt.com' };

    it('x-forwarded-proto · x-forwarded-host가 페이지 출처와 같으면 받고, 쿠키에 Secure', async () => {
      const res = await post('signup', { nickname: 'kim', password: PW }, { ...behind, headers: forwarded });
      expect(res.status).toBe(200);
      expect(sessionSetCookie(res)).toMatch(/; Secure$/);
    });

    it('전달된 호스트가 다르면 403', async () => {
      const res = await post('signup', { nickname: 'kim', password: PW }, { ...behind, headers: { ...forwarded, 'x-forwarded-host': 'other.vercel.app' } });
      expect(await read(res)).toEqual({ status: 403, body: { error: 'origin' } });
    });

    it('전달 머리글이 없으면 요청 주소(http://internal:3000)로 보고 403', async () => {
      expect((await post('signup', { nickname: 'kim', password: PW }, behind)).status).toBe(403);
    });

    it('허용 목록(ALLOWED_ORIGINS)에 있는 출처는 전달 머리글이 없어도 받는다 — 목록 밖은 그대로 403', async () => {
      const listed = { ...deps, allowedOrigins: [SITE] };
      const ok = await handle('signup', request('signup', { method: 'POST', body: { nickname: 'kim', password: PW }, ...behind }), listed);
      expect(ok.status).toBe(200);
      const evil = request('signup', { method: 'POST', body: { nickname: 'lee', password: PW }, ...behind, origin: 'https://evil.example' });
      expect((await handle('signup', evil, listed)).status).toBe(403);
    });
  });

  it('GET은 다른 출처도 받는다(바꾸는 것이 없다)', async () => {
    expect((await call('board', { query: BOARD, origin: 'https://evil.example' })).status).toBe(200);
  });

  it('허락하지 않는 방법 → 405 + Allow', async () => {
    const get = await call('signup');
    expect(await read(get.clone())).toEqual({ status: 405, body: { error: 'method' } });
    expect(get.headers.get('allow')).toBe('POST');
    const put = await call('me', { method: 'PUT', body: {} });
    expect(put.status).toBe(405);
    expect(put.headers.get('allow')).toBe('DELETE');
    // 나(GET /api/me)는 없다 — 계정은 「내 기록」 답에 같이 온다
    expect((await call('me', { cookie: await join() })).status).toBe(405);
    expect((await post('board')).headers.get('allow')).toBe('GET');
    expect((await call('records', { method: 'DELETE' })).headers.get('allow')).toBe('GET, POST');
    expect((await call('race')).headers.get('allow')).toBe('POST');
  });

  it('몸통은 JSON만 — 다른 형식 415, application/json; charset=utf-8은 받는다', async () => {
    expect(await read(await post('signup', undefined, { raw: 'nickname=kim', type: 'application/x-www-form-urlencoded' }))).toEqual({ status: 415, body: { error: 'type' } });
    expect((await post('signup', undefined, { raw: JSON.stringify({ nickname: 'kim', password: PW }), type: 'text/plain' })).status).toBe(415);
    expect((await post('signup', { nickname: 'kim', password: PW }, { type: 'application/json; charset=utf-8' })).status).toBe(200);
  });

  it(`몸통이 ${MAX_BODY.toLocaleString()}자를 넘으면 413`, async () => {
    expect(MAX_BODY).toBe(125_000);
    expect(await read(await post('signup', undefined, { raw: 'x'.repeat(MAX_BODY + 1) }))).toEqual({ status: 413, body: { error: 'size' } });
    expect((await post('signup', undefined, { raw: ' '.repeat(MAX_BODY - 2) + '{}' })).status).toBe(400); // 상한 안: 읽고 나서 모양 검사
  });

  it('조작 기록 검사가 받는 가장 큰 기록(변화·복귀 상한)도 몸통 상한 안에 든다', () => {
    const change = { tick: 0, throttle: 1, brake: 1, steer: -1, handbrake: true, nitro: true, steerMode: 'keyboard' } as const;
    const log = {
      ticks: MAX_RECORD_TICKS,
      // 바로 앞과 같은 변화는 받지 않는다(repeat) — 조향을 번갈아(크기는 값과 상관없다)
      changes: Array.from({ length: MAX_CHANGES }, (_, tick) => ({ ...change, tick, steer: tick % 2 === 0 ? -1 : 1 })),
      recovers: Array.from({ length: MAX_RECOVERS }, (_, i) => MAX_CHANGES + i),
    };
    expect(checkInputLog(log)).toBeUndefined();
    const longest = (ids: readonly string[]) => ids.reduce((a, b) => (b.length > a.length ? b : a));
    const body: Submission = {
      trackId: longest(TRACKS.map((t) => t.id)),
      surface: 'snow',
      carId: longest(CARS.map((c) => c.id)),
      assists: 2,
      sim: SIM_VERSION,
      inputs: toBase64(encodeInputs(log)),
      clientLapMs: -Number.MAX_VALUE,
    };
    expect(JSON.stringify(body).length).toBeLessThanOrEqual(MAX_BODY);
  });

  it('content-length가 상한을 넘으면 몸통을 읽지 않고 413', async () => {
    const never = new ReadableStream({
      pull() {
        throw new Error('몸통을 읽었다');
      },
    });
    const req = new Request(`${SITE}/api/signup`, {
      method: 'POST',
      headers: { origin: SITE, 'content-type': 'application/json', 'content-length': String(MAX_BODY + 1) },
      body: never,
      duplex: 'half',
    } as RequestInit);
    expect(await read(await handle('signup', req, deps))).toEqual({ status: 413, body: { error: 'size' } });
  });

  it('JSON이 아니거나 모양이 틀린 몸통 → 400 body', async () => {
    for (const raw of ['{', 'null', '[]', '"kim"', '{"nickname":"kim"}', '{"nickname":1,"password":"12345678"}']) {
      expect(await read(await post('signup', undefined, { raw })), raw).toEqual({ status: 400, body: { error: 'body' } });
    }
  });

  it('준비물이 없으면(배포 설정 누락) 500 server', async () => {
    expect(await read(await handle('board', request('board', { query: BOARD }), undefined))).toEqual({ status: 500, body: { error: 'server' } });
  });

  it('예상 못 한 오류 → 500 server + 로그 한 줄(비밀번호·열쇠는 남기지 않는다)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken: Db = { query: () => Promise.reject(new Error('연결 끊김')) };
    const res = await handle('signup', request('signup', { method: 'POST', body: { nickname: 'kim', password: PW } }), { db: broken, ipSalt: SALT });
    expect(await read(res)).toEqual({ status: 500, body: { error: 'server' } });
    expect(error).toHaveBeenCalledTimes(1);
    const line = String(error.mock.calls[0]![0]);
    expect(line).toContain('signup');
    expect(line).toContain('연결 끊김');
    expect(line).not.toContain(PW);
  });

  it('로그에 남기는 오류 문장에서 DB 접속 문자열(비밀번호 포함)은 가린다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const leaky: Db = { query: () => Promise.reject(new Error('not a valid URL (connection string: postgresql://user:pw-secret@ep-x.neon.tech/db) and postgres://a:b@c/d')) };
    await handle('signup', request('signup', { method: 'POST', body: { nickname: 'kim', password: PW } }), { db: leaky, ipSalt: SALT });
    const line = String(error.mock.calls[0]![0]);
    expect(line).not.toContain('pw-secret');
    expect(line).not.toContain('a:b@c');
    expect(line).toContain('not a valid URL');
  });
});

describe('가입 · 로그인 · 로그아웃', () => {
  it('가입 실패: 닉네임 규칙 400 · 비밀번호 길이 400 · 중복 409 · 한도 429(+ Retry-After)', async () => {
    expect(await read(await post('signup', { nickname: 'a', password: PW }))).toEqual({ status: 400, body: { error: 'nick', detail: 'short' } });
    expect(await read(await post('signup', { nickname: 'kim', password: 'short' }))).toEqual({ status: 400, body: { error: 'password', detail: 'short' } });
    expect(await read(await post('signup', { nickname: 'kim', password: '12345678' }))).toEqual({ status: 409, body: { error: 'version', detail: 'common' } });
    await join('kim');
    expect(await read(await post('signup', { nickname: 'KIM', password: PW }))).toEqual({ status: 409, body: { error: 'taken' } });
    await fill('signupIp', myIp(), LIMITS.signupIp.max);
    const limited = await post('signup', { nickname: 'lee', password: PW });
    expect(await read(limited.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(limited.headers.get('retry-after')).toBe(String(LIMITS.signupIp.windowSec));
  });

  it('로그인: 맞으면 새 쿠키, 틀리면 401 auth(없는 닉네임도 같다), 한도 429', async () => {
    await join('kim');
    const ok = await post('login', { nickname: 'KIM', password: PW });
    expect(await read(ok.clone())).toEqual({ status: 200, body: { id: 1, nickname: 'kim' } });
    expect(sessionSetCookie(ok)).toContain('Max-Age=31536000');
    expect(await read(await post('login', { nickname: 'kim', password: '틀린-비밀번호' }))).toEqual({ status: 401, body: { error: 'auth' } });
    expect(await read(await post('login', { nickname: 'nobody', password: PW }))).toEqual({ status: 401, body: { error: 'auth' } });
    await fill('login', `${nickSubject(nickKey('kim'), SALT)}:${myIp()}`, LIMITS.login.max);
    const limited = await post('login', { nickname: 'kim', password: PW });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe(String(LIMITS.login.windowSec));
  });

  it('가입·로그인에 성공하면 들고 온 옛 쿠키의 열쇠는 지운다(이 브라우저에서 다시 쓰이지 않는다) — 실패하면 그대로', async () => {
    const kim = await join('kim');
    const lee = await post('signup', { nickname: 'lee', password: PW }, { cookie: kim });
    expect(lee.status).toBe(200);
    expect((await call('records', { cookie: kim })).status).toBe(401);
    const leeCookie = cookieFrom(lee);
    expect((await post('login', { nickname: 'kim', password: '틀린-비밀번호' }, { cookie: leeCookie })).status).toBe(401);
    expect((await call('records', { cookie: leeCookie })).status).toBe(200);
    expect((await post('login', { nickname: 'kim', password: PW }, { cookie: leeCookie })).status).toBe(200);
    expect((await call('records', { cookie: leeCookie })).status).toBe(401);
  });

  it('로그아웃: 쿠키를 지우고(Max-Age=0) 그 열쇠는 더는 쓸 수 없다 — 쿠키가 없어도 200', async () => {
    const cookie = await join();
    const res = await post('logout', undefined, { cookie });
    expect(await read(res.clone())).toEqual({ status: 200, body: { ok: true } });
    expect(sessionSetCookie(res)).toMatch(/Max-Age=0/);
    expect((await call('records', { cookie })).status).toBe(401);
    expect((await post('logout')).status).toBe(200);
  });
});

describe('가입 한도 두 겹(브라우저 쿠키 5 · 접속 주소 30)', () => {
  const signupRows = (kind: LimitKind) => count(`SELECT count(*)::int AS n FROM limits WHERE kind = $1`, [kind]);
  const device = (value: string) => `${DEVICE_COOKIE}=${value}`;

  it('쿠키 없이 온 가입에는 새 브라우저 쿠키를 붙인다 — 성공·실패 모두(로그인 쿠키와 같은 속성, 1년)', async () => {
    const shape = new RegExp(`^${DEVICE_COOKIE}=[A-Za-z0-9_-]{22}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=31536000; Secure$`);
    const ok = await post('signup', { nickname: 'kim', password: PW });
    expect(ok.status).toBe(200);
    expect(deviceSetCookie(ok)).toMatch(shape);
    for (const failed of [await post('signup', { nickname: 'a', password: PW }), await post('signup', { nickname: 'lee' }), await post('signup', undefined, { raw: '{' })]) {
      expect(failed.status).toBe(400);
      expect(deviceSetCookie(failed)).toMatch(shape);
    }
    expect(deviceSetCookie(ok)).not.toBe(deviceSetCookie(await post('signup', { nickname: 'lee', password: PW })));
  });

  it('맞는 쿠키를 들고 오면 새로 주지 않고, 모양이 틀린 쿠키는 없는 것으로 친다(새로 준 값으로 센다)', async () => {
    expect(deviceSetCookie(await post('signup', { nickname: 'kim', password: PW }, { cookie: device(newDevice()) }))).toBeUndefined();
    expect(await signupRows('signupDevice')).toBe(1);
    for (const [nickname, bad] of [['lee', newDevice().slice(1)], ['park', `${newDevice().slice(1)}.`]] as const) {
      const res = await post('signup', { nickname, password: PW }, { cookie: device(bad) });
      expect(res.status).toBe(200);
      expect(deviceSetCookie(res)).toMatch(/^aog_device=[A-Za-z0-9_-]{22};/);
    }
    expect([await signupRows('signupDevice'), await signupRows('signupIp')]).toEqual([3, 3]);
  });

  it('쿠키 없이 온 첫 가입도 새로 준 값으로 브라우저 한도를 센다 — 그 쿠키로 다섯째까지, 여섯째는 429(+ Retry-After)', async () => {
    const first = await post('signup', { nickname: 'first', password: PW });
    const cookie = deviceSetCookie(first)!.split(';')[0]!;
    const value = cookie.slice(`${DEVICE_COOKIE}=`.length);
    expect(await db.query(`SELECT subject FROM limits WHERE kind = 'signupDevice'`)).toEqual([{ subject: deviceSubject(value, SALT) }]);
    for (let i = 2; i <= LIMITS.signupDevice.max; i++) expect((await post('signup', { nickname: `kim${i}`, password: PW }, { cookie })).status).toBe(200);
    const sixth = await post('signup', { nickname: 'kim6', password: PW }, { cookie });
    expect(await read(sixth.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(sixth.headers.get('retry-after')).toBe(String(LIMITS.signupDevice.windowSec));
    expect(deviceSetCookie(sixth)).toBeUndefined();
    expect(await signupRows('signupIp')).toBe(LIMITS.signupDevice.max);
    expect((await post('signup', { nickname: 'other', password: PW }, { cookie: device(newDevice()) })).status).toBe(200);
  });

  it('브라우저 쪽 대상은 쿠키 값을 소금과 함께 변환한 값(쿠키 값은 한도 기록에 남지 않는다)', async () => {
    const value = newDevice();
    await fill('signupDevice', deviceSubject(value, SALT), LIMITS.signupDevice.max);
    expect((await post('signup', { nickname: 'kim', password: PW }, { cookie: device(value) })).status).toBe(429);
    expect((await db.query(`SELECT 1 FROM limits WHERE subject LIKE $1`, [`%${value}%`])).length).toBe(0);
  });

  it('쿠키 없이 한 주소에서 31번째 가입은 429(+ Retry-After) — 그 답에도 브라우저 쿠키를 붙인다', async () => {
    await fill('signupIp', myIp(), LIMITS.signupIp.max);
    const res = await post('signup', { nickname: 'kim', password: PW });
    expect(await read(res.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(res.headers.get('retry-after')).toBe(String(LIMITS.signupIp.windowSec));
    expect(deviceSetCookie(res)).toBeDefined();
  });

  it('한 주소에서 다른 쿠키(다른 브라우저)는 30번까지 — 31번째는 주소 한도로 429', async () => {
    await fill('signupIp', myIp(), LIMITS.signupIp.max - 1);
    expect((await post('signup', { nickname: 'kim', password: PW }, { cookie: device(newDevice()) })).status).toBe(200);
    const over = await post('signup', { nickname: 'lee', password: PW }, { cookie: device(newDevice()) });
    expect(over.status).toBe(429);
    expect(over.headers.get('retry-after')).toBe(String(LIMITS.signupIp.windowSec));
  });
});

describe('로그인 확인 · 계정 지우기(me)', () => {
  it('쿠키 없음 → 401(지울 쿠키도 없다), 모르는 열쇠 → 401 + 쿠키 지움', async () => {
    const none = await call('records');
    expect(await read(none.clone())).toEqual({ status: 401, body: { error: 'auth' } });
    expect(sessionSetCookie(none)).toBeUndefined();
    const unknown = await call('records', { cookie: `${SESSION_COOKIE}=unknown-token` });
    expect(unknown.status).toBe(401);
    expect(sessionSetCookie(unknown)).toMatch(/Max-Age=0/);
  });

  it('하루 넘게 안 쓴 로그인은 쓰는 순간 쿠키를 다시 준다(같은 열쇠 · 1년), 하루 안이면 주지 않는다', async () => {
    const cookie = await join();
    expect(sessionSetCookie(await call('records', { cookie }))).toBeUndefined();
    await db.query(`UPDATE sessions SET last_seen = now() - interval '2 days'`);
    const renewed = await call('records', { cookie });
    expect(renewed.status).toBe(200);
    expect(sessionSetCookie(renewed)).toBe(`${cookie}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=31536000; Secure`);
    expect(sessionSetCookie(await call('records', { cookie }))).toBeUndefined();
  });

  it('기록 올리기·순위표·상대 받기·레이스 판에서도 다시 준다', async () => {
    const cookie = await join();
    const answers = [
      () => post('records', fixtureSubmission(), { cookie }),
      () => call('board', { query: BOARD, cookie }),
      () => call('board', { query: `${BOARD}&rival=kim`, cookie }),
      () => post('race', raceBody(), { cookie }),
    ];
    for (const answer of answers) {
      await db.query(`UPDATE sessions SET last_seen = now() - interval '2 days'`);
      expect(sessionSetCookie(await answer())).toContain(cookie);
    }
  });

  it('계정 지우기: 틀린 비밀번호 401(detail password, 쿠키 그대로) → 맞으면 200 + 쿠키 지움, 기록까지 사라진다', async () => {
    const cookie = await join();
    await post('records', fixtureSubmission(), { cookie });
    const wrong = await call('me', { method: 'DELETE', body: { password: '틀린-비밀번호' }, cookie });
    expect(await read(wrong.clone())).toEqual({ status: 401, body: { error: 'auth', detail: 'password' } });
    expect(sessionSetCookie(wrong)).toBeUndefined();
    const ok = await call('me', { method: 'DELETE', body: { password: PW }, cookie });
    expect(await read(ok.clone())).toEqual({ status: 200, body: { ok: true } });
    expect(sessionSetCookie(ok)).toMatch(/Max-Age=0/);
    expect((await call('records', { cookie })).status).toBe(401);
    expect(await read(await call('board', { query: BOARD }))).toEqual({ status: 200, body: { top: [], total: 0 } });
  });

  it('계정 지우기: 로그인 안 함 401 auth, 몸통 모양이 틀리면 400', async () => {
    expect(await read(await call('me', { method: 'DELETE', body: { password: PW } }))).toEqual({ status: 401, body: { error: 'auth' } });
    const cookie = await join();
    expect(await read(await call('me', { method: 'DELETE', body: { pw: PW }, cookie }))).toEqual({ status: 400, body: { error: 'body' } });
  });
});

describe('닉네임 확인(GET /api/nickname?name=)', () => {
  it('입력 중 묻는 답이라 쓸 수 없어도 200 — { available, problem? }(규칙 위반은 첫 문제, 중복은 taken)', async () => {
    expect(await read(await call('nickname', { query: `?name=${encodeURIComponent(' 새선수 ')}` }))).toEqual({ status: 200, body: { available: true } });
    expect(await read(await call('nickname', { query: '?name=a' }))).toEqual({ status: 200, body: { available: false, problem: 'short' } });
    await join('Ian_Bob');
    expect(await read(await call('nickname', { query: '?name=lan_b0b' }))).toEqual({ status: 200, body: { available: false, problem: 'taken' } });
  });

  it('이름 없음 400 query, 한도 429(+ Retry-After)', async () => {
    expect(await read(await call('nickname'))).toEqual({ status: 400, body: { error: 'query' } });
    await fill('nickCheck', myIp(), LIMITS.nickCheck.max);
    const limited = await call('nickname', { query: '?name=lee' });
    expect(await read(limited.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(limited.headers.get('retry-after')).toBe(String(LIMITS.nickCheck.windowSec));
  });
});

describe('기록 올리기(POST /api/records)', () => {
  it('로그인 안 함 401, 다른 물리 버전 409 version, 결승 전에 끝남 422 rejected, 풀 수 없음 400, 칸 400, 한도 429', async () => {
    expect(await read(await post('records', fixtureSubmission()))).toEqual({ status: 401, body: { error: 'auth' } });
    const cookie = await join();
    expect(await read(await post('records', fixtureSubmission({ sim: SIM_VERSION + 1 }), { cookie }))).toEqual({ status: 409, body: { error: 'version' } });
    const log = decodeInputs(fromBase64(fixture.inputs));
    log.ticks -= 1000;
    log.changes = log.changes.filter((ch) => ch.tick < log.ticks);
    log.recovers = log.recovers.filter((t) => t < log.ticks);
    expect(await read(await post('records', fixtureSubmission({ inputs: toBase64(encodeInputs(log)) }), { cookie }))).toEqual({
      status: 422,
      body: { error: 'rejected', detail: 'unfinished' },
    });
    expect(await read(await post('records', fixtureSubmission({ inputs: '!!!' }), { cookie }))).toEqual({ status: 400, body: { error: 'decode' } });
    expect(await read(await post('records', fixtureSubmission({ trackId: 'proving' }), { cookie }))).toEqual({ status: 400, body: { error: 'cell' } });
    const [{ id }] = (await db.query<{ id: number }>(`SELECT id FROM players`)) as [{ id: number }];
    await fill('submit', String(id), LIMITS.submit.max);
    const limited = await post('records', fixtureSubmission(), { cookie });
    expect(await read(limited.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(limited.headers.get('retry-after')).toBe(String(LIMITS.submit.windowSec));
  });

  it('접속 주소 한도(선수 무관)도 같은 429 + Retry-After — 같은 주소의 다른 계정도 막힌다', async () => {
    const kim = await join('kim');
    const lee = await join('lee');
    await fill('submitIp', myIp(), LIMITS.submitIp.max);
    for (const cookie of [kim, lee]) {
      const limited = await post('records', fixtureSubmission(), { cookie });
      expect(await read(limited.clone())).toEqual({ status: 429, body: { error: 'limited' } });
      expect(limited.headers.get('retry-after')).toBe(String(LIMITS.submitIp.windowSec));
    }
    expect((await post('records', fixtureSubmission(), { cookie: kim, headers: { 'x-forwarded-for': '198.51.100.9' } })).status).toBe(200);
  });

  it(`실은 계정 번호(${ACCOUNT_HEADER})가 로그인과 다르면 409 account — 검증·저장·한도 없이. 같으면 · 없으면 그대로`, async () => {
    const cookie = await join();
    const id = await playerId('kim');
    for (const claim of [String(id + 1), 'kim', '']) {
      expect(await read(await post('records', fixtureSubmission(), { cookie, headers: { [ACCOUNT_HEADER]: claim } })), claim).toEqual({ status: 409, body: { error: 'account' } });
    }
    expect(await count(`SELECT count(*)::int AS n FROM records`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind LIKE 'submit%'`)).toBe(0);
    expect((await post('records', fixtureSubmission(), { cookie, headers: { [ACCOUNT_HEADER]: String(id) } })).status).toBe(200);
    expect((await post('records', fixtureSubmission(), { cookie })).status).toBe(200);
    // 로그인이 먼저다 — 쿠키가 없으면 번호와 상관없이 401
    expect((await post('records', fixtureSubmission(), { headers: { [ACCOUNT_HEADER]: String(id + 1) } })).status).toBe(401);
  });

  it('결승 뒤로 이어지는 기록 → 422 rejected(detail overrun) — 저장하지 않는다', async () => {
    const cookie = await join();
    const log = decodeInputs(fromBase64(fixture.inputs));
    const finish = log.ticks, last = log.changes.at(-1)!, other = last.steer === 1 ? 0 : 1;
    log.ticks = MAX_RECORD_TICKS;
    for (let k = 0; k < 100; k++) log.changes.push({ ...last, tick: finish + 2 * k, steer: k % 2 ? last.steer : other });
    expect(await read(await post('records', fixtureSubmission({ inputs: toBase64(encodeInputs(log)) }), { cookie }))).toEqual({
      status: 422,
      body: { error: 'rejected', detail: 'overrun' },
    });
    expect(await count(`SELECT count(*)::int AS n FROM records`)).toBe(0);
  });

  it('조작 기록 검사의 까닭은 그대로 400(조향 0.5 → value)', async () => {
    const cookie = await join();
    const log = decodeInputs(fromBase64(fixture.inputs));
    log.changes[1]!.steer = 0.5;
    expect(await read(await post('records', fixtureSubmission({ inputs: toBase64(encodeInputs(log)) }), { cookie }))).toEqual({ status: 400, body: { error: 'value' } });
  });
});

describe('내 기록(GET /api/records) · 레이스 판(POST /api/race)', () => {
  it('로그인 안 함 → 401 auth(아무것도 적지 않는다)', async () => {
    expect(await read(await call('records'))).toEqual({ status: 401, body: { error: 'auth' } });
    expect(await read(await post('race', raceBody()))).toEqual({ status: 401, body: { error: 'auth' } });
    expect((await db.query(`SELECT 1 FROM race_results`)).length).toBe(0);
  });

  it('내 계정 번호·닉네임과 내 줄만 — 기록 도전 줄(랩만 — 조작 기록은 코스마다 따로) · 레이스 트랙 줄', async () => {
    const kim = await join('kim');
    const lee = await join('lee');
    expect((await post('records', fixtureSubmission(), { cookie: kim })).status).toBe(200);
    expect((await post('records', fixtureSubmission(), { cookie: lee })).status).toBe(200);
    await post('race', raceBody({ won: true }), { cookie: kim });
    await post('race', raceBody({ trackId: 'city' }), { cookie: lee });
    const { status, body } = await read<MyRecordsAnswer>(await call('records', { cookie: kim }));
    expect(status).toBe(200);
    expect(body).toMatchObject({
      id: await playerId('kim'),
      nickname: 'kim',
      challenge: [{ sim: SIM_VERSION, trackId: fixture.trackId, surface: 'dry', carId: fixture.carId, lapMs: fixture.lapMs }],
      race: [{ trackId: 'coast', races: 1, wins: 1, distanceKm: 10 }],
    });
    expect([body.challenge.length, body.race.length]).toEqual([1, 1]);
    expect(body.challenge[0]).not.toHaveProperty('inputs');
  });

  it('코스 최고(?track=&surface=): 그 코스의 내 가장 빠른 줄 하나 + 조작 기록, 없으면 best 없음 — 남의 기록은 보이지 않는다', async () => {
    const kim = await join('kim');
    const lee = await join('lee');
    expect((await post('records', fixtureSubmission(), { cookie: lee })).status).toBe(200);
    expect(await read(await call('records', { cookie: kim, query: BOARD }))).toEqual({ status: 200, body: {} });
    expect((await post('records', fixtureSubmission(), { cookie: kim })).status).toBe(200);
    const { status, body } = await read<CourseBestAnswer>(await call('records', { cookie: kim, query: BOARD }));
    expect(status).toBe(200);
    expect(body).toStrictEqual({
      best: { sim: SIM_VERSION, trackId: fixture.trackId, surface: 'dry', carId: fixture.carId, assists: fixture.assists, lapMs: fixture.lapMs, date: expect.any(String), inputs: fixture.inputs },
    });
    expect(await read(await call('records', { cookie: kim, query: `?track=${fixture.trackId}&surface=wet` }))).toEqual({ status: 200, body: {} });
  });

  it('코스 최고: 로그인 안 함 401 · 코스가 틀리면(하나만 · 모르는 트랙·노면 · 시험 트랙) 400 query · 실은 계정 번호가 로그인과 다르면 409 account', async () => {
    expect(await read(await call('records', { query: BOARD }))).toEqual({ status: 401, body: { error: 'auth' } });
    const cookie = await join();
    const id = await playerId('kim');
    for (const query of ['?track=coast', '?surface=dry', '?track=monaco&surface=dry', '?track=coast&surface=ice', '?track=proving&surface=dry', '?track=&surface=']) {
      expect(await read(await call('records', { cookie, query })), query).toEqual({ status: 400, body: { error: 'query' } });
    }
    expect(await read(await call('records', { cookie, query: BOARD, headers: { [ACCOUNT_HEADER]: String(id + 1) } }))).toEqual({ status: 409, body: { error: 'account' } });
    expect((await call('records', { cookie, query: BOARD, headers: { [ACCOUNT_HEADER]: String(id) } })).status).toBe(200);
    // 틀린 요청 · 다른 계정은 한도를 쓰지 않는다
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind IN ('inputsIp', 'myInputs')`)).toBe(2);
  });

  it('「내 기록」 한도 429 + Retry-After — 선수 한도 · 접속 주소 한도', async () => {
    const cookie = await join();
    const id = await playerId('kim');
    await fill('myRecords', String(id), LIMITS.myRecords.max);
    const mine = await call('records', { cookie });
    expect(await read(mine.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(mine.headers.get('retry-after')).toBe(String(LIMITS.myRecords.windowSec));
    // 코스 최고는 따로 센다
    expect((await call('records', { cookie, query: BOARD })).status).toBe(200);
    const lee = await join('lee');
    await fill('myRecordsIp', myIp(), LIMITS.myRecordsIp.max);
    const ip = await call('records', { cookie: lee });
    expect(await read(ip.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(ip.headers.get('retry-after')).toBe(String(LIMITS.myRecordsIp.windowSec));
    expect((await call('records', { cookie: lee, headers: { 'x-forwarded-for': '198.51.100.9' } })).status).toBe(200);
  });

  it('코스 최고 한도 429 + Retry-After — 선수 한도 · 접속 주소 한도(「내 기록」 몫과 따로)', async () => {
    const cookie = await join();
    await fill('myInputs', String(await playerId('kim')), LIMITS.myInputs.max);
    const mine = await call('records', { cookie, query: BOARD });
    expect(await read(mine.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(mine.headers.get('retry-after')).toBe(String(LIMITS.myInputs.windowSec));
    expect((await call('records', { cookie })).status).toBe(200);
    const lee = await join('lee');
    await fill('inputsIp', myIp(), LIMITS.inputsIp.max);
    const ip = await call('records', { cookie: lee, query: BOARD });
    expect(await read(ip.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(ip.headers.get('retry-after')).toBe(String(LIMITS.inputsIp.windowSec));
    expect((await call('records', { cookie: lee, query: BOARD, headers: { 'x-forwarded-for': '198.51.100.9' } })).status).toBe(200);
  });

  it('레이스 판을 올리면(200 ok) 다음 「내 기록」에 바로 나온다 — 같은 판을 다시 보내도 200, 한 번만 센다', async () => {
    const cookie = await join();
    expect(await read<MyRecordsAnswer>(await call('records', { cookie }))).toMatchObject({ status: 200, body: { challenge: [], race: [] } });
    const once = raceBody({ bestLapMs: 75000.5, won: true, distanceKm: 12.5 });
    for (let i = 0; i < 2; i++) expect(await read(await post('race', once, { cookie }))).toEqual({ status: 200, body: { ok: true } });
    expect((await read<MyRecordsAnswer>(await call('records', { cookie }))).body.race).toEqual([
      { trackId: 'coast', best: { lapMs: 75000.5, carId: 'mazda-rx7', timeOfDay: 'day', weather: 'clear', date: expect.any(String) }, races: 1, wins: 1, distanceKm: 12.5 },
    ]);
  });

  it('몸통 모양·범위가 틀리면 400 body, JSON이 아니면 415 type — 줄은 없다', async () => {
    const cookie = await join();
    for (const bad of [{ ...raceBody(), bestLapMs: -1 }, { ...raceBody(), trackId: 'monaco' }, [raceBody()], 'race']) {
      expect(await read(await post('race', bad, { cookie })), JSON.stringify(bad)).toEqual({ status: 400, body: { error: 'body' } });
    }
    expect(await read(await post('race', undefined, { cookie, raw: '{' }))).toEqual({ status: 400, body: { error: 'body' } });
    expect((await post('race', undefined, { cookie, raw: JSON.stringify(raceBody()), type: 'text/plain' })).status).toBe(415);
    expect((await db.query(`SELECT 1 FROM race_results`)).length).toBe(0);
  });

  it('한도 429 + Retry-After — 선수 한도 · 접속 주소 한도', async () => {
    const cookie = await join();
    await fill('race', String(await playerId('kim')), LIMITS.race.max);
    const mine = await post('race', raceBody(), { cookie });
    expect(await read(mine.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(mine.headers.get('retry-after')).toBe(String(LIMITS.race.windowSec));
    const lee = await join('lee');
    await fill('raceIp', myIp(), LIMITS.raceIp.max);
    const ip = await post('race', raceBody(), { cookie: lee });
    expect(await read(ip.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(ip.headers.get('retry-after')).toBe(String(LIMITS.raceIp.windowSec));
    expect((await db.query(`SELECT 1 FROM race_results`)).length).toBe(0);
  });

  it(`레이스 판도 실은 계정 번호(${ACCOUNT_HEADER})가 로그인과 다르면 409 account(적지 않는다) — 같으면 · 없으면 그대로`, async () => {
    const cookie = await join();
    const id = await playerId('kim');
    expect(await read(await post('race', raceBody(), { cookie, headers: { [ACCOUNT_HEADER]: String(id + 1) } }))).toEqual({ status: 409, body: { error: 'account' } });
    expect(await count(`SELECT count(*)::int AS n FROM race_results`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind LIKE 'race%'`)).toBe(0);
    expect((await post('race', raceBody(), { cookie, headers: { [ACCOUNT_HEADER]: String(id) } })).status).toBe(200);
    expect((await post('race', raceBody(), { cookie })).status).toBe(200);
  });

  it('다른 출처의 레이스 판 → 403(아무것도 적지 않는다)', async () => {
    const cookie = await join();
    expect(await read(await post('race', raceBody(), { cookie, origin: 'https://evil.example' }))).toEqual({ status: 403, body: { error: 'origin' } });
    expect(await read(await post('race', raceBody(), { cookie, origin: null }))).toEqual({ status: 403, body: { error: 'origin' } });
    expect((await db.query(`SELECT 1 FROM race_results`)).length).toBe(0);
  });

  it('기록 도전 144줄(트랙 4 × 노면 3 × 차 12) + 레이스 5트랙(시험 트랙까지)도 한 답 — 조작 기록 없이 줄마다 수백 바이트, 코스 최고는 그 코스 한 줄의 조작 기록만', async () => {
    const cookie = await join();
    const tracks = TRACKS.filter(isChallengeTrack).map((t) => t.id);
    await db.query(
      `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs)
       SELECT $1, $2, t, s, c, 'A', 0, 61234.567890123, $3 FROM unnest($4::text[]) t, unnest($5::text[]) s, unnest($6::text[]) c`,
      [await playerId('kim'), SIM_VERSION, fixture.inputs, tracks, SURFACES, CARS.map((c) => c.id)],
    );
    for (const trackId of TRACKS.map((t) => t.id)) for (let i = 0; i < 2; i++) await post('race', raceBody({ trackId, won: i === 0 }), { cookie });
    const res = await call('records', { cookie });
    const text = await res.text();
    const body = JSON.parse(text) as MyRecordsAnswer;
    expect(res.status).toBe(200);
    expect(body.challenge).toHaveLength(144);
    expect(body.challenge.every((r) => !('inputs' in r))).toBe(true);
    expect(body.race).toHaveLength(TRACKS.length);
    expect(new TextEncoder().encode(text).length).toBeLessThan(144 * 200 + TRACKS.length * 300);
    const one = await (await call('records', { cookie, query: BOARD })).text();
    expect((JSON.parse(one) as CourseBestAnswer).best!.inputs).toBe(fixture.inputs);
    expect(one.length).toBeLessThan(fixture.inputs.length + 300);
  });
});

describe('순위표(GET /api/board?track=&surface=&class=)', () => {
  it('등급 탭: class 없음·빈 값은 전체, S·A·B는 그 등급만', async () => {
    const cookie = await join();
    await post('records', fixtureSubmission(), { cookie });
    for (const q of [BOARD, `${BOARD}&class=`, `${BOARD}&class=A`]) expect((await read<Board>(await call('board', { query: q }))).body.total, q).toBe(1);
    expect(await read(await call('board', { query: `${BOARD}&class=S` }))).toEqual({ status: 200, body: { top: [], total: 0 } });
  });

  it('틀린 조건 → 400 query', async () => {
    for (const q of ['', '?track=coast', '?surface=dry', '?track=proving&surface=dry', '?track=nowhere&surface=dry', '?track=coast&surface=ice', `${BOARD}&class=X`, `${BOARD}&class=s`]) {
      expect(await read(await call('board', { query: q })), q).toEqual({ status: 400, body: { error: 'query' } });
    }
  });
});

describe('상대 받기(GET /api/board?track=&surface=&class=&rival=<닉네임> — 1-c 설계 3-1)', () => {
  /** 상대 받기가 쓰는 한도 줄(주소 몫은 코스 최고 받기와 같이 쓰는 inputsIp — 이 묶음의 시험은 코스 최고를 받지 않는다). */
  const rivalRows = () => count(`SELECT count(*)::int AS n FROM limits WHERE kind IN ('inputsIp', 'rival')`);
  const ask = (nickname: string, c: Call = {}, tab = '') => call('board', { query: `${BOARD}${tab}&rival=${encodeURIComponent(nickname)}`, ...c });

  /** 가입·검증 없이 선수 한 명과 그 코스 줄 하나를 넣는다(순위 자리 채우기 — 가입 한도·다시 달리기를 돌지 않게). */
  async function seed(nickname: string, lapMs: number): Promise<void> {
    const [p] = await db.query<{ id: number }>(`INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ($1, $2, 'x') RETURNING id`, [nickname, nickKey(nickname)]);
    await db.query(
      `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs) VALUES ($1, $2, $3, 'dry', $4, 'A', 0, $5, 'QUJD')`,
      [p!.id, SIM_VERSION, fixture.trackId, fixture.carId, lapMs],
    );
  }

  it('로그인 전 → 401 auth — 닉네임 모양과 상관없이, 한도를 쓰지 않는다(모르는 열쇠면 쿠키도 지운다)', async () => {
    await seed('김선수', 70000);
    for (const nickname of ['김선수', '', 'x', 'ki\u0000m']) expect(await read(await ask(nickname)), JSON.stringify(nickname)).toEqual({ status: 401, body: { error: 'auth' } });
    const unknown = await ask('김선수', { cookie: `${SESSION_COOKIE}=unknown-token` });
    expect(unknown.status).toBe(401);
    expect(sessionSetCookie(unknown)).toMatch(/Max-Age=0/);
    expect(await rivalRows()).toBe(0);
  });

  it('그 탭 순위의 줄 + 조작 기록(한글 닉네임) — 그 탭에 줄이 없으면 {}, 묻는 번마다 한도 두 줄(주소 · 선수)', async () => {
    const kim = await join('김선수');
    const lee = await join('lee');
    expect((await post('records', fixtureSubmission(), { cookie: kim })).status).toBe(200);
    const rival = { rank: 1, nickname: '김선수', lapMs: fixture.lapMs, carId: fixture.carId, assists: fixture.assists, inputs: fixture.inputs };
    expect(await read(await ask('김선수', { cookie: lee }))).toEqual({ status: 200, body: { rival } });
    expect(await read(await ask('김선수', { cookie: lee }, '&class=A'))).toEqual({ status: 200, body: { rival } });
    expect(await read(await ask('김선수', { cookie: lee }, '&class=S'))).toEqual({ status: 200, body: {} });
    expect(await rivalRows()).toBe(6);
  });

  it('범위 밖(11위 — 내 줄이 없다) · 없는 닉네임 → {} 200', async () => {
    const cookie = await join();
    for (let i = 0; i < 11; i++) await seed(`선수${i}`, 70000 + i * 100);
    expect(await read(await ask('선수9', { cookie }))).toMatchObject({ status: 200, body: { rival: { rank: 10, nickname: '선수9', inputs: 'QUJD' } } });
    expect(await read(await ask('선수10', { cookie }))).toEqual({ status: 200, body: {} });
    expect(await read(await ask('없는이름', { cookie }))).toEqual({ status: 200, body: {} });
  });

  it('가입될 수 없는 닉네임(빈 값 · 1자 · 13자 · 허용하지 않는 글자 — NUL·홑자모·공백)은 DB·한도 없이 {} 200', async () => {
    const cookie = await join();
    for (const nickname of ['', 'x', 'a'.repeat(13), 'ki\u0000m', 'ㅋㅋ', 'kim lee']) {
      expect(await read(await ask(nickname, { cookie })), JSON.stringify(nickname)).toEqual({ status: 200, body: {} });
    }
    // 값 없는 열쇠도 상대 받기(빈 이름)다 — 랭킹 답이 아니다
    expect(await read(await call('board', { query: `${BOARD}&rival`, cookie }))).toEqual({ status: 200, body: {} });
    expect(await rivalRows()).toBe(0);
  });

  it('기호 자리·금칙어 규칙으로는 거르지 않는다 — 금칙어가 나중에 늘어도 예전에 가입한 상대를 받는다', async () => {
    const cookie = await join();
    expect(checkNick('공식팀')).toBe('banned');
    await seed('공식팀', 70000);
    expect(await read(await ask('공식팀', { cookie }))).toMatchObject({ status: 200, body: { rival: { rank: 1, nickname: '공식팀' } } });
    expect(await read(await ask('_kim', { cookie }))).toEqual({ status: 200, body: {} });
    expect(await rivalRows()).toBe(4); // 두 번 모두 DB에 물었다
  });

  it(`실은 계정 번호(${ACCOUNT_HEADER})가 로그인과 다르면 409 account — 닉네임 모양보다 먼저, 한도 없이. 같으면 · 없으면 그대로`, async () => {
    const cookie = await join();
    const id = await playerId('kim');
    for (const nickname of ['lee', 'x']) {
      expect(await read(await ask(nickname, { cookie, headers: { [ACCOUNT_HEADER]: String(id + 1) } })), nickname).toEqual({ status: 409, body: { error: 'account' } });
    }
    expect(await rivalRows()).toBe(0);
    expect(await read(await ask('lee', { cookie, headers: { [ACCOUNT_HEADER]: String(id) } }))).toEqual({ status: 200, body: {} });
    expect(await read(await ask('lee', { cookie }))).toEqual({ status: 200, body: {} });
  });

  it('한도 429 + Retry-After — 선수 한도(코스 최고 받기 · 랭킹과 따로) · 접속 주소 한도(코스 최고 받기와 한 몫)', async () => {
    const cookie = await join();
    await fill('rival', String(await playerId('kim')), LIMITS.rival.max);
    const mine = await ask('lee', { cookie });
    expect(await read(mine.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(mine.headers.get('retry-after')).toBe(String(LIMITS.rival.windowSec));
    expect((await call('records', { cookie, query: BOARD })).status).toBe(200);
    expect((await call('board', { query: BOARD, cookie })).status).toBe(200);
    const lee = await join('lee');
    await fill('inputsIp', myIp(), LIMITS.inputsIp.max);
    const ip = await ask('kim', { cookie: lee });
    expect(await read(ip.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(ip.headers.get('retry-after')).toBe(String(LIMITS.inputsIp.windowSec));
    // 같은 주소의 코스 최고 받기도 같은 몫이라 막힌다(조작 기록을 내주는 두 길이 주소마다 한 몫)
    const course = await call('records', { cookie: lee, query: BOARD });
    expect(await read(course.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(course.headers.get('retry-after')).toBe(String(LIMITS.inputsIp.windowSec));
    expect((await ask('kim', { cookie: lee, headers: { 'x-forwarded-for': '198.51.100.9' } })).status).toBe(200);
  });

  it('틀린 코스·등급 → 로그인 전에도 400 query(랭킹과 같은 검사)', async () => {
    for (const q of ['?track=coast&rival=kim', '?track=proving&surface=dry&rival=kim', `${BOARD}&class=X&rival=kim`]) {
      expect(await read(await call('board', { query: q })), q).toEqual({ status: 400, body: { error: 'query' } });
    }
  });

  it('rival이 없으면 랭킹 그대로 — 로그인 없이 200, 계정 번호 머리글은 보지 않고, 상대 한도를 쓰지 않는다', async () => {
    const cookie = await join();
    expect((await post('records', fixtureSubmission(), { cookie })).status).toBe(200);
    const kim = { rank: 1, nickname: 'kim', lapMs: fixture.lapMs, carId: fixture.carId, assists: 0, me: false };
    expect(await read(await call('board', { query: BOARD }))).toEqual({ status: 200, body: { top: [kim], total: 1 } });
    const mine = { ...kim, me: true };
    expect(await read(await call('board', { query: BOARD, cookie, headers: { [ACCOUNT_HEADER]: '999' } }))).toEqual({ status: 200, body: { top: [mine], me: mine, total: 1 } });
    expect(await rivalRows()).toBe(0);
  });
});

describe('친구 방(GET · POST /api/room)', () => {
  const SECRET = 'room-secret-for-tests-0123456789';
  const peek = vi.fn<RoomServer['peek']>(async () => undefined);
  const ready: Deps = { ...deps, room: { url: 'wss://room.example', secret: SECRET, peek } };
  const room = (c: Call = {}, d: Deps = ready) => handle('room', request('room', c), d);
  const enter = (body: unknown, c: Call = {}, d: Deps = ready) => room({ method: 'POST', body, ...c }, d);
  const roomLimits = () => count(`SELECT count(*)::int AS n FROM limits WHERE kind LIKE 'room%'`);

  it('방을 만들면 로그인 없이 찾을 수 있고, 다른 사람이 그 코드로 입장권을 받는다', async () => {
    const [kim, lee] = [await join('김선수'), await join('lee')];
    const made = await read<RoomEntry>(await enter({ create: true }, { cookie: kim }));
    expect(made).toEqual({ status: 200, body: { code: expect.stringMatching(/^[0-9]{6}$/), url: 'wss://room.example', ticket: expect.any(String) } });
    const { code, ticket } = made.body;
    expect(await openTicket(ticket, [SECRET], Date.now())).toMatchObject({ id: await playerId('김선수'), nick: '김선수', code, use: 'create' });

    const found = await room({ query: `?code=${code}` });
    expect(found.headers.get('cache-control')).toBe('no-store');
    expect(await read(found)).toEqual({ status: 200, body: { room: { host: '김선수' } } });
    const entry = await read<RoomEntry>(await enter({ code }, { cookie: lee }));
    expect(entry).toMatchObject({ status: 200, body: { code, url: 'wss://room.example' } });
    expect(await openTicket(entry.body.ticket, [SECRET], Date.now())).toMatchObject({ id: await playerId('lee'), nick: 'lee', code, use: 'join' });
  });

  it('없는 방은 200 {} — 찾기도 들어가기도. 코드 꼴이 틀린 찾기도 같고, code가 없으면 400 query · 몸통이 틀리면 400 body', async () => {
    const cookie = await join();
    for (const code of ['000000', '12', 'abcdef', '']) expect(await read(await room({ query: `?code=${code}` })), code).toEqual({ status: 200, body: {} });
    expect(await read(await enter({ code: '000000' }, { cookie }))).toEqual({ status: 200, body: {} });
    expect(await read(await room())).toEqual({ status: 400, body: { error: 'query' } });
    expect(await read(await enter({ code: 'abcdef' }, { cookie }))).toEqual({ status: 400, body: { error: 'body' } });
    expect(await read(await enter(undefined, { cookie, raw: '{' }))).toEqual({ status: 400, body: { error: 'body' } });
    expect((await enter(undefined, { cookie, raw: '{"create":true}', type: 'text/plain' })).status).toBe(415);
  });

  it(`입장권은 로그인(401) · 같은 출처(403) · 같은 계정(${ACCOUNT_HEADER}, 409)이어야 한다 — 걸리면 한도도 방도 쓰지 않는다`, async () => {
    const cookie = await join();
    const id = await playerId('kim');
    const unknown = await enter({ create: true }, { cookie: `${SESSION_COOKIE}=unknown-token` });
    expect(await read(unknown.clone())).toEqual({ status: 401, body: { error: 'auth' } });
    expect(sessionSetCookie(unknown)).toMatch(/Max-Age=0/);
    expect(await read(await enter({ create: true }))).toEqual({ status: 401, body: { error: 'auth' } });
    for (const origin of ['https://evil.example', null]) expect(await read(await enter({ create: true }, { cookie, origin }))).toEqual({ status: 403, body: { error: 'origin' } });
    expect(await read(await enter({ create: true }, { cookie, headers: { [ACCOUNT_HEADER]: String(id + 1) } }))).toEqual({ status: 409, body: { error: 'account' } });
    expect(await roomLimits()).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM rooms`)).toBe(0);
    expect((await enter({ create: true }, { cookie, headers: { [ACCOUNT_HEADER]: String(id) } })).status).toBe(200);
  });

  it('받는 방법은 GET · POST', async () => {
    expect((await room({ method: 'DELETE' })).headers.get('allow')).toBe('GET, POST');
  });

  it('한도 429 + Retry-After — 찾기(주소) · 입장권(선수)', async () => {
    const cookie = await join();
    await fill('roomFind', myIp(), LIMITS.roomFind.max);
    const find = await room({ query: '?code=000000' });
    expect(await read(find.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(find.headers.get('retry-after')).toBe(String(LIMITS.roomFind.windowSec));
    await fill('room', String(await playerId('kim')), LIMITS.room.max);
    const ticket = await enter({ create: true }, { cookie });
    expect(await read(ticket.clone())).toEqual({ status: 429, body: { error: 'limited' } });
    expect(ticket.headers.get('retry-after')).toBe(String(LIMITS.room.windowSec));
  });

  it('방 서버 설정이 없으면 방 길만 503 room — 까닭이 있으면 로그 한 줄, 다른 길은 그대로', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cookie = await join();
    for (const res of [await room({ query: '?code=000000' }, deps), await room({}, deps), await enter({ create: true }, { cookie }, deps)]) {
      expect(await read(res)).toEqual({ status: 503, body: { error: 'room' } });
    }
    expect(error).not.toHaveBeenCalled(); // 일부러 껐거나 개발 서버
    const broken: Deps = { ...deps, roomProblem: 'ROOM_URL이 없다' };
    expect((await room({ query: '?code=000000' }, broken)).status).toBe(503);
    expect(error.mock.calls).toEqual([['[api/room] ROOM_URL이 없다']]);
    expect((await handle('board', request('board', { query: BOARD }), broken)).status).toBe(200);
    expect((await handle('records', request('records', { cookie }), broken)).status).toBe(200);
  });

  it('계정을 지우면 만든 방도 사라진다', async () => {
    const cookie = await join();
    const { code } = (await read<RoomEntry>(await enter({ create: true }, { cookie }))).body;
    expect((await call('me', { method: 'DELETE', body: { password: PW }, cookie })).status).toBe(200);
    expect(await read(await room({ query: `?code=${code}` }))).toEqual({ status: 200, body: {} });
  });
});
