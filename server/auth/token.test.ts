import { describe, expect, it } from 'vitest';
import { clearSessionCookie, isHttps, newToken, readToken, renewSessionCookie, SESSION_COOKIE, sessionCookie, tokenHash } from './token';

/** 로그인 열쇠·쿠키(설계 3-2): 무작위 32바이트, 서버에는 SHA-256 값만, 브라우저에는 HttpOnly 쿠키로만. */

const withCookie = (cookie?: string, url = 'https://all-out-gt.vercel.app/api/me') => new Request(url, cookie === undefined ? {} : { headers: { cookie } });

describe('로그인 열쇠', () => {
  it('32바이트 base64url(43자) — 매번 다르다', () => {
    const tokens = new Set(Array.from({ length: 50 }, newToken));
    expect(tokens.size).toBe(50);
    for (const t of tokens) expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from([...tokens][0]!, 'base64url')).toHaveLength(32);
  });

  it('DB에는 SHA-256 hex(64자)만 — 같은 열쇠는 같은 값', () => {
    expect(tokenHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const t = newToken();
    expect(tokenHash(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash(t)).toBe(tokenHash(t));
    expect(tokenHash(t)).not.toBe(tokenHash(newToken()));
  });
});

describe('쿠키', () => {
  it('스크립트가 못 읽고(HttpOnly) /api에만, 같은 사이트 요청에만(Strict) 가며 1년 간다 — https일 때만 Secure', () => {
    expect(SESSION_COOKIE).toBe('aog_session');
    expect(sessionCookie('T0k_en-', true)).toBe('aog_session=T0k_en-; Path=/api; HttpOnly; SameSite=Strict; Max-Age=31536000; Secure');
    expect(sessionCookie('T0k_en-', false)).toBe('aog_session=T0k_en-; Path=/api; HttpOnly; SameSite=Strict; Max-Age=31536000');
  });

  it('지움 쿠키는 같은 경로·속성에 Max-Age=0', () => {
    expect(clearSessionCookie(true)).toBe('aog_session=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0; Secure');
    expect(clearSessionCookie(false)).toBe('aog_session=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0');
  });

  it('readToken: 여러 쿠키 사이에서 aog_session만 찾는다', () => {
    const t = newToken();
    expect(readToken(withCookie(`theme=dark; aog_session=${t}; other=1`))).toBe(t);
    expect(readToken(withCookie(`aog_session=${t}`))).toBe(t);
    expect(readToken(withCookie(`a=1;aog_session=${t};b=2`))).toBe(t);
  });

  it('readToken: 없거나 비었거나 이름만 닮으면 undefined', () => {
    expect(readToken(withCookie())).toBeUndefined();
    expect(readToken(withCookie(''))).toBeUndefined();
    expect(readToken(withCookie('aog_session='))).toBeUndefined();
    expect(readToken(withCookie('aog_session'))).toBeUndefined();
    expect(readToken(withCookie('xaog_session=abc; aog_session_old=def'))).toBeUndefined();
  });

  it('isHttps: 공개 출처가 https인가(쿠키의 Secure)', () => {
    expect(isHttps(withCookie())).toBe(true);
    expect(isHttps(withCookie(undefined, 'http://localhost:5173/api/me'))).toBe(false);
  });

  it('isHttps: 앞단이 http로 넘겨도 x-forwarded-proto가 https면 https', () => {
    expect(isHttps(new Request('http://internal:3000/api/me', { headers: { 'x-forwarded-proto': 'https' } }))).toBe(true);
    expect(isHttps(new Request('https://all-out-gt.vercel.app/api/me', { headers: { 'x-forwarded-proto': 'http' } }))).toBe(false);
  });
});

describe('쿠키 다시 주기(마지막 사용부터 1년)', () => {
  it('요청의 열쇠로 같은 쿠키를 답에 더한다(이미 있는 Set-Cookie는 그대로)', () => {
    const t = newToken();
    const res = new Response('{}', { headers: { 'set-cookie': 'other=1; Path=/' } });
    expect(renewSessionCookie(withCookie(`aog_session=${t}`), res, true)).toBe(res);
    expect(res.headers.getSetCookie()).toEqual(['other=1; Path=/', sessionCookie(t, true)]);
  });

  it('Secure는 부르는 쪽이 정한다(처리기 — 배포는 늘, 개발·미리보기는 https일 때만): 거짓이면 https 요청이어도 빼고', () => {
    const t = newToken();
    const res = renewSessionCookie(withCookie(`aog_session=${t}`), new Response('{}'), false);
    expect(res.headers.getSetCookie()).toEqual([sessionCookie(t, false)]);
  });

  it('요청에 열쇠가 없으면 답을 건드리지 않는다', () => {
    const res = renewSessionCookie(withCookie('theme=dark'), new Response('{}'), true);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});
