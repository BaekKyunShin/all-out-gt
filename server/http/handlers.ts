import { SURFACES, type Surface } from '../../src/data/challenge';
import { isChallengeTrack, trackById } from '../../src/data/tracks';
import { ACCOUNT_HEADER, type AccountAnswer, type ApiError, type ApiErrorCode, type CourseBestAnswer, type MyRecordsAnswer, type NickAnswer, type OkAnswer, type RivalAnswer, type RoomAnswer, type RoomEntryAnswer } from '../../src/online/types';
import type { CarClass } from '../../src/sim/vehicle/types';
import { deleteAccount, login, logout, me, neverSignedUp, nickAvailable, signup, type Player, type SignedIn } from '../accounts';
import { clearSessionCookie, deviceCookie, isHttps, newDevice, readDevice, readToken, renewSessionCookie, sessionCookie } from '../auth/token';
import type { Db } from '../db/db';
import { redactDbUrl } from '../db/url';
import { deviceSubject, ipSubject } from '../limits';
import { addRaceResult, readCourseBest, readMyRecords, type Course } from '../myRecords';
import type { Failure, Outcome, OutcomeError } from '../outcome';
import { publicOrigin } from '../origin';
import { getBoard, readRival, submitRecord, type SubmitResult } from '../records';
import { enterRoom, findRoom, type RoomServer } from '../rooms';

/**
 * HTTP 처리기(설계 3-2 · 6절): Vercel 함수(api/*.ts)와 개발·미리보기 서버가 같은 처리기를 부른다. Web Request → Response.
 * 답의 모양은 src/online/types.ts(AccountAnswer · NickAnswer · OkAnswer · SubmitAnswer · Board · RivalAnswer · MyRecordsAnswer · CourseBestAnswer ·
 * RoomAnswer · RoomEntryAnswer · ApiError).
 * 공통 규칙(경로 처리 전에, 이 순서로):
 * - 경로마다 받는 방법만 — 아니면 405 + Allow.
 * - GET이 아닌 요청은 Origin이 공개 출처(publicOrigin — 앞단이 붙인 x-forwarded-proto·host, 없으면 요청 주소)와 같거나 허용 목록
 *   (deps.allowedOrigins)에 있어야 한다(없거나 다르면 403) — SameSite=Strict 쿠키와 함께 다른 사이트의 요청 위조를 막는다.
 * - 몸통을 읽는 요청(가입·로그인·기록·레이스 판·방 입장권·계정 지우기)은 content-type이 application/json이어야 하고(아니면 415 — 다른 형식이면 다른 사이트의
 *   폼이 사전 확인 없이 보낼 수 있다), MAX_BODY자를 넘으면 413, JSON이 아니거나 모양이 틀리면 400 body. 로그아웃은 몸통을 읽지 않는다.
 * 답은 늘 JSON(오류는 `{ error, detail? }` — 코드와 상태는 src/online/types.ts의 ApiErrorCode)이고 저장하지 않는다(no-store).
 * 열쇠는 쿠키로만 오간다. 쓴 지 하루 넘은 로그인은 쓰는 순간 쿠키를 다시 주고, 모르는(만료된) 열쇠가 오면 쿠키를 지운다.
 * 가입 답에는 가입 브라우저 쿠키(가입 한도의 브라우저 쪽 대상)도 붙인다(들고 오지 않았을 때 — 이번 가입도 그 새 값으로 센다).
 * 예상 못 한 오류는 500 server + 로그 한 줄(경로와 오류 문장만 — 몸통·열쇠·비밀번호는 남기지 않는다).
 */

export interface Deps {
  db: Db;
  /** 한도 대상(접속 주소 · 로그인의 닉네임 키 · 가입 브라우저 쿠키) 변환 소금(16자 이상 — 배포는 LIMIT_SALT). */
  ipSalt: string;
  /** 공개 출처 말고도 받을 Origin(배포는 ALLOWED_ORIGINS — 앞단 머리글이 예상과 달라도 진짜 사이트는 받게). */
  allowedOrigins?: readonly string[];
  /**
   * 참이면 쿠키(로그인 · 가입 브라우저)에 늘 Secure(배포 — 공개 주소는 https뿐이라 앞단 머리글에 기대지 않는다). 없으면 공개 출처가 https일 때만
   * (개발·미리보기의 http://localhost에서는 빼야 브라우저가 받는다).
   */
  secureCookies?: boolean;
  /** 친구 방 서버. 없으면(설정이 빠졌거나 껐으면) 방 길만 503 room. */
  room?: RoomServer;
  /** 방 서버 설정이 틀린 까닭 — 방 길이 불릴 때마다 로그 한 줄(일부러 껐으면 없다). */
  roomProblem?: string;
}
export type Route = 'signup' | 'login' | 'logout' | 'me' | 'nickname' | 'records' | 'race' | 'board' | 'room';

