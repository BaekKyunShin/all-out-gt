import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { memoryDb, type MemoryDb } from './db/memory';
import { apiMiddleware, DEV_ONLY_SALT, type ApiRuntime } from './devApi';
import { handle, MAX_BODY } from './http/handlers';
import { MIN_SALT } from './limits';

/**
 * 개발·미리보기 서버의 /api 연결(Vite 미들웨어): Node 요청 → Web Request → 처리기 → Node 답. 진짜 node:http 서버에 미들웨어를 꽂고
 * fetch로 부른다. 처리기는 진짜(PGlite)거나, 받은 요청을 보려고 바꿔 끼운 가짜다.
 */

type Fake = (req: Request) => Promise<Response> | Response;

let db: MemoryDb;
let server: Server;
let base: string;
/** 지금 시험이 쓰는 처리기 — 없으면 진짜 처리기. */
let fake: Fake | undefined;
let load: () => Promise<ApiRuntime>;

beforeAll(async () => {
  db = await memoryDb();
  load = vi.fn(async (): Promise<ApiRuntime> => ({
    handle: (route, req, deps) => (fake ? Promise.resolve(fake(req)) : handle(route, req, deps)),
    maxBody: MAX_BODY,
    deps: { db, ipSalt: DEV_ONLY_SALT },
  }));
  const mw = apiMiddleware(() => load());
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
  await db.close();
});
afterEach(() => {
  fake = undefined;
});

/** fake로 받은 요청 하나를 잡아 두고 빈 200으로 답한다. */
function capture(): { got: () => Request } {
  let seen: Request | undefined;
  fake = (req) => {
    seen = req;
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  };
  return { got: () => seen! };
}

/** content-length 없이(chunked) 보낸다 — 길이를 미리 알리지 않는 요청. */
function chunkedPost(path: string, size: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base } }, (res) => {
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

describe('devApi 미들웨어', () => {
  it('/api가 아닌 주소는 다음 미들웨어로 넘긴다(DB도 띄우지 않는다)', async () => {
    const res = await fetch(`${base}/index.html`);
    expect(res.status).toBe(418);
    expect(await res.text()).toBe('next');
    const res2 = await fetch(`${base}/apix/board`);
    expect(res2.status).toBe(418);
    expect(load).not.toHaveBeenCalled();
  });

  it('모르는 경로는 JSON 404', async () => {
    for (const path of ['/api', '/api/', '/api/nope', '/api/board/extra', '/api/__proto__']) {
      const res = await fetch(`${base}${path}`);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('content-type')).toMatch(/^application\/json/);
      expect(await res.json()).toEqual({ error: 'route' });
    }
    expect(load).not.toHaveBeenCalled();
  });

  it('진짜 처리기: 빈 순위표', async () => {
    const res = await fetch(`${base}/api/board?track=coast&surface=dry`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ top: [], total: 0 });
  });

  it('진짜 처리기: 가입 → 쿠키 → 나(같은 출처 = Host 머리글의 http 출처)', async () => {
    const signup = await fetch(`${base}/api/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ nickname: '개발서버', password: '비밀번호-12345' }),
    });
    expect(signup.status).toBe(200);
    expect(await signup.json()).toEqual({ nickname: '개발서버' });
    const [cookie] = signup.headers.getSetCookie();
    expect(cookie).toMatch(/^aog_session=[\w-]{43}; Path=\/api; HttpOnly; SameSite=Strict; Max-Age=\d+$/); // http라 Secure 없음
    const me = await fetch(`${base}/api/me`, { headers: { cookie: cookie!.split(';')[0]! } });
    expect(await me.json()).toEqual({ nickname: '개발서버' });
    // 다른 출처의 POST는 처리기가 막는다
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
    const req = got();
    expect(req.method).toBe('POST');
    expect(req.url).toBe(`${base}/api/signup?x=1`);
    expect(req.headers.get('host')).toBe(base.slice('http://'.length));
    expect(req.headers.get('cookie')).toBe('a=1; b=2');
    expect(req.headers.get('x-forwarded-proto')).toBe('https');
    expect(req.headers.get('x-forwarded-for')).toBe('203.0.113.7');
    expect(await req.text()).toBe(body);
  });

  it('GET은 몸통 없이 넘긴다', async () => {
    const { got } = capture();
    await fetch(`${base}/api/me`);
    expect(got().method).toBe('GET');
    expect(got().body).toBeNull();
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

  it('몸통이 상한을 넘으면 처리기를 부르지 않고 413 size — 알린 길이로도, 알리지 않은 길이(chunked)로도', async () => {
    const called = vi.fn(() => new Response('{}'));
    fake = called;
    const big = await fetch(`${base}/api/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: 'x'.repeat(MAX_BODY + 1),
    });
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: 'size' });
    const chunked = await chunkedPost('/api/signup', MAX_BODY * 3);
    expect(chunked.status).toBe(413);
    expect(JSON.parse(chunked.body)).toEqual({ error: 'size' });
    expect(called).not.toHaveBeenCalled();
    // 상한 그대로는 처리기까지 간다
    const { got } = capture();
    const edge = await fetch(`${base}/api/signup`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: 'x'.repeat(MAX_BODY) });
    expect(edge.status).toBe(200);
    expect((await got().text()).length).toBe(MAX_BODY);
  });

  it('처리기·DB를 준비하지 못하면 500 server(다음 요청에서 다시 시도)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let tries = 0;
    const mw = apiMiddleware(async () => {
      tries++;
      throw new Error('PGlite 열기 실패');
    });
    const s = createServer((req, res) => mw(req, res, () => res.end()));
    await new Promise<void>((done) => s.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/api/board`;
    try {
      const res = await fetch(url);
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'server' });
      await fetch(url);
      expect(tries).toBe(2);
      expect(error).toHaveBeenCalled();
    } finally {
      await new Promise((done) => s.close(done));
      error.mockRestore();
    }
  });

  it('개발 전용 소금은 최소 길이 이상이다(배포는 환경 변수 LIMIT_SALT)', () => {
    expect(DEV_ONLY_SALT.length).toBeGreaterThanOrEqual(MIN_SALT);
  });
});
