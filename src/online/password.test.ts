import { describe, expect, it } from 'vitest';
import { COMMON_PASSWORDS } from './commonPasswords';
import { PASSWORD_MAX, PASSWORD_MIN, checkNewPassword, checkPassword, normalizePassword } from './password';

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

describe('새로 만드는 비밀번호(가입만) — 맨 먼저 시도될 것을 막는다', () => {
  // 닉네임이 곧 로그인 아이디이고 랭킹에 공개된다. 되찾을 수도 바꿀 수도 없어, 만들 때 막는 것이 유일한 때다.
  it('길이 규칙은 그대로 먼저 본다', () => {
    expect(checkNewPassword('1234567', '거북이')).toBe('short');
    expect(checkNewPassword('x'.repeat(65), '거북이')).toBe('long');
    expect(checkNewPassword('turtle2026', '거북이')).toBeUndefined();
  });

  it.each(['12345678', '123456789', '1234567890', '87654321', 'password', 'password1', 'qwerty123', 'qwertyui', 'asdfghjkl', '1q2w3e4r', '1q2w3e4r5t', 'qwer1234', 'asdf1234', 'abcd1234', 'abcdefgh', 'iloveyou', 'a1234567', 'q1w2e3r4', 'alloutgt'])(
    '아주 흔하다: %s',
    (pw) => {
      expect(checkNewPassword(pw, '거북이')).toBe('common');
    },
  );

  it('같은 글자나 짧은 토막을 되풀이한 것도 흔하다', () => {
    for (const pw of ['11111111', 'aaaaaaaa', '        ', '12121212', '11112222', '12341234', 'qwerqwer', 'abcabcabc', '가나가나가나가나']) expect(checkNewPassword(pw, '거북이'), pw).toBe('common');
  });

  it('대소문자와 풀어 쓴 자모는 같은 것으로 본다', () => {
    expect(checkNewPassword('PassWord1', '거북이')).toBe('common');
    expect(checkNewPassword('비밀번호1234'.normalize('NFD'), '거북이')).toBe('common');
  });

  it('흔한 것을 품었을 뿐인 긴 비밀번호는 받는다(막는 것은 그대로일 때만)', () => {
    for (const pw of ['password-of-turtle', '12345678-turtle', 'my1q2w3e4r', 'qwer1234!거북', 'e2e-pass-1234', '비밀번호-12345']) expect(checkNewPassword(pw, '거북이'), pw).toBeUndefined();
  });

  it('닉네임과 같으면 안 된다 — 대소문자나 닮은 글자(l·1, 0·O)만 달라도, 앞뒤에 빈칸이 있어도', () => {
    for (const pw of ['SpeedKim77', 'speedkim77', ' SpeedKim77 ']) expect(checkNewPassword(pw, 'SpeedKim77'), pw).toBe('nick');
    expect(checkNewPassword('b0bby1o0', 'BobbyLoo')).toBe('nick');
    expect(checkNewPassword('SpeedKim77!', 'SpeedKim77')).toBeUndefined();
    // 닉네임 칸이 아직 비었으면 견주지 않는다
    expect(checkNewPassword('turtle2026', '')).toBeUndefined();
  });

  it('로그인과 계정 지우기가 쓰는 길이 검사는 그대로다(이미 흔한 비밀번호로 만든 계정도 들어온다)', () => {
    for (const pw of ['12345678', 'password', '11111111']) expect(checkPassword(pw), pw).toBeUndefined();
  });

  it('목록은 되풀이 규칙이 잡지 못하는 것만, 모두 소문자로 8자 이상이고 겹치지 않는다', () => {
    expect(new Set(COMMON_PASSWORDS).size).toBe(COMMON_PASSWORDS.length);
    expect(COMMON_PASSWORDS.length).toBeGreaterThan(80);
    for (const pw of COMMON_PASSWORDS) {
      expect(pw).toBe(normalizePassword(pw).toLowerCase());
      expect([...pw].length, pw).toBeGreaterThanOrEqual(PASSWORD_MIN);
      expect(pw, '되풀이 규칙이 이미 잡는다').not.toMatch(/^(.{1,4})\1+$/u);
      expect(new Set(pw).size, '글자 하나둘로만 쓴 것은 규칙이 이미 잡는다').toBeGreaterThan(2);
    }
  });
});