/**
 * 몸통 상한(글자 수 — content-length 바이트도 같은 값으로 먼저 본다. 정상 몸통은 거의 ASCII다). 조작 기록 검사가 받는 가장 큰 기록
 * (MAX_CHANGES · MAX_RECOVERS — src/sim/race/inputLogCheck.ts)이 base64로 121,352자라 그 위에 다른 칸(수백 자) 몫을 두고 맞췄다
 * (handlers.test.ts가 지킨다). 사람이 친 한 바퀴는 수~30KB다(고정본 5.7K자 · 키보드 운전자 협곡 많아야 약 31K자).
 */
export const MAX_BODY = 125_000;

const METHODS: Readonly<Record<Route, readonly string[]>> = {
  signup: ['POST'],
  login: ['POST'],
  logout: ['POST'],
  me: ['DELETE'],
  nickname: ['GET'],
  records: ['GET', 'POST'],
  race: ['POST'],
  board: ['GET'],
  room: ['GET', 'POST'],
};

const CLASSES: readonly CarClass[] = ['S', 'A', 'B'];

/** 경로 하나를 처리한다. deps가 없으면(배포 설정 누락 — env.ts) 500. */
export async function handle(route: Route, req: Request, deps: Deps | undefined): Promise<Response> {
  try {
    if (!deps) return fail(500, 'server');
    const allowed = METHODS[route];
    if (!allowed.includes(req.method)) return fail(405, 'method', undefined, { allow: allowed.join(', ') });
    if (req.method !== 'GET' && !sameSite(req, deps)) return fail(403, 'origin');
    return await ROUTES[route](req, deps);
  } catch (e) {
    console.error(`[api/${route}] ${redactDbUrl(e instanceof Error ? e.message : String(e))}`);
    return fail(500, 'server');
  }
}

