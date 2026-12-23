import type { Surface } from '../data/challenge';
import type { CarClass } from '../sim/vehicle/types';
import { isRecord, parseJson } from './json';
import type { Submission } from './submission';
import {
  ACCOUNT_HEADER,
  type AccountAnswer,
  type ApiErrorCode,
  type Board,
  type CourseBestAnswer,
  type MyRecordsAnswer,
  type NickAnswer,
  type RaceResult,
  type RivalAnswer,
  type RoomAnswer,
  type RoomEntryAnswer,
  type RoomRequest,
  type SubmitAnswer,
} from './types';

/**
 * 기록판 서버(같은 출처의 /api — server/http/handlers.ts) 부르기. 로그인 열쇠는 쿠키로만 오가므로 브라우저가 실어 보낸다.
 * 메서드는 닿지 못하거나 서버가 어떻게 답해도 던지지 않고 ApiResult로 답한다(요청을 만들다 던지는 우리 쪽 버그만 그대로 던진다): 실패는 화면·올리기가 가를 몇 가지 종류(ApiFailure)로 접는다.
 * 다시 시도·캐시는 하지 않는다(못 올린 기록·못 보낸 판을 다시 보내는 일은 Uploader·RecordSync).
 */

/**
 * 브라우저 쪽 실패 종류(서버 오류 몸통의 코드 ApiErrorCode와 다르다 — 화면이 가를 것만):
 * - offline: 서버에 닿지 못함(인터넷 끊김 · 제한 시간 넘김)
 * - server: 서버 오류, 또는 사람이 고칠 수 없는 우리 쪽 버그·배포 문제(detail = 서버 오류 코드나 `http <상태>` — 디버깅용)
 * - version: 다른 물리 버전(새로 고침 안내) · auth: 로그인 필요·틀림(계정 지우기에서 비밀번호만 틀리면 detail 'password')
 * - limited: 한도(retryAfterSec) · taken: 이미 있는 닉네임 · nick·password: 가입 규칙(detail = 첫 문제)
 * - rejected: 확인되지 않은 기록(설계 2-5 — detail = 서버가 거른 까닭, 로그·디버깅용)
 * - account: 보낸 판의 계정 번호가 쿠키의 로그인과 다름(같은 브라우저의 다른 탭이 방금 다른 계정으로 로그인 — 보내기를 멈추고, 다음 「내 기록」 받기가
 *   답의 계정으로 바로잡는다)
 */
export type ApiFailure = 'offline' | 'server' | 'version' | 'auth' | 'limited' | 'taken' | 'nick' | 'password' | 'rejected' | 'account';

export type ApiResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      error: ApiFailure;
      detail?: string;
      /** limited일 때 서버가 알려 준 기다릴 초(Retry-After — 없거나 초가 아니면 없다). */
      retryAfterSec?: number;
    };

/** 코스: 순위표를 나누는 단위(트랙 × 노면 — 기록 도전 칸과 같다). */
export interface BoardCourse {
  trackId: string;
  surface: Surface;
}

/** 순위표 하나: 코스(트랙 × 노면) 전체, carClass가 있으면 그 등급 탭. */
export interface BoardQuery extends BoardCourse {
  carClass?: CarClass;
}

/** 상대 받기: 그 순위표(탭)에서 이 닉네임의 줄. */
export interface RivalQuery extends BoardQuery {
  nickname: string;
}

