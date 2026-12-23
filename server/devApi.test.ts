import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMiddleware, DEV_ONLY_SALT, lazyRuntime, type ApiRuntime, type LoadedRuntime } from './devApi';
import { handle, MAX_BODY } from './http/handlers';
import { MIN_SALT } from './limits';
import { useMemoryDb } from './testKit';

/**
 * 개발·미리보기 서버의 /api 연결(Vite 미들웨어): Node 요청 → Web Request → 처리기 → Node 답. 진짜 node:http 서버에 미들웨어를 꽂고
 * fetch로 부른다. 처리기는 진짜(PGlite)거나, 받은 요청을 보려고 바꿔 끼운 가짜다. 시험마다 미들웨어·DB 표를 새로 한다.
 */

type Fake = (req: Request) => Promise<Response> | Response;

const { db } = useMemoryDb();
let server: Server;
let base: string;
/** 지금 시험의 미들웨어(시험마다 새로). */
let mw: ReturnType<typeof apiMiddleware>;
/** 지금 시험이 쓰는 처리기 — 없으면 진짜 처리기. */
let fake: Fake | undefined;
let load: ReturnType<typeof vi.fn<() => Promise<ApiRuntime>>>;

beforeAll(async () => {
  server = createServer((req, res) =>
    mw(req, res, () => {
      res.statusCode = 418;
      res.end('next');
    }),
  );
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((done) => server.close(done));
});
beforeEach(() => {
  fake = undefined;
  load = vi.fn(
    async (): Promise<ApiRuntime> => ({
      handle: (route, req, deps) => (fake ? Promise.resolve(fake(req)) : handle(route, req, deps)),
      maxBody: MAX_BODY,
      deps: { db, ipSalt: DEV_ONLY_SALT },
    }),
  );
  mw = apiMiddleware(load);
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** fake로 받은 요청 하나를 잡아 두고(몸통도 읽어 둔다) 빈 200으로 답한다. */
function capture(): { got: () => { req: Request; body: string } } {
  let seen: { req: Request; body: string } | undefined;
  fake = async (req) => {
    seen = { req, body: await req.text() };
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  };
  return { got: () => seen! };
}

/** content-length 없이(chunked) 보낸다 — 길이를 미리 알리지 않는 요청. */
function chunkedPost(path: string, size: number, origin = base): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    const piece = 'x'.repeat(64 * 1024);
    for (let sent = 0; sent < size; sent += piece.length) req.write(piece);
    req.end();
  });
}