const ROUTES: Readonly<Record<Route, (req: Request, deps: Deps) => Promise<Response>>> = {
  // 가입 한도는 브라우저 쿠키 → 접속 주소 두 겹. 쿠키가 없던(모양이 틀린 것 포함) 브라우저는 새 값으로 세고 그 값을 답에 붙인다 — 성공·실패 모두
  async signup(req, deps) {
    const { db, ipSalt } = deps;
    const carried = readDevice(req);
    const device = carried ?? newDevice();
    const answer = async (): Promise<Response> => {
      const body = await readJson(req);
      if (body instanceof Response) return body;
      if (!hasStrings(body, 'nickname', 'password')) return fail(400, 'body');
      return signedIn(req, deps, await signup(db, body.nickname, body.password, ipSubject(req, ipSalt), deviceSubject(device, ipSalt)));
    };
    const res = await answer();
    if (carried === undefined) res.headers.append('set-cookie', deviceCookie(device, secure(req, deps)));
    return res;
  },

  async login(req, deps) {
    const { db, ipSalt } = deps;
    const body = await readJson(req);
    if (body instanceof Response) return body;
    if (!hasStrings(body, 'nickname', 'password')) return fail(400, 'body');
    return signedIn(req, deps, await login(db, body.nickname, body.password, ipSubject(req, ipSalt), ipSalt));
  },

  async logout(req, deps) {
    await logout(deps.db, readToken(req));
    return clearCookie(req, deps, json(200, OK));
  },

  // 계정 지우기(로그인 확인은 「내 기록」 GET — 계정 번호·닉네임이 같이 온다)
  async me(req, deps) {
    const { db, ipSalt } = deps;
    const body = await readJson(req);
    if (body instanceof Response) return body;
    if (!hasStrings(body, 'password')) return fail(400, 'body');
    const r = await deleteAccount(db, readToken(req), body.password, ipSubject(req, ipSalt), ipSalt);
    if (r.ok) return clearCookie(req, deps, json(200, OK));
    const res = outcomeFailure(r);
    // 로그인이 풀렸으면(비밀번호만 틀린 것이 아니면) 남은 쿠키도 지운다
    return r.error === 'auth' && r.detail === undefined && readToken(req) ? clearCookie(req, deps, res) : res;
  },

  async nickname(req, { db, ipSalt }) {
    const name = new URL(req.url).searchParams.get('name');
    if (name === null) return fail(400, 'query');
    const r = await nickAvailable(db, name, ipSubject(req, ipSalt));
    if (r.ok) return json(200, { available: true } satisfies NickAnswer);
    if (r.error === 'limited') return outcomeFailure(r);
    // 입력 중 묻는 답이라 쓸 수 없어도 200(브라우저 콘솔에 오류로 쌓이지 않게) — 규칙 위반은 첫 문제, 중복은 taken
    return json(200, { available: false, problem: (r.error === 'nick' ? r.detail : 'taken') as NickAnswer['problem'] } satisfies NickAnswer);
  },

  // GET: 내 기록(랩만 — 계정 번호·닉네임을 같이, 랜딩이 요청 하나로 끝난다) · ?track=&surface=면 그 코스의 내 최고 + 조작 기록(반투명한 차 되살리기 —
  // 계정 번호 머리글이 로그인과 다르면 409, 한도 429) · POST: 기록 올리기
  async records(req, deps) {
    const { db, ipSalt } = deps;
    return asPlayer(req, deps, async ({ playerId, nickname }) => {
      if (req.method === 'GET') {
        const course = courseQuery(new URL(req.url).searchParams);
        if (course === undefined) return fail(400, 'query');
        if (course) {
          if (otherAccount(req, playerId)) return fail(409, 'account');
          const r = await readCourseBest(db, playerId, ipSubject(req, ipSalt), course);
          return r.ok ? json(200, r.value satisfies CourseBestAnswer) : outcomeFailure(r);
        }
        const r = await readMyRecords(db, playerId, ipSubject(req, ipSalt));
        return r.ok ? json(200, { id: playerId, nickname, ...r.value } satisfies MyRecordsAnswer) : outcomeFailure(r);
      }
      if (otherAccount(req, playerId)) return fail(409, 'account');
      const body = await readJson(req);
      if (body instanceof Response) return body;
      return submitAnswer(await submitRecord(db, playerId, body, ipSubject(req, ipSalt)));
    });
  },

  // 레이스 판 하나 — 같은 판 번호를 다시 보내도 200(한 번만 센다)
  async race(req, deps) {
    const { db, ipSalt } = deps;
    return asPlayer(req, deps, async ({ playerId }) => {
      if (otherAccount(req, playerId)) return fail(409, 'account');
      const body = await readJson(req);
      if (body instanceof Response) return body;
      const r = await addRaceResult(db, playerId, body, ipSubject(req, ipSalt));
      return r.ok ? json(200, OK) : outcomeFailure(r);
    });
  },

  // 랭킹(로그인 없이도) · ?rival=<닉네임>이면(값이 비어도) 그 탭에서 고른 상대의 줄 + 조작 기록(1-c 설계 3-1 — 로그인 401, 계정 번호 머리글이
  // 로그인과 다르면 409, 가입할 수 없는 모양(짧음 · 김 · 허용하지 않는 글자 — neverSignedUp)이면 한도를 쓰지 않고 빈 답, 한도 429).
  // 모양이 맞으면 없는 닉네임도 한도를 쓰고 DB에 묻는다 — 한도를 쓰는지로 그 닉네임이 가입돼 있는지 가려내지 못하게.
  async board(req, deps) {
    const q = new URL(req.url).searchParams;
    const course = courseQuery(q);
    const cls = q.get('class') || undefined;
    if (!course) return fail(400, 'query');
    if (cls !== undefined && !CLASSES.includes(cls as CarClass)) return fail(400, 'query');
    const carClass = cls as CarClass | undefined;
    const nickname = q.get('rival');
    if (nickname !== null) {
      return asPlayer(req, deps, async ({ playerId }) => {
        if (otherAccount(req, playerId)) return fail(409, 'account');
        if (neverSignedUp(nickname)) return json(200, {} satisfies RivalAnswer);
        const r = await readRival(deps.db, playerId, ipSubject(req, deps.ipSalt), { ...course, carClass, nickname });
        return r.ok ? json(200, r.value satisfies RivalAnswer) : outcomeFailure(r);
      });
    }
    const who = await whoAmI(req, deps);
    const board = await getBoard(deps.db, { ...course, carClass, playerId: who.player?.playerId });
    return who.finish(json(200, board));
  },

  // 친구 방 — GET ?code=: 그 방의 방장(로그인 없이. 없는 방과 여섯 자리가 아닌 코드는 빈 답) · POST: 방 만들기 · 들어가기의 입장권(로그인 401 ·
  // 계정 번호 머리글이 로그인과 다르면 409 · 한도 429, 없는 방은 빈 답). 방 서버 설정이 없으면 둘 다 503
  async room(req, deps) {
    const { db, ipSalt, room, roomProblem } = deps;
    if (!room) {
      if (roomProblem) console.error(`[api/room] ${roomProblem}`);
      return fail(503, 'room');
    }
    const ip = ipSubject(req, ipSalt);
    if (req.method === 'GET') {
      const code = new URL(req.url).searchParams.get('code');
      if (code === null) return fail(400, 'query');
      const r = await findRoom(db, room, code, ip);
      return r.ok ? json(200, r.value satisfies RoomAnswer) : outcomeFailure(r);
    }
    return asPlayer(req, deps, async (player) => {
      if (otherAccount(req, player.playerId)) return fail(409, 'account');
      const body = await readJson(req);
      if (body instanceof Response) return body;
      const r = await enterRoom(db, room, player, body, ip);
      return r.ok ? json(200, r.value satisfies RoomEntryAnswer) : outcomeFailure(r);
    });
  },
};

