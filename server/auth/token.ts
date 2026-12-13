import { createHash, randomBytes } from 'node:crypto';
import { publicOrigin } from '../origin';

/**
 * 로그인 열쇠(설계 3-2): 무작위 32바이트(base64url 43자). 브라우저에는 스크립트가 읽을 수 없는 쿠키로만 두고,
 * DB(sessions.token_hash)에는 SHA-256 값만 둔다 — DB가 새어도 열쇠로 쓸 수 없다. 열쇠는 로그에 남기지 않는다(설계 6절).
 */

export const SESSION_COOKIE = 'aog_session';
const YEAR_SEC = 365 * 24 * 3600;
/**
 * 쿠키는 /api에만 간다(게임 파일 요청에는 붙지 않는다). SameSite=Strict — 게임 페이지가 같은 출처에서 부르는 요청에만 붙고,
 * 다른 사이트에서 온 요청·링크 이동에는 붙지 않는다(API는 링크로 여는 곳이 없다). Origin 확인과 함께 요청 위조를 막는다.
 */
const ATTRS = 'Path=/api; HttpOnly; SameSite=Strict';

export const newToken = (): string => randomBytes(32).toString('base64url');
export const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

/**
 * 로그인 쿠키(1년 — 서버도 마지막 사용에서 1년 지나면 만료, 쿠키는 renewSessionCookie로 다시 줘서 마지막 사용부터 센다).
 * secure면 Secure — 정하는 것은 처리기(배포는 늘, 개발·미리보기는 https일 때만 — http에서는 빼야 브라우저가 받는다).
 */
export const sessionCookie = (token: string, secure: boolean): string =>
  `${SESSION_COOKIE}=${token}; ${ATTRS}; Max-Age=${YEAR_SEC}${secure ? '; Secure' : ''}`;

/** 로그아웃·계정 지우기: 같은 이름·경로로 Max-Age=0. */
export const clearSessionCookie = (secure: boolean): string => `${SESSION_COOKIE}=; ${ATTRS}; Max-Age=0${secure ? '; Secure' : ''}`;

/** 요청 쿠키에서 열쇠를 꺼낸다. 없거나 비었으면 undefined. */
export function readToken(req: Request): string | undefined {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
    return part.slice(eq + 1).trim() || undefined;
  }
  return undefined;
}

/** 브라우저가 https로 왔는가(개발·미리보기 쿠키의 Secure) — 앞단이 http로 넘겨도 공개 출처(x-forwarded-proto)로 본다. */
export const isHttps = (req: Request): boolean => publicOrigin(req).startsWith('https:');

/**
 * 마지막 사용 시각(sessions.last_seen)을 새로 적었을 때(하루 한 번) 같은 열쇠로 쿠키를 다시 준다 — 브라우저 쪽 1년도
 * 서버처럼 마지막 사용부터 센다(설계 3-2). 답의 Set-Cookie에 더하고(이미 있는 것은 그대로) 같은 답을 돌려준다. 요청에 열쇠가 없으면 그대로.
 */
export function renewSessionCookie(req: Request, res: Response, secure: boolean): Response {
  const token = readToken(req);
  if (token) res.headers.append('set-cookie', sessionCookie(token, secure));
  return res;
}
