import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { TLSSocket } from 'node:tls';
import { runnerImport, type Connect, type Plugin } from 'vite';
// 이 파일은 vite.config.ts가 가져온다 — Vite는 설정 파일 쪽의 확장자 없는 import를 경고하므로(configLoader 'native' 대비) 확장자를 붙인다.
import type { ApiError } from '../src/online/types.ts';
import type { Deps, Route } from './http/handlers.ts';

/**
 * 개발(5173)·미리보기(4173) 서버의 /api/<경로>: 배포의 Vercel 함수(api/*.ts) 대신 같은 처리기(server/http/handlers.ts)로 받는다.
 * DB는 PGlite — 개발은 저장소의 .pglite/에 남기고(다시 켜도 계정·기록이 남는다), 미리보기(E2E)는 메모리(켤 때마다 빈 DB).
 * 처리기와 DB는 첫 /api 요청 때 Vite 모듈 실행기(runnerImport)로 불러 만든다:
 * - API를 부르지 않는 페이지·시험은 PGlite를 띄우지 않는다.
 * - 이 파일은 서버 코드를 타입으로만 가져온다 — 값으로 가져오면 설정 파일(vite.config.ts)의 의존 파일이 되어 src/sim을 고칠 때마다 개발 서버가
 *   통째로 다시 켜진다. 대신 서버 코드(server/·src의 공용 규칙)를 고치면 개발 서버를 다시 켜야 /api에 반영된다.
 * 서버 훅(configureServer·configurePreviewServer)만 쓰므로 배포 빌드 결과물(dist)에는 아무것도 들어가지 않는다.
 */

/** 개발·미리보기 전용 접속 주소 변환 소금(16자 이상). 배포는 환경 변수 LIMIT_SALT(server/http/env.ts)를 쓰고 이 값은 쓰지 않는다. */
export const DEV_ONLY_SALT = 'all-out-gt:dev-only-salt:never-in-production';

/** 처리기 경로(Record라 Route가 늘면 타입 검사가 여기도 고치라고 알린다). 모르는 경로는 DB를 띄우지 않고 404. */
const ROUTES: Readonly<Record<Route, true>> = { signup: true, login: true, logout: true, me: true, nickname: true, records: true, board: true };
const isRoute = (name: string): name is Route => Object.hasOwn(ROUTES, name);

/** 첫 /api 요청 때 준비하는 것(시험은 가짜 처리기를 끼운다). */
export interface ApiRuntime {
  handle(route: Route, req: Request, deps: Deps | undefined): Promise<Response>;
  /** 몸통 상한(바이트) — 처리기의 MAX_BODY. */
  maxBody: number;
  deps: Deps;
}

export function devApi(): Plugin {
  let root = process.cwd();
  return {
    name: 'dev-api',
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      const runtime = lazyRuntime(root, join(root, '.pglite'));
      server.httpServer?.once('close', () => void runtime.close());
      server.middlewares.use(apiMiddleware(runtime.get));
    },
    configurePreviewServer(server) {
      const runtime = lazyRuntime(root, undefined);
      server.httpServer.once('close', () => void runtime.close());
      server.middlewares.use(apiMiddleware(runtime.get));
    },
  };
}

/** 처리기·DB를 처음 쓸 때 한 번 만든다(실패하면 다음 요청에서 다시). 서버가 닫히면 DB도 닫는다 — 개발 서버가 다시 켜질 때 같은 폴더를 두 번 열지 않게. */
function lazyRuntime(root: string, dataDir: string | undefined): { get: () => Promise<ApiRuntime>; close: () => Promise<void> } {
  let ready: Promise<ApiRuntime & { close(): Promise<void> }> | undefined;
  const get = (): Promise<ApiRuntime> =>
    (ready ??= loadRuntime(root, dataDir).catch((e: unknown) => {
      ready = undefined;
      throw e;
    }));
  const close = async (): Promise<void> => {
    const r = await ready?.catch(() => undefined);
    ready = undefined;
    await r?.close();
  };
  return { get, close };
}