/**
 * 주소의 코스(track · surface): 둘 다 없으면 null, 둘 다 있고 기록 도전 트랙 · 노면이면 그 코스, 그 밖(하나만 · 빈 값 · 모르는 트랙·노면 ·
 * 시험 트랙)은 undefined(400 query).
 */
function courseQuery(q: URLSearchParams): Course | null | undefined {
  const trackId = q.get('track');
  const surface = q.get('surface') as Surface | null;
  if (trackId === null && surface === null) return null;
  const track = trackById(trackId ?? '');
  return track && isChallengeTrack(track) && surface !== null && SURFACES.includes(surface) ? { trackId: track.id, surface } : undefined;
}

/**
 * 판을 올리는 요청(기록 · 레이스 판)과 조작 기록 받기(코스 최고 · 상대), 방 입장권 받기가 실은 계정 번호(ACCOUNT_HEADER)가 쿠키로 로그인한 선수와 다른가 —
 * 다르면 409 account로 답하지 않는다(다른 탭이 방금 다른 계정으로 로그인해 이 탭의 판이 그 계정으로 가거나 그 계정의 답이 이 탭에 섞이려는 것 —
 * src/online/types.ts). 머리글이 없으면 보지 않는다. 한도·몸통 읽기보다 먼저 본다(받지 않을 요청이 한도를 쓰지 않게).
 */
function otherAccount(req: Request, playerId: number): boolean {
  const claim = req.headers.get(ACCOUNT_HEADER);
  return claim !== null && claim !== String(playerId);
}

/** Origin이 공개 출처이거나 허용 목록에 있는가(없으면 거짓 — 브라우저는 GET이 아닌 요청에 늘 붙인다). */
function sameSite(req: Request, deps: Deps): boolean {
  const origin = req.headers.get('origin');
  return origin !== null && (origin === publicOrigin(req) || (deps.allowedOrigins?.includes(origin) ?? false));
}

const OK: OkAnswer = { ok: true };

/**
 * 가입·로그인 결과: 성공이면 계정 번호·닉네임 + 로그인 쿠키. 이 브라우저가 들고 온 옛 열쇠는 지운다 — 새 쿠키가 덮어써서 다시 쓰이지 않는다
 * (다른 계정이었어도 이 브라우저에서는 끝났다). 실패하면 옛 로그인은 그대로.
 */
async function signedIn(req: Request, deps: Deps, r: Outcome<SignedIn>): Promise<Response> {
  if (!r.ok) return outcomeFailure(r);
  await logout(deps.db, readToken(req));
  const res = json(200, { id: r.value.playerId, nickname: r.value.nickname } satisfies AccountAnswer);
  res.headers.append('set-cookie', sessionCookie(r.value.token, secure(req, deps)));
  return res;
}

