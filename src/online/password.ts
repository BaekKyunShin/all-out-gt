/**
 * 비밀번호 길이 규칙(설계 2-1): 8~64자, 문자 종류 규칙 없음. 브라우저(입력 중 안내)와 서버(가입)가 같이 쓴다.
 * 글자 수는 NFC로 바꾼 뒤 센다 — 서버가 변환(해시)할 때도 같은 꼴(normalizePassword)을 써서 기기마다 자모를 다르게 넣어도 같은 비밀번호가 된다.
 */

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;
export type PasswordProblem = 'short' | 'long';

/** 비교·변환할 꼴: NFC만(앞뒤 공백도 비밀번호의 일부라 자르지 않는다). */
export const normalizePassword = (pw: string): string => pw.normalize('NFC');

export function checkPassword(pw: string): PasswordProblem | undefined {
  const n = [...normalizePassword(pw)].length;
  return n < PASSWORD_MIN ? 'short' : n > PASSWORD_MAX ? 'long' : undefined;
}
