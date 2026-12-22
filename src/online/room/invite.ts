import { isRoomCode } from './ticket';

/** 글 속 초대 링크의 방 코드(가운데를 띄운 것도). 뒤에 다른 글이 붙어 있어도 되지만 숫자가 더 이어지면 코드가 아니다. */
const LINK_CODE = /[?&]room=(\d{3})(?:-|\+|%20)?(\d{3})(?!\d)/;

/** 초대받은 사람이 치거나 붙여 넣은 글(「482 913」 · 초대 링크 · 링크가 든 메시지) → 방 코드. 아니면 undefined. */
export function readInvite(text: string): string | undefined {
  const link = LINK_CODE.exec(text);
  const code = link ? `${link[1]}${link[2]}` : text.replace(/[\s-]/g, '');
  return isRoomCode(code) ? code : undefined;
}
