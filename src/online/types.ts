import type { Surface } from '../data/challenge';
import type { TimeOfDay, Weather } from '../data/conditions';
import type { LogProblem } from '../sim/race/inputLogCheck';
import type { NickProblem } from './nickname';
import type { AssistLevel } from '../sim/vehicle/assistLevels';

/**
 * 서버 답의 모양(브라우저와 서버가 같이 쓴다 — 서버는 이 파일을 가져다 쓰고, src는 server/를 가져오지 않는다).
 * 순위는 모두 지금 SIM_VERSION의 코스(트랙 × 노면) 순위표에서, 선수마다 가장 빠른 한 줄로 센다(설계 3-4).
 */

/**
 * 판을 올리는 요청(POST /api/records · /api/race)과 조작 기록 받기(코스 최고 GET /api/records?track=&surface= · 상대 GET /api/board?rival=),
 * 방 입장권 받기(POST /api/room)에
 * 브라우저가 싣는 머리글: 그 판·사본의 계정 번호. 서버는 쿠키의 로그인과 다르면 409 account로 답하지 않는다 — 같은 브라우저 프로필의 다른 탭이
 * 방금 다른 계정으로 로그인해 쿠키가 바뀌었는데 이 탭이 아직 모르는 사이(보통 몇 ms), 이 탭의 판이 그 계정으로 가거나 그 계정의 조작 기록이
 * 이 사본에 섞이지 않게. 없으면 서버는 보지 않는다(게임은 늘 싣는다).
 */
export const ACCOUNT_HEADER = 'x-aog-account';

/** 순위표 한 줄(설계 2-3). */
export interface BoardRow {
  rank: number;
  nickname: string;
  /** 서버가 다시 달린 랩(ms, 배정밀도 그대로). */
  lapMs: number;
  carId: string;
  assists: AssistLevel;
  /** 요청한 선수(로그인)의 줄인가. */
  me: boolean;
}

/** GET /api/board — 상위 10명 + 내 줄(+ 내 바로 위) + 전체 인원(등급 탭이면 그 등급 안에서). */
export interface Board {
  top: BoardRow[];
  /** 로그인했고 기록이 있으면 늘 둔다(10위 안이면 top의 같은 줄과 같다). */
  me?: BoardRow;
  /** 내 바로 위 줄(상대로 고를 수 있다) — 내 순위가 12 이상일 때만(11위면 바로 위가 top 안이다). */
  above?: BoardRow;
  total: number;
}

/** 상대 한 줄: 순위표 줄(그 탭의 순위)과 그 기록의 조작 기록(base64 — 브라우저가 다시 달려 반투명한 차를 되살린다). */
export interface RivalRow extends Omit<BoardRow, 'me'> {
  inputs: string;
}

/**
 * GET /api/board?track=&surface=&class=&rival=<닉네임> — 로그인해야 한다. 그 탭 순위에서 10위 안이거나 내 바로 위인 그 닉네임의 줄(지금 물리 버전).
 * 범위 밖이거나 그 탭에 그 닉네임의 줄이 없으면 rival 없음.
 */
export interface RivalAnswer {
  rival?: RivalRow;
}

/** POST /api/records — 올린 뒤 그 코스의 랭킹(등급 무관)에서 내 순위. */
export interface SubmitAnswer {
  /** 서버가 다시 달린 랩(브라우저 랩과 다르면 이 값을 쓴다 — 설계 2-2). */
  lapMs: number;
  /** 이 차로 낸 내 최고가 바뀌었는가(같거나 느리면 거짓 — 순위표는 그대로). */
  improved: boolean;
  rank: number;
  /** 올리기 전 순위(같은 랭킹 — 이 코스에 기록이 처음이면 없다: 「12위」 + NEW, 설계 2-0). */
  prevRank?: number;
  total: number;
}

/** 가입·로그인(POST /api/signup · /api/login)의 답: 계정 번호(사본 키)와 닉네임. */
export interface AccountAnswer {
  /** players.id — 닉네임은 계정을 지우면 남이 다시 쓸 수 있어 사본 키는 이 번호로 짓는다. */
  id: number;
  /** 보이는 꼴(NFC · 앞뒤 공백 제거 — 로그인은 가입 때 친 그대로). */
  nickname: string;
}

/**
 * 내 기록 도전 한 줄(코스 × 차) — 랩만(옛 물리 버전 줄은 「업데이트 전 기록」). 조작 기록은 싣지 않는다: 다 찬 계정이면 「내 기록」이 약 880KB가 되던 것
 * (DB 송신 — Neon 무료 한 달 5GB)을 약 21KB로. 반투명한 차를 되살릴 조작 기록은 코스마다 필요할 때 따로 받는다(CourseBestAnswer).
 */
export interface MyChallengeRow {
  sim: number;
  trackId: string;
  surface: Surface;
  carId: string;
  assists: AssistLevel;
  lapMs: number;
  /** 올린 시각(ISO). */
  date: string;
}

/** 코스 하나에서 내 지금 물리 버전 기록 중 가장 빠른 줄과 그 조작 기록(base64). */
export interface CourseBest extends MyChallengeRow {
  inputs: string;
}

/**
 * GET /api/records?track=&surface= — 그 코스(트랙 × 노면)의 내 최고(CourseBest — 다른 PC에서 받은 칸 최고의 반투명한 차를 되살릴 때 PC마다
 * 칸 하나씩 한 번). 그 코스에 내 지금 물리 버전 기록이 없으면 best 없음.
 */
export interface CourseBestAnswer {
  best?: CourseBest;
}

