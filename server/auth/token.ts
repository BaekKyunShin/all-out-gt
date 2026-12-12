import { createHash, randomBytes } from 'node:crypto';

/**
 * 로그인 열쇠(설계 3-2): 무작위 32바이트(base64url 43자). 브라우저에는 스크립트가 읽을 수 없는 쿠키로만 두고,
 * DB(sessions.token_hash)에는 SHA-256 값만 둔다 — DB가 새어도 열쇠로 쓸 수 없다. 열쇠는 로그에 남기지 않는다(설계 6절).
 */

export const SESSION_COOKIE = 'aog_session';
const YEAR_SEC = 365 * 24 * 3600;
/** 쿠키는 /api에만 간다(게임 파일 요청에는 붙지 않는다). SameSite=Lax + Origin 확인으로 다른 사이트의 요청 위조를 막는다. */
const ATTRS = 'Path=/api; HttpOnly; SameSite=Lax';

export const newToken = (): string => randomBytes(32).toString('base64url');
export const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

/** 로그인 쿠키(1년 — 서버도 마지막 사용에서 1년 지나면 만료). https면 Secure(개발 서버 http에서는 빼야 브라우저가 받는다). */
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