/** 머리글을 그대로(같은 이름 여러 번 포함) 보내는 요청. 배열로 주면 Node가 Host를 붙이지 않으니 직접 붙인다(없으면 서버가 400). */
function rawGet(path: string, headers: [string, string][], method = 'GET'): Promise<number> {
  return new Promise((resolve, reject) => {
    const raw = [['host', base.slice('http://'.length)], ...headers].flat();
    const req = httpRequest(`${base}${path}`, { method, headers: raw }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('devApi 미들웨어', () => {
  it('/api가 아닌 주소는 다음 미들웨어로 넘긴다(DB도 띄우지 않는다)', async () => {
    const res = await fetch(`${base}/index.html`);
    expect(res.status).toBe(418);
    expect(await res.text()).toBe('next');
    expect((await fetch(`${base}/apix/board`)).status).toBe(418);
    expect(load).not.toHaveBeenCalled();
  });

  it('모르는 경로는 DB를 띄우지 않고 JSON 404', async () => {
    for (const path of ['/api', '/api/', '/api/nope', '/api/board/extra', '/api/__proto__']) {
      const res = await fetch(`${base}${path}`);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('content-type')).toMatch(/^application\/json/);
      expect(await res.json()).toEqual({ error: 'route' });
    }
    expect(load).not.toHaveBeenCalled();
  });

  it('Web Request가 받지 않는 방법(TRACE)은 500이 아니라 405 method', async () => {
    expect(await rawGet('/api/board', [], 'TRACE')).toBe(405);
  });

  it('진짜 처리기: 빈 순위표', async () => {
    const res = await fetch(`${base}/api/board?track=coast&surface=dry`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ top: [], total: 0 });
  });

  it('방 서버가 없으면 방 길만 503 room', async () => {
    const res = await fetch(`${base}/api/room?code=482913`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'room' });
  });

  it('진짜 처리기: 가입 → 쿠키 → 내 기록(같은 출처 = Host 머리글의 http 출처), 다른 출처는 403', async () => {
    const signup = await fetch(`${base}/api/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ nickname: '개발서버', password: '비밀번호-12345' }),
    });
    expect(signup.status).toBe(200);
    expect(await signup.json()).toEqual({ id: 1, nickname: '개발서버' });
    const [cookie] = signup.headers.getSetCookie();
    expect(cookie).toMatch(/^aog_session=[\w-]{43}; Path=\/api; HttpOnly; SameSite=Strict; Max-Age=\d+$/); // http라 Secure 없음
    const mine = await fetch(`${base}/api/records`, { headers: { cookie: cookie!.split(';')[0]! } });
    expect(await mine.json()).toEqual({ id: 1, nickname: '개발서버', challenge: [], race: [] });
    const other = await fetch(`${base}/api/logout`, { method: 'POST', headers: { origin: 'http://evil.example' } });
    expect(other.status).toBe(403);
  });

  it('요청: 방법·Host 머리글로 지은 주소·머리글·몸통(UTF-8)을 그대로 넘긴다', async () => {
    const { got } = capture();
    const body = JSON.stringify({ nickname: '한글이름', password: 'pw' });
    await fetch(`${base}/api/signup?x=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base, cookie: 'a=1; b=2', 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.7' },
      body,
    });
    const { req, body: text } = got();
    expect(req.method).toBe('POST');
    expect(req.url).toBe(`${base}/api/signup?x=1`);
    expect(req.headers.get('host')).toBe(base.slice('http://'.length));
    expect(req.headers.get('cookie')).toBe('a=1; b=2');
    expect(req.headers.get('x-forwarded-proto')).toBe('https');
    expect(req.headers.get('x-forwarded-for')).toBe('203.0.113.7');
    expect(text).toBe(body);
  });

  it('Cookie 머리글이 여러 줄로 오면 "; "로 잇는다(", "로 이으면 열쇠를 못 읽는다)', async () => {
    const { got } = capture();
    await rawGet('/api/records', [
      ['cookie', 'a=1'],
      ['cookie', 'aog_session=abc'],
    ]);
    expect(got().req.headers.get('cookie')).toBe('a=1; aog_session=abc');
  });

  it('GET은 몸통 없이 넘긴다', async () => {
    const { got } = capture();
    await fetch(`${base}/api/records`);
    expect(got().req.method).toBe('GET');
    expect(got().req.body).toBeNull();
  });

  it('답: 상태·머리글 전부·Set-Cookie 여러 개·몸통', async () => {
    fake = () => {
      const res = new Response(JSON.stringify({ ok: true }), { status: 429, headers: { 'content-type': 'application/json; charset=utf-8', 'retry-after': '60' } });
      res.headers.append('set-cookie', 'a=1; Path=/api');
      res.headers.append('set-cookie', 'b=2; Path=/api; Max-Age=0');
      return res;
    };
    const res = await fetch(`${base}/api/board`);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/api', 'b=2; Path=/api; Max-Age=0']);
    expect(await res.json()).toEqual({ ok: true });
  });

  describe('몸통 상한 — 배포 처리기와 같은 순서(방법 → 출처 → 로그인 → 형식 → 길이)', () => {
    const big = 'x'.repeat(MAX_BODY + 1);
    const post = (path: string, headers: Record<string, string>, body = big) => fetch(`${base}${path}`, { method: 'POST', headers, body });

    it('알린 길이가 넘으면 처리기가 읽지 않고 413 size', async () => {
      const res = await post('/api/signup', { 'content-type': 'application/json', origin: base });
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual({ error: 'size' });
    });

    it('길이를 알리지 않고(chunked) 넘기면 읽다가 끊고 413 size — 처리기가 쓰는 로그 한 줄만 남는다', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await chunkedPost('/api/signup', MAX_BODY * 3);
      expect(res.status).toBe(413);
      expect(JSON.parse(res.body)).toEqual({ error: 'size' });
      expect(error).toHaveBeenCalledTimes(1);
    });

    it('크기보다 먼저: 다른 출처 403 · 로그인 없이 기록 401 · 형식 415 · 몸통을 읽지 않는 로그아웃 200', async () => {
      expect((await post('/api/signup', { 'content-type': 'application/json', origin: 'http://evil.example' })).status).toBe(403);
      expect((await chunkedPost('/api/signup', MAX_BODY * 3, 'http://evil.example')).status).toBe(403);
      expect((await post('/api/records', { 'content-type': 'application/json', origin: base })).status).toBe(401);
      expect((await post('/api/signup', { 'content-type': 'text/plain', origin: base })).status).toBe(415);
      expect((await post('/api/logout', { 'content-type': 'application/json', origin: base })).status).toBe(200);
    });

    it('상한 그대로는 처리기까지 간다', async () => {
      const { got } = capture();
      const res = await post('/api/signup', { 'content-type': 'application/json', origin: base }, 'x'.repeat(MAX_BODY));
      expect(res.status).toBe(200);
      expect(got().body.length).toBe(MAX_BODY);
    });
  });

  it('처리기·DB를 준비하지 못하면 500 server(다음 요청에서 다시 시도)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let tries = 0;
    mw = apiMiddleware(async () => {
      tries++;
      throw new Error('PGlite 열기 실패');
    });
    const res = await fetch(`${base}/api/board`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'server' });
    await fetch(`${base}/api/board`);
    expect(tries).toBe(2);
    expect(error).toHaveBeenCalled();
  });

  it('개발 전용 소금은 최소 길이 이상이다(배포는 환경 변수 LIMIT_SALT)', () => {
    expect(DEV_ONLY_SALT.length).toBeGreaterThanOrEqual(MIN_SALT);
  });
});

