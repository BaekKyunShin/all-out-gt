import { describe, expect, it } from 'vitest';
import { PASSWORD_MAX, PASSWORD_MIN, checkPassword, normalizePassword } from './password';

describe('비밀번호 길이 규칙(설계 2-1: 8~64자, 문자 종류 규칙 없음)', () => {
  it('한도는 8~64자', () => {
    expect([PASSWORD_MIN, PASSWORD_MAX]).toEqual([8, 64]);
  });

  it.each([
    ['a'.repeat(7), 'short'],
    ['a'.repeat(8), undefined],
    ['a'.repeat(64), undefined],
    ['a'.repeat(65), 'long'],
    ['', 'short'],
    ['비밀번호여덟글자', undefined], // 한글 8자
    ['        ', undefined], // 공백도 글자다(앞뒤를 자르지 않는다)
    ['😀'.repeat(8), undefined], // 이모지 하나 = 한 글자
  ] as const)('%s → %s', (pw, want) => {
    expect(checkPassword(pw)).toBe(want);
  });

  it('풀어 쓴 자모는 완성형으로 센다(한글 4자를 자모 8개로 쳐도 짧다)', () => {
    const nfd = '비밀번호'.normalize('NFD');
    expect([...nfd].length).toBeGreaterThanOrEqual(8);
    expect(checkPassword(nfd)).toBe('short');
  });

  it('변환할 꼴은 NFC만 — 자모로 친 것과 완성형이 같고, 공백은 그대로', () => {
    expect(normalizePassword('비밀번호 1234'.normalize('NFD'))).toBe('비밀번호 1234');
    expect(normalizePassword(' pass word ')).toBe(' pass word ');
  });
});