export interface Api {
  /** 입력 중 바로 알리기 — 쓸 수 없는 이름도 성공 답(available 거짓 + problem)이다. */
  nickname(name: string): Promise<ApiResult<NickAnswer>>;
  signup(nickname: string, password: string): Promise<ApiResult<AccountAnswer>>;
  login(nickname: string, password: string): Promise<ApiResult<AccountAnswer>>;
  logout(): Promise<ApiResult<null>>;
  deleteAccount(password: string): Promise<ApiResult<null>>;
  /** account = 그 판의 계정 번호(ACCOUNT_HEADER — 쿠키의 로그인과 다르면 서버가 받지 않고 account). */
  submit(s: Submission, account: number): Promise<ApiResult<SubmitAnswer>>;
  board(q: BoardQuery): Promise<ApiResult<Board>>;
  /** 내 계정(번호·닉네임)과 서버에 있는 내 기록 전부 — 랩만(로그인 전·만료면 auth). */
  myRecords(): Promise<ApiResult<MyRecordsAnswer>>;
  /**
   * 그 코스의 내 최고 + 조작 기록(반투명한 차 되살리기 — 없으면 best 없음). account = 그 사본의 계정 번호(ACCOUNT_HEADER — 쿠키의 로그인과 다르면
   * 서버가 답하지 않고 account: 다른 계정의 조작 기록이 이 사본에 섞이지 않게).
   */
  courseBest(course: BoardCourse, account: number): Promise<ApiResult<CourseBestAnswer>>;
  /**
   * 그 탭에서 고른 상대의 줄 + 조작 기록(10위 안이거나 내 바로 위가 아니면 rival 없음 — 로그인 전·만료면 auth). account는 courseBest와 같다
   * (다른 탭이 방금 다른 계정으로 로그인했으면 그 계정의 「바로 위」로 받지 않게).
   */
  rival(q: RivalQuery, account: number): Promise<ApiResult<RivalAnswer>>;
  /** 레이스 판 하나 — 같은 판 번호를 다시 보내도 성공(서버가 한 번만 센다). account는 submit과 같다. */
  race(r: RaceResult, account: number): Promise<ApiResult<null>>;
  /** 그 코드의 방(로그인 없이) — 없거나 끝난 방이면 room 없음. */
  room(code: string): Promise<ApiResult<RoomAnswer>>;
  /** 방 만들기 · 코드로 들어가기의 입장권(없는 방이면 ticket 없음 — 로그인 전·만료면 auth). account는 submit과 같다(다른 탭의 계정으로 방에 서지 않게). */
  enterRoom(want: RoomRequest, account: number): Promise<ApiResult<RoomEntryAnswer>>;
}

/** 한 요청의 제한 시간(몸통을 다 읽을 때까지). 매달린 요청이 결과 판을 '확인 중'에 묶어 두지 않게 — 넘기면 끊고 offline. */
export const REQUEST_TIMEOUT_MS = 15_000;

/**
 * 서버 오류 코드 → 실패 종류(server/http/handlers.ts · types.ts의 ApiErrorCode 주석). 5xx·429는 코드보다 상태가 먼저다(failure).
 * 서버에 코드가 늘면 타입 검사가 여기를 가리킨다.
 */
const FAILURE_OF: Readonly<Record<ApiErrorCode, ApiFailure>> = {
  // 화면이 그대로 다루는 것
  auth: 'auth', // 401
  nick: 'nick', // 400 가입 — detail = NickProblem
  password: 'password', // 400 가입 — detail = PasswordProblem
  taken: 'taken', // 409 가입
  version: 'version', // 409 기록 — 새 버전
  account: 'account', // 409 기록·레이스 판 — 판의 계정 번호가 로그인과 다름
  limited: 'limited', // 429
  // 확인되지 않은 기록(설계 2-5): 칸 · 풀기 · 조작 기록 검사(LogProblem — src/sim/race/inputLogCheck.ts)는 400, 결승 전에 끝남 · 결승 뒤로 이어짐은 422
  rejected: 'rejected',
  cell: 'rejected',
  decode: 'rejected',
  ticks: 'rejected',
  empty: 'rejected',
  order: 'rejected',
  mode: 'rejected',
  value: 'rejected',
  repeat: 'rejected',
  recover: 'rejected',
  // 사람이 고칠 수 없는 것: 우리 쪽 버그(몸통·주소 조건·방법·형식·크기) · 배포 설정(출처) · 서버 오류 — 화면은 「다음에 다시」
  body: 'server',
  query: 'server',
  method: 'server',
  type: 'server',
  size: 'server',
  origin: 'server',
  server: 'server',
  room: 'server', // 503 — 친구 방을 꺼 두었거나 설정이 틀림
};

