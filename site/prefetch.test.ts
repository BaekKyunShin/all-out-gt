import { describe, expect, it } from 'vitest';
import { speculationAllowed } from './prefetch';

describe('게임 페이지 미리 받기(speculation rules)는 https에서만', () => {
  it('규칙을 아는 브라우저 + https면 쓴다', () => {
    expect(speculationAllowed(true, 'https:')).toBe(true);
  });
  it('http(로컬 미리보기·개발 서버)면 쓰지 않는다 — WebKit은 http 주소의 미리 받기를 거절하며 콘솔 오류를 남긴다', () => {
    expect(speculationAllowed(true, 'http:')).toBe(false);
  });
  it('규칙을 모르는 브라우저면 쓰지 않는다', () => {
    expect(speculationAllowed(false, 'https:')).toBe(false);
  });
});
