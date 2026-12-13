import { describe, expect, it } from 'vitest';
import { bugEndpoint, checkBug, tallyEmbedUrl, tallyFormId } from './info';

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

describe('Tally 양식', () => {
  it('ID는 영문·숫자 3~20자만 받는다', () => {
    expect(tallyFormId(' mOe1aB ')).toBe('mOe1aB');
    expect(tallyFormId(undefined)).toBe('');
    expect(tallyFormId('ab')).toBe('');
    expect(tallyFormId('a'.repeat(21))).toBe('');
    expect(tallyFormId('https://tally.so/r/mOe1aB')).toBe('');
    expect(tallyFormId('mOe1aB?x=1')).toBe('');
  });

  it('끼울 주소에 옵션과 숨은 칸 ua·screen을 붙인다', () => {
    const url = new URL(tallyEmbedUrl('mOe1aB', { ua: 'Mozilla/5.0 (X&Y=1)', screen: '1440x900' }));
    expect(url.origin + url.pathname).toBe('https://tally.so/embed/mOe1aB');
    for (const k of ['alignLeft', 'hideTitle', 'transparentBackground', 'dynamicHeight']) {
      expect(url.searchParams.get(k)).toBe('1');
    }
    expect(url.searchParams.get('ua')).toBe('Mozilla/5.0 (X&Y=1)');
    expect(url.searchParams.get('screen')).toBe('1440x900');
  });

  it('ua는 300자에서 자른다', () => {
    const url = new URL(tallyEmbedUrl('abc', { ua: 'x'.repeat(500), screen: '1x1' }));
    expect(url.searchParams.get('ua')).toHaveLength(300);
  });
});
