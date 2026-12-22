import { describe, expect, it } from 'vitest';
import { readInvite } from './invite';

describe('readInvite', () => {
  it('코드는 숫자 여섯 자리다: 사이의 공백과 하이픈은 뺀다(앞의 0은 살린다)', () => {
    for (const text of ['482913', '482 913', '482-913', ' 482 913\n', '4 8 2 9 1 3', '482\u00a0913']) expect(readInvite(text), text).toBe('482913');
    expect(readInvite('004 201')).toBe('004201');
  });

  it('붙여 넣은 초대 링크에서 코드를 꺼낸다(링크와 함께 복사한 글이 있어도)', () => {
    for (const text of [
      'https://all-out-gt.vercel.app/?room=482913',
      'https://all-out-gt.vercel.app/play/?room=482913&quality=low',
      'http://localhost:5173/?tod=night&room=482913#x',
      'all-out-gt.vercel.app/?room=482%20913',
      'all-out-gt.vercel.app/?room=482+913',
      '같이 달리자! https://all-out-gt.vercel.app/?room=482913 (코드 482 913)',
      'https://all-out-gt.vercel.app/?room=482913\n초대 코드 482 913',
    ]) expect(readInvite(text), text).toBe('482913');
  });

  it('여섯 자리가 아니거나 다른 글이 섞였으면 없는 것이다', () => {
    for (const text of [
      '', ' ', '48291', '4829131', '48291a', '482_913', '코드 482913', '４８２９１３', '-482913x',
      'https://all-out-gt.vercel.app/?room=', 'https://all-out-gt.vercel.app/?room=48291', 'https://all-out-gt.vercel.app/?room=4829131',
      'https://all-out-gt.vercel.app/?bedroom=482913', 'https://all-out-gt.vercel.app/482913',
    ]) expect(readInvite(text), text).toBeUndefined();
  });
});