async function loadRuntime(root: string, dataDir: string | undefined): Promise<ApiRuntime & { close(): Promise<void> }> {
  const [http, memory] = await Promise.all([
    runnerImport<typeof import('./http/handlers')>(join(root, 'server/http/handlers.ts'), { root, logLevel: 'warn' }),
    runnerImport<typeof import('./db/memory')>(join(root, 'server/db/memory.ts'), { root, logLevel: 'warn' }),
  ]);
  const db = await memory.module.memoryDb(dataDir);
  return { handle: http.module.handle, maxBody: http.module.MAX_BODY, deps: { db, ipSalt: DEV_ONLY_SALT }, close: () => db.close() };
}

/** /api/<경로> 미들웨어. 다른 주소는 다음 미들웨어로 넘긴다. */
export function apiMiddleware(load: () => Promise<ApiRuntime>): Connect.NextHandleFunction {
  return (req, res, next) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path !== '/api' && !path.startsWith('/api/')) return next();
    const route = path.slice('/api/'.length);
    if (!isRoute(route)) return void send(res, error(404, 'route'));
    void serve(route, req, res, load).catch((e: unknown) => {
      console.error(`[dev-api] ${route}: ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) void send(res, error(500, 'server'));
      else res.destroy();
    });
  };
}

async function serve(route: Route, req: IncomingMessage, res: ServerResponse, load: () => Promise<ApiRuntime>): Promise<void> {
  const { handle, maxBody, deps } = await load();
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req, maxBody);
  if (body === 'size') {
    // 나머지 몸통은 읽지 않고 연결을 닫는다
    res.setHeader('connection', 'close');
    return send(res, error(413, 'size'));
  }
  await send(res, await handle(route, toWebRequest(req, body), deps));
}

/**
 * 몸통을 limit 바이트까지 읽는다. 알린 길이(content-length)나 읽은 길이가 넘으면 'size'(더 읽지 않는다 — 배포 처리기도 같은 상한으로 413).
 * 넘친 뒤 오는 조각은 버린다.
 */
function readBody(req: IncomingMessage, limit: number): Promise<Buffer | 'size'> {
  if (Number(req.headers['content-length']) > limit) return Promise.resolve('size');
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const stop = (): void => {
      req.off('data', onData).off('end', onEnd).off('error', reject);
      req.resume();
    };
    const onData = (chunk: Buffer): void => {
      size += chunk.length;
      if (size <= limit) return void chunks.push(chunk);
      stop();
      resolve('size');
    };
    const onEnd = (): void => resolve(Buffer.concat(chunks));
    req.on('data', onData).on('end', onEnd).on('error', reject);
  });
}

/** Node 요청 → Web Request. 주소는 Host 머리글(없으면 localhost)과 연결의 http/https로 짓는다 — 배포처럼 처리기가 공개 출처를 Host로 본다. */
function toWebRequest(req: IncomingMessage, body: Buffer | undefined): Request {
  const headers = new Headers();
  for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i]!;
    if (!name.startsWith(':')) headers.append(name, req.rawHeaders[i + 1]!);
  }
  const proto = (req.socket as TLSSocket).encrypted ? 'https' : 'http';
  const url = new URL(req.url ?? '/', `${proto}://${req.headers.host ?? 'localhost'}`);
  return new Request(url, { method: req.method ?? 'GET', headers, body: body ? new Uint8Array(body) : undefined });
}

/** Web Response → Node 답: 상태 · 머리글 전부(Set-Cookie는 여러 개 그대로) · 몸통. */
async function send(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  for (const [name, value] of response.headers) if (name !== 'set-cookie') res.setHeader(name, value);
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('set-cookie', cookies);
  res.end(Buffer.from(await response.arrayBuffer()));
}

/** 처리기 밖(경로·몸통 상한·준비 실패)의 오류 답 — 처리기의 오류 답과 같은 꼴. 404 route는 개발 서버만(배포는 Vercel이 자기 404로 답한다). */
function error(status: number, code: ApiError['error'] | 'route'): Response {
  return new Response(JSON.stringify({ error: code }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
