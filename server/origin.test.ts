import { describe, expect, it } from 'vitest';
import { publicOrigin } from './origin';

/** 브라우저가 보는 공개 출처(앞단 프록시를 거치면 함수가 받는 주소가 http·내부 호스트일 수 있다). */

const req = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });

describe('publicOrigin', () => {
  it('앞단이 붙인 x-forwarded-proto · x-forwarded-host를 먼저 본다', () => {
    expect(publicOrigin(req('http://internal:3000/api/signup', { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'all-out-gt.vercel.app' }))).toBe(
      'https://all-out-gt.vercel.app',
    );
  });

  it('여러 값이면 첫 값(앞뒤 공백 무시), 대소문자·기본 포트는 정리한다', () => {
    expect(
      publicOrigin(req('http://internal/api/me', { 'x-forwarded-proto': ' HTTPS , http', 'x-forwarded-host': 'All-Out-GT.vercel.app:443, internal' })),
    ).toBe('https://all-out-gt.vercel.app');
  });

  it('x-forwarded-host가 없으면 host 머리글, 그것도 없으면 요청 주소의 호스트', () => {
    expect(publicOrigin(req('http://internal/api/me', { 'x-forwarded-proto': 'https', host: 'all-out-gt.vercel.app' }))).toBe('https://all-out-gt.vercel.app');
    expect(publicOrigin(req('http://localhost:5173/api/me', { 'x-forwarded-proto': 'https' }))).toBe('https://localhost:5173');
  });

  it('머리글이 없으면 요청 주소 그대로(개발 서버)', () => {
    expect(publicOrigin(req('http://localhost:5173/api/me'))).toBe('http://localhost:5173');
    expect(publicOrigin(req('https://all-out-gt.vercel.app/api/me'))).toBe('https://all-out-gt.vercel.app');
  });

  it('http·https가 아닌 x-forwarded-proto는 무시한다', () => {
    expect(publicOrigin(req('http://localhost:5173/api/me', { 'x-forwarded-proto': 'ftp' }))).toBe('http://localhost:5173');
  });

  it('호스트 값이 주소가 될 수 없으면 요청 주소 그대로', () => {
    expect(publicOrigin(req('http://localhost:5173/api/me', { 'x-forwarded-host': 'a b' }))).toBe('http://localhost:5173');
  });
});
