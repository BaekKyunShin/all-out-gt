import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import type { TLSSocket } from 'node:tls';
import { runnerImport, type Connect, type HttpServer, type Plugin } from 'vite';
// 이 파일은 vite.config.ts가 가져온다 — Vite는 설정 파일 쪽의 확장자 없는 import를 경고하므로(configLoader 'native' 대비) 확장자를 붙인다.
import type { ApiError } from '../src/online/types.ts';
import type { DevRooms } from './devRoom.ts';
import type { Deps, Route } from './http/handlers.ts';

/**
 * 개발(5173)·미리보기(4173) 서버의 /api/<경로>: 배포의 Vercel 함수(api/*.ts) 대신 같은 처리기(server/http/handlers.ts)로 받는다.
 * DB는 PGlite — 개발은 저장소의 .pglite/에 남기고(다시 켜도 계정·기록이 남는다), 미리보기(E2E)는 메모리(켤 때마다 빈 DB).
 * PGlite는 프로세스 사이 잠금이 없다: 같은 .pglite/를 개발 서버 둘이 동시에 열면 DB가 깨질 수 있다(한 체크아웃에 개발 서버 하나 — 워크트리는
 * 각자 .pglite/를 쓴다).
 * 친구 방의 소켓(/room-ws/ws)도 같은 서버가 받는다(server/devRoom.ts). 방은 메모리에만 있어 서버를 다시 켜면 사라진다.
 * 처리기와 DB와 방은 첫 /api 요청이나 방 소켓 때 Vite 모듈 실행기(runnerImport)로 server/devEntry.ts를 불러 만든다:
 * - API를 부르지 않는 페이지·시험은 PGlite를 띄우지 않는다.
 * - 이 파일은 서버 코드를 타입으로만 가져온다 — 값으로 가져오면 설정 파일(vite.config.ts)의 의존 파일이 되어 src/sim을 고칠 때마다 개발 서버가
 *   통째로 다시 켜진다. 대신 서버 코드(server/·src의 공용 규칙)를 고치면 개발 서버를 다시 켜야 /api에 반영된다.
 * 서버 훅(configureServer·configurePreviewServer)만 쓰므로 배포 빌드 결과물(dist)에는 아무것도 들어가지 않는다.
 */

/** 개발·미리보기 전용 접속 주소 변환 소금(16자 이상). 배포는 환경 변수 LIMIT_SALT(server/http/env.ts)를 쓰고 이 값은 쓰지 않는다. */
export const DEV_ONLY_SALT = 'all-out-gt:dev-only-salt:never-in-production';
/** 개발·미리보기 전용 입장권 비밀값(32자 이상). 배포는 환경 변수 ROOM_SECRET을 쓰고 이 값은 쓰지 않는다. */
export const DEV_ONLY_ROOM_SECRET = 'all-out-gt:dev-only-room-secret:never-in-production';

/** 처리기 경로(Record라 Route가 늘면 타입 검사가 여기도 고치라고 알린다). 모르는 경로는 DB를 띄우지 않고 404. */
const ROUTES: Readonly<Record<Route, true>> = { signup: true, login: true, logout: true, me: true, nickname: true, records: true, race: true, board: true, room: true };
const isRoute = (name: string): name is Route => Object.hasOwn(ROUTES, name);

/** Web Request가 받지 않는 방법(new Request가 예외) — 처리기까지 가지 않고 405. */
const UNSUPPORTED_METHODS = new Set(['CONNECT', 'TRACE', 'TRACK']);

/** 첫 /api 요청 때 준비하는 것(시험은 가짜 처리기를 끼운다). */
export interface ApiRuntime {
  handle(route: Route, req: Request, deps: Deps | undefined): Promise<Response>;
  /** 몸통 상한(바이트) — 처리기의 MAX_BODY. */
  maxBody: number;
  deps: Deps;
}
/** 준비한 것 + 방 소켓 받기 + 서버가 닫힐 때 방과 DB를 닫기. */
export interface LoadedRuntime extends ApiRuntime, Pick<DevRooms, 'upgrade'> {
  close(): Promise<void>;
}

