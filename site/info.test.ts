import { describe, expect, it } from 'vitest';
import { browserLabel, bugEndpoint, checkBug } from './info';

describe('버그 제보 확인', () => {
  const ok = { message: '두 번째 코너에서 차가 벽을 뚫어요', email: '', trap: '' };

  it('정상 제보는 통과, 이메일은 비워도 된다', () => {
    expect(checkBug(ok)).toBeNull();
    expect(checkBug({ ...ok, email: 'a@b.co' })).toBeNull();
  });

  it('짧아도 받고, 빈 내용만 막는다(「로그인이 안 됨」이 막히지 않게)', () => {
    for (const message of ['로그인이 안 됨', '멈춤']) expect(checkBug({ ...ok, message }), message).toBeNull();
    expect(checkBug({ ...ok, message: '  \n ' })).toMatchObject({ field: 'message' });
  });

  it('2000자를 넘는 내용과 잘못된 이메일을 막는다', () => {
    expect(checkBug({ ...ok, message: '가'.repeat(2000) })).toBeNull();
    expect(checkBug({ ...ok, message: '가'.repeat(2001) })).toEqual({ field: 'message', text: '2,000자까지 적을 수 있습니다.' });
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

describe('첨부하는 브라우저 종류(보이는 말과 보내는 값이 같다)', () => {
  const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
  it.each([
    [WIN, 'Chrome 143 · Windows'],
    [`${WIN} Edg/143.0.0.0`, 'Edge 143 · Windows'],
    [WIN.replace('Safari/', 'Whale/4.30.291.11 Safari/'), 'Whale 4 · Windows'],
    [`${WIN} OPR/115.0.0.0`, 'Opera 115 · Windows'],
    [MAC, 'Safari 18 · macOS'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0', 'Firefox 146 · Linux'],
    [WIN.replace('Windows NT 10.0; Win64; x64', 'X11; CrOS x86_64 14541.0.0'), 'Chrome 143 · ChromeOS'],
    [WIN.replace('Windows NT 10.0; Win64; x64', 'Linux; Android 10; K').replace('Safari/', 'Mobile Safari/'), 'Chrome 143 · Android'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1', 'Safari 26 · iPhone'],
  ])('%s → %s', (ua, label) => {
    expect(browserLabel(ua)).toBe(label);
  });

  it('모르는 브라우저면 빈 말 대신 그렇다고 적는다', () => {
    expect(browserLabel('')).toBe('알 수 없음');
  });
});