const isCode = (code: string | undefined): code is ApiErrorCode => code !== undefined && Object.hasOwn(FAILURE_OF, code);

/** 우리 쪽 버그인 4xx(몸통·주소 조건·방법·형식·크기) — 같은 요청은 다시 보내도 같다. 출처(배포 설정)·서버 오류는 고치면 되니 넣지 않는다. */
const PERMANENT: readonly string[] = ['body', 'query', 'method', 'type', 'size'] satisfies ApiErrorCode[];

/** 다시 보내도 결코 성공하지 않는 실패(server + 위의 코드) — 레이스 판 대기열은 이런 판을 버리고 다음으로 간다. */
export const isPermanent = (r: ApiResult<unknown>): boolean => !r.ok && r.error === 'server' && PERMANENT.includes(r.detail ?? '');

type Method = 'GET' | 'POST' | 'DELETE';

/**
 * 기본 fetchFn은 부를 때마다 전역 fetch를 찾는다(나중에 바뀐 fetch도 쓰고, window.fetch가 다른 this로 불려 'Illegal invocation'이
 * 나는 일이 없다). timeoutMs는 요청마다의 제한 시간(시험에서 짧게).
 */
export function httpApi(base = '/api', fetchFn: typeof fetch = (...a) => fetch(...a), timeoutMs = REQUEST_TIMEOUT_MS): Api {
  /** 한 번 부르고 답을 ApiResult로 접는다. 성공 값은 서버 답 그대로(모양은 우리 서버가 지킨다 — 객체인지만 본다). */
  async function request<T>(method: Method, path: string, opts: { query?: Record<string, string>; body?: unknown; account?: number } = {}): Promise<ApiResult<T>> {
    const ctrl = new AbortController();
    // 요청 만들기는 try 밖에서 — 여기서 던지면 우리 쪽 버그다(offline으로 감추지 않는다)
    const init: RequestInit = { method, credentials: 'same-origin', signal: ctrl.signal };
    // 서버도 no-store를 주지만, 브라우저의 휴리스틱 캐시가 옛 순위·로그인을 보여 주지 않게 GET에도 못 박는다
    if (method === 'GET') init.cache = 'no-store';
    // 그 판·사본의 계정 번호(판 올리기 · 조작 기록 받기 — 쿠키의 로그인과 다르면 서버가 account로 답한다)
    const sent: Record<string, string> = opts.account === undefined ? {} : { [ACCOUNT_HEADER]: String(opts.account) };
    if (opts.body !== undefined) {
      sent['content-type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    if (Object.keys(sent).length > 0) init.headers = sent;
    const url = `${base}/${path}${opts.query ? `?${new URLSearchParams(opts.query)}` : ''}`;
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let status: number;
    let headers: Headers;
    let text: string;
    try {
      const res = await fetchFn(url, init);
      status = res.status;
      headers = res.headers;
      // 몸통까지 제한 시간 안에 — 머리글만 오고 몸통이 멈춰도 끊긴다
      text = await res.text();
    } catch {
      return { ok: false, error: 'offline' };
    } finally {
      clearTimeout(timer);
    }
    return answer<T>(status, headers, text);
  }

  return {
    nickname: (name) => request('GET', 'nickname', { query: { name } }),
    signup: (nickname, password) => request('POST', 'signup', { body: { nickname, password } }),
    login: (nickname, password) => request('POST', 'login', { body: { nickname, password } }),
    // 서버는 로그아웃 몸통을 읽지 않는다
    logout: () => nothing(request('POST', 'logout')),
    deleteAccount: (password) => nothing(request('DELETE', 'me', { body: { password } })),
    submit: (s, account) => request('POST', 'records', { body: s, account }),
    board: (q) => request('GET', 'board', { query: boardQuery(q) }),
    myRecords: () => request('GET', 'records'),
    courseBest: ({ trackId, surface }, account) => request('GET', 'records', { query: { track: trackId, surface }, account }),
    rival: ({ nickname, ...q }, account) => request('GET', 'board', { query: { ...boardQuery(q), rival: nickname }, account }),
    race: (r, account) => nothing(request('POST', 'race', { body: r, account })),
    room: (code) => request('GET', 'room', { query: { code } }),
    enterRoom: (want, account) => request('POST', 'room', { body: want, account }),
  };
}

/** 순위표 주소 조건(랭킹 · 상대 받기) — 등급이 없으면(전체 탭) class를 보내지 않는다. */
const boardQuery = ({ trackId, surface, carClass }: BoardQuery): Record<string, string> => ({
  track: trackId,
  surface,
  ...(carClass === undefined ? {} : { class: carClass }),
});

/** 성공 몸통(`{ ok: true }`)은 버리고 null로. */
async function nothing(p: Promise<ApiResult<unknown>>): Promise<ApiResult<null>> {
  const r = await p;
  return r.ok ? { ok: true, value: null } : r;
}

/**
 * 받은 답 → ApiResult(던지지 않는다). 2xx는 몸통이 JSON 객체여야 성공이다 — 아니면(배포 앞단의 HTML 등) server.
 * 오류는 몸통의 `{ error, detail? }`(서버 ApiError)를 읽어 FAILURE_OF로 접는다. 상태만으로 정하는 것은 429(한도)와 5xx(서버 오류)뿐이고,
 * 나머지는 우리 서버가 코드로 말한 것만 믿는다 — 몸통이 그 꼴이 아니면(Vercel 404·게이트웨이 오류 페이지·배포 보호의 401 HTML) server
 * (앞단의 401을 로그인 풀림으로 읽어 계정을 지우지 않게).
 */
function answer<T>(status: number, headers: Headers, text: string): ApiResult<T> {
  const body = parseJson(text);
  if (status >= 200 && status < 300) return isRecord(body) ? { ok: true, value: body as T } : { ok: false, error: 'server', detail: `http ${status}` };
  const code = isRecord(body) && typeof body.error === 'string' ? body.error : undefined;
  const detail = isRecord(body) && typeof body.detail === 'string' ? body.detail : undefined;
  return failure(status, code, detail, headers);
}

function failure(status: number, code: string | undefined, detail: string | undefined, headers: Headers): Extract<ApiResult<never>, { ok: false }> {
  // 429는 몸통과 상관없이 한도(앞단 방화벽의 429도 「잠시 뒤 다시」), 5xx는 늘 서버 오류
  const error: ApiFailure = status === 429 ? 'limited' : status >= 500 || !isCode(code) ? 'server' : FAILURE_OF[code];
  if (error === 'limited') {
    const sec = retryAfterSec(headers);
    return sec === undefined ? { ok: false, error } : { ok: false, error, retryAfterSec: sec };
  }
  if (error === 'server') return { ok: false, error, detail: code ?? `http ${status}` };
  // 400의 검사 까닭(cell·decode·LogProblem)은 코드가 곧 까닭이다. 422 rejected는 detail('unfinished' · 'overrun')이 까닭
  const why = error === 'rejected' && code !== 'rejected' ? code : detail;
  return why === undefined ? { ok: false, error } : { ok: false, error, detail: why };
}

/** Retry-After의 정수 초(우리 서버는 늘 초로 준다 — HTTP 날짜·소수·음수는 버린다). */
function retryAfterSec(headers: Headers): number | undefined {
  const v = headers.get('retry-after')?.trim();
  return v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined;
}