export function devApi(): Plugin {
  let root = process.cwd();
  const attach = ({ middlewares, httpServer }: { middlewares: Connect.Server; httpServer: HttpServer | null }, { dataDir, alone }: { dataDir?: string; alone?: boolean }) => {
    // 포트는 서버가 듣기 시작해야 정해진다 → 준비할 때(첫 요청) 읽는다
    const runtime = lazyRuntime(() => loadDevEntry(root, dataDir, (httpServer?.address() as AddressInfo | null | undefined)?.port ?? 0));
    httpServer?.once('close', () => void runtime.close());
    httpServer?.on('upgrade', roomUpgrade(runtime.get, { alone }));
    middlewares.use(apiMiddleware(runtime.get));
  };
  return {
    name: 'dev-api',
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      attach(server, { dataDir: join(root, '.pglite') });
    },
    configurePreviewServer(server) {
      attach(server, { alone: true });
    },
  };
}

/**
 * 처리기·DB를 처음 쓸 때 한 번 준비한다: 동시에 와도 한 번, 실패하면 잊고 다음 호출에서 다시. close는 준비한 것(DB)을 닫고 잊는다 —
 * 개발 서버가 다시 켜질 때 같은 .pglite/를 두 번 열지 않게(준비 중이면 끝난 뒤 닫는다).
 */
export function lazyRuntime(load: () => Promise<LoadedRuntime>): { get: () => Promise<LoadedRuntime>; close: () => Promise<void> } {
  let ready: Promise<LoadedRuntime> | undefined;
  const get = (): Promise<LoadedRuntime> =>
    (ready ??= load().catch((e: unknown) => {
      ready = undefined;
      throw e;
    }));
  const close = async (): Promise<void> => {
    const pending = ready;
    ready = undefined;
    const r = await pending?.catch(() => undefined);
    await r?.close();
  };
  return { get, close };
}

async function loadDevEntry(root: string, dataDir: string | undefined, port: number): Promise<LoadedRuntime> {
  const { module } = await runnerImport<typeof import('./devEntry')>(join(root, 'server/devEntry.ts'), { root, logLevel: 'warn' });
  const rooms = module.openDevRooms({ port, secret: DEV_ONLY_ROOM_SECRET, lag: process.env.ROOM_LAG });
  const db = await module.memoryDb(dataDir);
  return {
    handle: module.handle,
    maxBody: module.MAX_BODY,
    deps: { db, ipSalt: DEV_ONLY_SALT, room: rooms.server },
    upgrade: rooms.upgrade,
    close() {
      rooms.close();
      return db.close();
    },
  };
}

/** 방 소켓의 주소. 앞쪽은 RoomServer.url, 끝의 /ws는 클라이언트가 붙인다(배포의 방 서버와 같은 경로). */
const ROOM_SOCKET = '/room-ws/ws';

/**
 * 방 소켓의 업그레이드만 방으로 넘긴다. 나머지는 듣는 쪽이 따로 있으니 손대지 않는다(개발 서버에는 Vite의 HMR). 듣는 쪽이 이것뿐이면(alone —
 * 미리보기 서버) 답할 사람이 없어 열린 채 남으므로 404로 끊는다.
 */
export function roomUpgrade(load: () => Promise<Pick<DevRooms, 'upgrade'>>, { alone = false }: { alone?: boolean | undefined } = {}) {
  return (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    // 업그레이드를 듣는 쪽이 생기면 Node는 그 소켓의 오류를 더 보지 않는다: 준비를 기다리는 동안이나 아무도 받지 않은 채로 끊기면 서버가 죽는다
    socket.on('error', () => {});
    if (req.url?.split('?')[0] !== ROOM_SOCKET) {
      if (alone) socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n', () => socket.destroy());
      return;
    }
    load()
      .then((rooms) => rooms.upgrade(req, socket, head))
      .catch((e: unknown) => {
        console.error(`[dev-api] 방 소켓: ${e instanceof Error ? e.message : String(e)}`);
        socket.destroy();
      });
  };
}

