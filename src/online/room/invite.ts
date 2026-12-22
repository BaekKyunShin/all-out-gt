/**
 * 코드로 읽는 숫자: 여섯 자리, 가운데 한 칸은 띄우거나 이어도 된다(주소에서는 빈칸이 +나 %20이 된다).
 * 앞뒤에 숫자나 하이픈이 이어지면 전화번호나 날짜의 한 토막이다.
 */
const CODE = '(\\d{3})(?:[\\s+-]|%20)?(\\d{3})(?!-?\\d)';
/** 주소에 든 초대 코드. 랜딩이 그리기 전에도 이것으로 읽는다(site/plugin.ts가 site/index.html에 넣는다). */
export const INVITE_LINK = new RegExp(`[?&]room=\\s*${CODE}`);
const ANYWHERE = new RegExp(`(?<![\\d-])${CODE}`, 'g');

/**
 * 붙여 넣은 글이나 주소의 room 값에서 방 코드 여섯 자리를 읽는다. 없으면 undefined.
 * 메신저가 붙인 글(「482913로 들어와」)이 앞뒤에 있어도 된다. 초대 링크가 있으면 그 코드이고, 없으면 글에 코드가 하나뿐일 때만 읽는다(어느 것인지 모르면 고르지 않는다).
 */
export function readInvite(text: string): string | undefined {
  const link = INVITE_LINK.exec(text);
  const codes = new Set((link ? [link] : [...text.matchAll(ANYWHERE)]).map(([, a, b]) => `${a}${b}`));
  return codes.size === 1 ? [...codes][0] : undefined;
}
