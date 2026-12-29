import { COMMON_PASSWORDS } from './commonPasswords';
import { nickKey } from './nickname';

/**
 * 비밀번호 규칙(설계 2-1): 8~64자, 문자 종류 규칙 없음. 새로 만들 때만 아주 흔한 것과 닉네임과 같은 것을 막는다. 브라우저(입력 중 안내)와 서버(가입)가 같이 쓴다.
 * 글자 수는 NFC로 바꾼 뒤 센다 — 서버가 변환(해시)할 때도 같은 꼴(normalizePassword)을 써서 기기마다 자모를 다르게 넣어도 같은 비밀번호가 된다.
 */

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;
export type PasswordProblem = 'short' | 'long' | 'common' | 'nick';

/** 비교·변환할 꼴: NFC만(앞뒤 공백도 비밀번호의 일부라 자르지 않는다). */
export const normalizePassword = (pw: string): string => pw.normalize('NFC');

/** 길이만 본다 — 로그인과 계정 지우기도 쓴다(이미 만든 계정에는 아래의 새 규칙을 대지 않는다). */
export function checkPassword(pw: string): 'short' | 'long' | undefined {
  const n = [...normalizePassword(pw)].length;
  return n < PASSWORD_MIN ? 'short' : n > PASSWORD_MAX ? 'long' : undefined;
}

const COMMON = new Set(COMMON_PASSWORDS);
/** 글자 하나둘로만 쓰거나(11112222) 네 글자까지의 토막만 되풀이한 것(12341234). */
const repeated = (pw: string): boolean => new Set(pw).size <= 2 || /^(.{3,4})\1+$/su.test(pw);

/**
 * 새로 만드는 비밀번호(가입)의 첫 문제(없으면 undefined). 닉네임이 곧 로그인 아이디이고 랭킹에 공개되는데 비밀번호는 바꾸거나 되찾을 수 없으니,
 * 맨 먼저 시도될 것(닉네임과 같은 것 · 아주 흔한 것)은 만들 때 막는다.
 */
export function checkNewPassword(pw: string, nickname: string): PasswordProblem | undefined {
  const length = checkPassword(pw);
  if (length) return length;
  const nick = nickKey(nickname);
  if (nick !== '' && nickKey(pw) === nick) return 'nick';
  const plain = normalizePassword(pw).toLowerCase();
  return COMMON.has(plain) || repeated(plain) ? 'common' : undefined;
}
