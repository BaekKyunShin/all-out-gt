/**
 * 아주 흔한 비밀번호(가입 때만 막는다 — password.ts checkNewPassword). 비밀번호를 알아내려는 사람이 맨 먼저 넣어 보는 것들이다.
 * 직접 고른 목록이다(외부 목록을 가져오지 않는다 — bannedWords.ts와 같은 까닭). 8자보다 짧은 것은 길이 규칙이, 같은 글자나 짧은 토막을
 * 되풀이한 것(11111111 · 12341234)은 되풀이 규칙이 이미 막아 적지 않는다. 모두 소문자.
 * 한글은 완성형으로 적는다. 영문 자판으로 친 한국어(tkfkdgody = 사랑해요 · qlalfqjsgh = 비밀번호)도 흔하다.
 */
export const COMMON_PASSWORDS: readonly string[] = [
  // 숫자 차례
  '12345678', '123456789', '1234567890', '0123456789', '01234567', '87654321', '987654321', '9876543210', '0987654321',
  '123456780', '11223344', '1122334455', '12344321', '123454321', '147258369', '14725836', '159357159', '123123321', '13579246',
  // 자판을 훑은 것
  'qwertyui', 'qwertyuiop', 'asdfghjk', 'asdfghjkl', 'zxcvbnm123', '1q2w3e4r', '1q2w3e4r5t', '1q2w3e4r5t6y', '1q2w3e4r!', 'q1w2e3r4', 'q1w2e3r4t5',
  '1qaz2wsx', '1qaz2wsx3edc', 'qazwsxedc', 'zaq12wsx', '1qazxsw2', 'qweasdzxc', 'qwer1234', 'qwer1234!', 'qwer12345', '1234qwer', '12345qwert', 'asdf1234', '1234asdf',
  'zxcv1234', 'qwert123', 'qwert12345', 'qwerty12', 'qwerty123', 'qwerty1234', 'qwerty12345',
  // 글자 차례와 숫자
  'abcdefgh', 'abcdefghi', 'abcd1234', 'abcd12345', 'abc12345', 'abc123456', '1234abcd', 'a1234567', 'a12345678', 'a123456789', 'aa123456', 'aa12345678', 'a1b2c3d4', 'asd12345', 'qwe12345', 'zxc12345',
  // 낱말
  'password', 'password1', 'password12', 'password123', 'password1234', 'password!', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'iloveyou', 'iloveyou1', 'iloveyou2', 'welcome1', 'welcome123',
  'letmein1', 'sunshine', 'princess', 'football', 'baseball', 'superman', 'starwars', 'trustno1', 'whatever', 'computer', 'internet', 'samsung1', 'pokemon1', 'dragon123', 'monkey123',
  'admin123', 'admin1234', 'administrator', 'test1234', 'test12345', 'guest1234', 'user1234', 'korea1234', 'love1234',
  // 한국어(그대로 · 영문 자판으로)
  '비밀번호1234', '비밀번호123!', '사랑해요1234', 'tkfkdgo1', 'tkfkdgo1234', 'tkfkdgody', 'dkssudgktpdy', 'qlalfqjsgh', 'qlalfqjsgh1',
  // 이 게임
  'alloutgt', 'alloutgt1', 'alloutgt123', 'alloutgt.com',
];
