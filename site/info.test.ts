import { describe, expect, it } from 'vitest';
import { bugEndpoint, checkBug } from './info';

describe('버그 제보 확인', () => {
  const ok = { message: '두 번째 코너에서 차가 벽을 뚫어요', email: '', trap: '' };

  it('정상 제보는 통과, 이메일은 비워도 된다', () => {
    expect(checkBug(ok)).toBeNull();
    expect(checkBug({ ...ok, email: 'a@b.co' })).toBeNull();
  });

  it('짧은 내용과 잘못된 이메일을 막는다', () => {
    expect(checkBug({ ...ok, message: '  버그  ' })).toMatchObject({ field: 'message' });
    expect(checkBug({ ...ok, email: 'abc' })).toMatchObject({ field: 'email' });
  });

  it('덫 칸이 차 있으면 봇으로 본다', () => {
    expect(checkBug({ ...ok, trap: 'x' })).toBe('bot');
  });
});

describe('보내는 곳 주소', () => {
  it('비어 있거나 https가 아니면 보내지 않는다', () => {
    expect(bugEndpoint(undefined)).toBe('');
    expect(bugEndpoint('')).toBe('');
    expect(bugEndpoint('http://example.com/f')).toBe('');
    expect(bugEndpoint(' https://formspree.io/f/abc ')).toBe('https://formspree.io/f/abc');
  });
});