describe('lazyRuntime — 첫 요청 때 한 번 준비', () => {
  const runtime = (close = vi.fn(async () => {})): LoadedRuntime => ({
    handle: async () => new Response(),
    maxBody: 1,
    deps: { db: { query: async () => [] }, ipSalt: DEV_ONLY_SALT },
    upgrade: async () => {},
    close,
  });

  it('동시에 여러 번 불러도 한 번만 준비한다', async () => {
    let finish!: (r: LoadedRuntime) => void;
    const loader = vi.fn(() => new Promise<LoadedRuntime>((done) => (finish = done)));
    const lazy = lazyRuntime(loader);
    const calls = [lazy.get(), lazy.get(), lazy.get()];
    const r = runtime();
    finish(r);
    expect(await Promise.all(calls)).toEqual([r, r, r]);
    expect(await lazy.get()).toBe(r);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('준비에 실패하면 잊고 다음 호출에서 다시 준비한다', async () => {
    const r = runtime();
    const loader = vi.fn<() => Promise<LoadedRuntime>>().mockRejectedValueOnce(new Error('실패')).mockResolvedValueOnce(r);
    const lazy = lazyRuntime(loader);
    await expect(lazy.get()).rejects.toThrow('실패');
    expect(await lazy.get()).toBe(r);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('닫으면 준비한 것(DB)을 닫고, 다시 부르면 새로 준비한다 — 준비 전이면 아무것도 하지 않는다', async () => {
    const close = vi.fn(async () => {});
    const loader = vi.fn(async () => runtime(close));
    const lazy = lazyRuntime(loader);
    await lazy.close();
    expect(loader).not.toHaveBeenCalled();
    await lazy.get();
    await lazy.close();
    expect(close).toHaveBeenCalledTimes(1);
    await lazy.close();
    expect(close).toHaveBeenCalledTimes(1);
    await lazy.get();
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('준비 중에 닫으면 준비가 끝난 뒤 닫는다', async () => {
    let finish!: (r: LoadedRuntime) => void;
    const close = vi.fn(async () => {});
    const lazy = lazyRuntime(() => new Promise<LoadedRuntime>((done) => (finish = done)));
    const pending = lazy.get();
    const closing = lazy.close();
    finish(runtime(close));
    await pending;
    await closing;
    expect(close).toHaveBeenCalledTimes(1);
  });
});