/** 레이스 트랙 하나의 내 기록: 최고 랩 판(완주한 판이 없으면 없음 — 기록 화면의 차·시간대·날씨·날짜 칸)과 판 수·우승·거리. */
export interface RaceTrackRow {
  trackId: string;
  best?: { lapMs: number; carId: string; timeOfDay: TimeOfDay; weather: Weather; date: string };
  races: number;
  wins: number;
  distanceKm: number;
}

/** GET /api/records: 내 계정·기록 도전 줄 전부(랩만)·레이스 트랙별 줄. 통산은 트랙 줄을 더해 브라우저가 낸다. */
export interface MyRecordsAnswer {
  id: number;
  nickname: string;
  challenge: MyChallengeRow[];
  race: RaceTrackRow[];
}

/** POST /api/race 몸통(판 하나 — 검사는 raceResult.ts). id = 브라우저가 지은 UUID — 같은 id는 서버가 한 번만 센다. */
export interface RaceResult {
  id: string;
  trackId: string;
  carId: string;
  timeOfDay: TimeOfDay;
  weather: Weather;
  /** 이 판의 최고 랩(ms) — 완주 못 했으면 null. */
  bestLapMs: number | null;
  won: boolean;
  distanceKm: number;
}

/**
 * GET /api/nickname?name= — 입력 중 바로 알리기(설계 2-0). 쓸 수 없어도 200으로 답한다(한도에 걸리면 429).
 * problem: 규칙 위반이면 첫 문제(NickProblem — 브라우저도 같은 규칙을 먼저 보니 보통은 taken만 온다), 이미 있는 이름이면 taken.
 */
export interface NickAnswer {
  available: boolean;
  problem?: NickProblem | 'taken';
}

/**
 * GET /api/room?code= — 그 코드의 방(로그인 없이 — 계정을 만들기 전에 끝난 방인지 안다). host는 방을 만든 사람의 닉네임. 없거나 끝난 방이면 room 없음.
 */
export interface RoomAnswer {
  room?: { host: string };
}

/** POST /api/room 몸통: 새 방, 또는 코드(숫자 여섯 자리 — 앞의 0을 살린 글자)로 들어가기. */
export type RoomRequest = { create: true } | { code: string };

/** 방에 들어갈 준비물. 소켓은 `${url}/ws?ticket=${ticket}`로 연다. */
export interface RoomEntry {
  code: string;
  /** 방 서버의 소켓 주소(ws(s)://…, 끝에 / 없음). */
  url: string;
  /** 60초 안에 한 번 쓰는 입장권. */
  ticket: string;
}

/** POST /api/room의 답 — 없거나 끝난 코드(만든 사람이 마지막으로 들어온 지 6시간)면 빈 답. 그보다 먼저 닫힌 방은 소켓을 열 때 방 서버가 알린다. */
export type RoomEntryAnswer = RoomEntry | { ticket?: undefined };

/** 로그아웃(POST /api/logout) · 계정 지우기(DELETE /api/me)의 답. */
export interface OkAnswer {
  ok: true;
}

/**
 * 오류 답의 `error`(상태 코드와 함께, server/http/handlers.ts):
 * - 400: body(JSON이 아니거나 모양이 틀림) · query(주소 조건) · nick(가입 — detail = NickProblem) · password(detail = PasswordProblem) ·
 *   cell · decode · LogProblem(조작 기록 검사 — 확인되지 않은 기록, 설계 2-5)
 * - 401 auth(로그인 필요·틀림 — 계정 지우기에서 비밀번호만 틀리면 detail 'password') · 403 origin · 405 method · 409 taken(가입) · 409 version(새 버전 — 기록의 물리, 가입 규칙이 바뀐 것을 모르는 옛 탭) ·
 *   409 account(판의 계정 번호 ACCOUNT_HEADER가 쿠키의 로그인과 다름)
 * - 413 size · 415 type · 422 rejected(detail 'unfinished' — 다시 달려도 결승 전에 끝남 · 'overrun' — 결승 뒤로 기록이 이어짐) · 429 limited(Retry-After 초) · 500 server ·
 *   503 room(지금은 친구 방을 쓸 수 없음 — 껐거나 설정이 틀림)
 */
export type ApiErrorCode =
  | 'body'
  | 'query'
  | 'nick'
  | 'password'
  | 'cell'
  | 'decode'
  | LogProblem
  | 'auth'
  | 'origin'
  | 'method'
  | 'taken'
  | 'version'
  | 'account'
  | 'size'
  | 'type'
  | 'rejected'
  | 'limited'
  | 'server'
  | 'room';

export interface ApiError {
  error: ApiErrorCode;
  detail?: string;
}

/**
 * 결과 판의 순위 줄 상태(설계 2-2 · 2-5 — 브라우저 쪽만 쓴다: 올리기(uploader.ts)가 내고 결과 판(ui/hud)·게임(app)이 받는다). 화면 문구는 5단계.
 * - pending: 보내고 답을 기다림 · rank: 올렸다(그 코스 랭킹(등급 무관)의 순위 — 이 코스에 처음이면 prevRank 없음. lapMs는 서버가 다시 달린 랩:
 *   브라우저 랩과 다르면 화면은 이 값을 쓴다 — 설계 2-2)
 * - failed: 인터넷·서버·한도·로그인 풀림 — 올릴 차례로 남아 다음에 다시(로그인 풀림이면 그 계정으로 다시 로그인한 뒤) · version: 새 버전(새로 고침)
 *   · rejected: 확인되지 않은 기록
 * 로그인 전 상태는 없다: 기록 도전은 로그인해야 달린다(로그인 문 — 손님 자동 주행의 메모리 사본은 올릴 판이 없어 순위 줄이 없다).
 */
export type RankState =
  | { kind: 'pending' }
  | { kind: 'rank'; rank: number; prevRank?: number; total: number; lapMs: number }
  | { kind: 'failed' }
  | { kind: 'version' }
  | { kind: 'rejected' };