/** 계정·레이스 판·친구 방 결과의 실패 이름 → 상태(server/outcome.ts). */
const OUTCOME_STATUS = { nick: 400, password: 400, body: 400, auth: 401, taken: 409, version: 409, limited: 429 } as const satisfies Readonly<Record<OutcomeError, number>>;

function outcomeFailure(r: Failure): Response {
  return fail(OUTCOME_STATUS[r.error], r.error, r.detail, retryAfter(r.retryAfterSec));
}

/**
 * 기록 올리기 결과 → 상태: 다른 물리 버전 409(새 버전 안내) · 다시 달린 결승이 기록과 어긋남(결승 전에 끝남 · 결승 뒤로 이어짐) 422 ·
 * 한도 429 · 그 밖의 검증 실패(칸·풀기·조작 기록 검사) 400.
 */
function submitAnswer(r: SubmitResult): Response {
  if (r.ok) return json(200, r.value);
  switch (r.reason) {
    case 'limited':
      return fail(429, 'limited', undefined, retryAfter(r.retryAfterSec));
    case 'version':
      return fail(409, 'version');
    case 'unfinished':
    case 'overrun':
      return fail(422, 'rejected', r.reason);
    default:
      return fail(400, r.reason);
  }
}

/**
 * 쿠키의 열쇠 → 로그인한 선수(없으면 undefined)와, 답에 쿠키 일을 붙이는 finish: 하루 넘게 안 쓴 로그인이면 쿠키를 다시 주고
 * (마지막 사용부터 1년 — 설계 3-2), 열쇠가 왔는데 모르는(만료·지운) 열쇠면 쿠키를 지운다.
 */
async function whoAmI(req: Request, deps: Deps) {
  const token = readToken(req);
  const player = await me(deps.db, token);
  const finish = (res: Response): Response => {
    if (player?.renewed) return renewSessionCookie(req, res, secure(req, deps));
    if (token && !player) return clearCookie(req, deps, res);
    return res;
  };
  return { player, finish };
}

/** 로그인한 선수만 answer로 답한다(아니면 401 auth). 답은 늘 whoAmI의 finish를 거친다(쿠키 다시 주기·지우기). */
async function asPlayer(req: Request, deps: Deps, answer: (player: Player) => Promise<Response>): Promise<Response> {
  const who = await whoAmI(req, deps);
  return who.finish(who.player ? await answer(who.player) : fail(401, 'auth'));
}

/** 몸통을 JSON으로 읽는다. 형식·크기·문법이 틀리면 그 오류 답(Response)을 돌려준다. 알린 길이(content-length)가 상한을 넘으면 읽지 않는다. */
async function readJson(req: Request): Promise<unknown> {
  if (!/^application\/json\s*(;|$)/i.test(req.headers.get('content-type')?.trim() ?? '')) return fail(415, 'type');
  if (Number(req.headers.get('content-length')) > MAX_BODY) return fail(413, 'size');
  const text = await req.text();
  if (text.length > MAX_BODY) return fail(413, 'size');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return fail(400, 'body');
  }
}

/** 몸통이 객체이고 이 열쇠들이 모두 글자인가. */
function hasStrings<K extends string>(body: unknown, ...keys: K[]): body is Record<K, string> {
  return typeof body === 'object' && body !== null && !Array.isArray(body) && keys.every((k) => typeof (body as Record<string, unknown>)[k] === 'string');
}

const retryAfter = (sec: number | undefined): Record<string, string> | undefined => (sec === undefined ? undefined : { 'retry-after': String(sec) });

function clearCookie(req: Request, deps: Deps, res: Response): Response {
  res.headers.append('set-cookie', clearSessionCookie(secure(req, deps)));
  return res;
}

/** 쿠키(로그인 · 가입 브라우저)에 Secure를 붙이나: 배포(secureCookies)는 늘, 개발·미리보기는 공개 출처가 https일 때만. */
const secure = (req: Request, deps: Deps): boolean => deps.secureCookies === true || isHttps(req);

function json(status: number, body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

function fail(status: number, error: ApiErrorCode, detail?: string, headers?: Record<string, string>): Response {
  const body: ApiError = detail === undefined ? { error } : { error, detail };
  return json(status, body, headers);
}
