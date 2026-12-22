import { describe, expect, it } from 'vitest';
import { readInvite } from './invite';

const LINK = 'https://all-out-gt.vercel.app/?room=';

describe('readInvite', () => {
  it('코드는 숫자 여섯 자리다: 가운데를 띄우거나 하이픈으로 이어도 된다(앞의 0은 살린다)', () => {
    for (const text of ['482913', '482 913', '482-913', ' 482 913\n', '482\u00a0913']) expect(readInvite(text), text).toBe('482913');
    expect(readInvite('004 201')).toBe('004201');
  });

  it('붙여 넣은 초대 링크에서 코드를 꺼낸다(링크와 함께 복사한 글이 있어도)', () => {
    for (const text of [
      `${LINK}482913`, 'https://all-out-gt.vercel.app/play/?room=482913&quality=low', 'http://localhost:5173/?tod=night&room=482913#x',
      `${LINK}482%20913`, `${LINK}482+913`, `${LINK}482 913`,
      `같이 달리자! ${LINK}482913 (코드 482 913)`, `${LINK}482913\n초대 코드 482 913`, `221226 저녁 9시 ${LINK}482913`,
    ]) expect(readInvite(text), text).toBe('482913');
  });

  it('코드나 링크 뒤에 다른 글이 붙어 있어도 읽는다', () => {
    for (const tail of ['로 들어와', ' 들어와', '.', ')', ',', '\u200b', '%E2%80%8B', '-들어와', ' 3명 모임']) {
      for (const text of [`482913${tail}`, `482 913${tail}`, `${LINK}482913${tail}`]) expect(readInvite(text), text).toBe('482913');
    }
  });

  it('앞에 글이 붙은 코드는 글에 하나뿐일 때만 읽는다', () => {
    for (const text of ['코드 482913', '방 코드: 482-913 들어와', '"482 913"', '\u200b482 913', '코드 482913, 다시 482 913']) expect(readInvite(text), text).toBe('482913');
    expect(readInvite('코드 482913 아니면 000123')).toBeUndefined();
  });

  it('여섯 자리가 아니거나 전화번호 · 날짜의 한 토막이면 코드가 아니다', () => {
    for (const text of [
      '', ' ', '48291', '4829131', '코드 4829131', '482_913', `${LINK}`, `${LINK}48291`, `${LINK}4829131`,
      '010-1234-5678', '전화 010-123-4567', '482-913-1234', '문의 02-482-913', '2026-12-22', '2026-122213', 'AB-482913',
    ]) expect(readInvite(text), text).toBeUndefined();
  });
});