/** /api/<경로> 미들웨어. 다른 주소는 다음 미들웨어로 넘긴다. */
export function apiMiddleware(load: () => Promise<ApiRuntime>): Connect.NextHandleFunction {
  return (req, res, next) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path !== '/api' && !path.startsWith('/api/')) return next();
    const route = path.slice('/api/'.length);
    if (!isRoute(route)) return void send(res, error(404, 'route'));
    if (UNSUPPORTED_METHODS.has(req.method?.toUpperCase() ?? '')) return void send(res, error(405, 'method'));
    void serve(route, req, res, load).catch((e: unknown) => {
      console.error(`[dev-api] ${route}: ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) void send(res, error(500, 'server'));
      else res.destroy();
    });
  };
}

async function serve(route: Route, req: IncomingMessage, res: ServerResponse, load: () => Promise<ApiRuntime>): Promise<void> {
  const { handle, maxBody, deps } = await load();
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : lazyBody(req, maxBody);
  const answer = await handle(route, toWebRequest(req, body?.stream), deps);
  await send(res, body?.overflowed() ? error(413, 'size') : answer);
}

/**
 * 처리기가 읽을 때에야 읽는 몸통 — 그래서 처리기가 배포와 같은 순서(방법 405 → 출처 403 → 로그인 401 → 형식 415 → 알린 길이 413)로 먼저
 * 거르고, 읽지 않는 요청(로그아웃 등)의 몸통은 Node가 버린다. 읽다가 limit 바이트를 넘으면 스트림을 끊고(처리기는 500을 만든다) 그 답 대신
 * 413 size를 보낸다 — 배포 처리기는 다 읽고 글자 수로 413이라 답이 같다(길이를 알리지 않은 몸통만 여기까지 온다. 여러 바이트 글자로만
 * 상한 근처를 채운 몸통은 배포와 갈릴 수 있지만 게임이 보내는 몸통은 ASCII다). 넘친 뒤 오는 조각은 읽어 버린다(연결을 끊으면 아직 보내는
 * 쪽이 ECONNRESET을 받아 413을 보지 못한다).
 */
function lazyBody(req: IncomingMessage, limit: number): { stream: ReadableStream<Uint8Array>; overflowed: () => boolean } {
  let over = false;
  let started = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (started) return;
        started = true;
        let size = 0;
        const onData = (chunk: Buffer): void => {
          size += chunk.length;
          if (size <= limit) return controller.enqueue(new Uint8Array(chunk));
          over = true;
          req.off('data', onData).off('end', onEnd); // 흐르는 채로 두면 남은 조각은 버려진다
          controller.error(new Error(`몸통이 ${limit}바이트를 넘었다`));
        };
        const onEnd = (): void => controller.close();
        req.on('data', onData).on('end', onEnd).on('error', (e) => controller.error(e));
      },
      cancel() {
        req.resume();
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, overflowed: () => over };
}

/**
 * Node 요청 → Web Request. 주소는 Host 머리글(없으면 localhost)과 연결의 http/https로 짓는다 — 배포처럼 처리기가 공개 출처를 Host로 본다.
 * 같은 이름이 여러 줄이면 이어 붙이되, Cookie는 직접 "; "로 잇는다(다른 머리글처럼 ", "로 이으면 쿠키 값이 섞인다 — 지금 Node의 Headers도
 * cookie만은 "; "로 잇지만 그 동작에 기대지 않는다).
 */
function toWebRequest(req: IncomingMessage, body: ReadableStream<Uint8Array> | undefined): Request {
  const headers = new Headers();
  const cookies: string[] = [];
  for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i]!;
    const value = req.rawHeaders[i + 1]!;
    if (name.toLowerCase() === 'cookie') cookies.push(value);
    else if (!name.startsWith(':')) headers.append(name, value);
  }
  if (cookies.length) headers.set('cookie', cookies.join('; '));
  const proto = (req.socket as TLSSocket).encrypted ? 'https' : 'http';
  const url = new URL(req.url ?? '/', `${proto}://${req.headers.host ?? 'localhost'}`);
  const init: RequestInit & { duplex?: 'half' } = { method: req.method ?? 'GET', headers };
  if (body) {
    init.body = body;
    init.duplex = 'half'; // 스트림 몸통은 Node fetch가 이것을 요구한다
  }
  return new Request(url, init);
}

/** Web Response → Node 답: 몸통을 다 읽은 뒤 상태 · 머리글 전부(Set-Cookie는 여러 개 그대로) · 몸통. */
async function send(res: ServerResponse, response: Response): Promise<void> {
  const body = Buffer.from(await response.arrayBuffer());
  res.statusCode = response.status;
  for (const [name, value] of response.headers) if (name !== 'set-cookie') res.setHeader(name, value);
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('set-cookie', cookies);
  res.end(body);
}

/** 처리기 밖(경로·방법·몸통 상한·준비 실패)의 오류 답 — 처리기의 오류 답과 같은 꼴. 404 route는 개발 서버만(배포는 Vercel이 자기 404로 답한다). */
function error(status: number, code: ApiError['error'] | 'route'): Response {
  return new Response(JSON.stringify({ error: code }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
