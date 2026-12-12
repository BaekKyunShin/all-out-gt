import { describe, expect, it } from 'vitest';
import { accountBest, accountLaps, cleanNickname, getSession, initialOf, LAP_MAX_MS, parseLap, sessionFromPreview } from './auth';
import { readBestLap } from './returning';

describe('로그인 상태(화면만)', () => {
  it('서버가 없으니 처음에는 늘 로그인 전', () => {
    expect(getSession()).toBeNull();
  });

  it('미리보기가 아니면 preview:auth를 무시한다', () => {
    expect(sessionFromPreview({ session: { nickname: 'GT_레이서' } }, false)).toBeUndefined();
    expect(sessionFromPreview({ session: null }, false)).toBeUndefined();
  });

  it('미리보기: session null이면 로그아웃, 닉네임이 없거나 비면 바꾸지 않는다', () => {
    expect(sessionFromPreview({ session: null }, true)).toBeNull();
    expect(sessionFromPreview({ session: { nickname: '   ' } }, true)).toBeUndefined();
    expect(sessionFromPreview({}, true)).toBeUndefined();
    expect(sessionFromPreview('in', true)).toBeUndefined();
  });

  it('미리보기: 랩은 ms 숫자와 1:04.905 글 둘 다, detail.laps와 session.laps 어느 쪽이든', () => {
    expect(sessionFromPreview({ session: { nickname: ' GT_레이서 ' }, laps: { coast: 68_412, city: '1:04.905' } }, true)).toEqual({
      nickname: 'GT_레이서',
      laps: { coast: 68_412, city: 64_905 },
    });
    expect(sessionFromPreview({ session: { nickname: 'a', laps: { city: '59.5', proving: 1000 } } }, true)).toEqual({
      nickname: 'a',
      laps: { city: 59_500 },
    });
  });

  it('랩 값: 0 이하·한 시간 이상·숫자 아닌 값은 버린다', () => {
    expect(parseLap(0)).toBeNull();
    expect(parseLap(-1)).toBeNull();
    expect(parseLap(LAP_MAX_MS)).toBeNull();
    expect(parseLap(NaN)).toBeNull();
    expect(parseLap('빠름')).toBeNull();
    expect(parseLap('1:08.4')).toBe(68_400);
    expect(parseLap(LAP_MAX_MS - 1)).toBe(LAP_MAX_MS - 1);
  });

  it('닉네임은 24자까지, 아바타는 첫 글자(영문 대문자)', () => {
    expect(cleanNickname('가'.repeat(30))).toHaveLength(24);
    expect(cleanNickname(42)).toBeNull();
    expect(initialOf('gt_racer')).toBe('G');
    expect(initialOf('레이서')).toBe('레');
    expect(initialOf('👍🏽fast')).toBe('👍🏽');
  });

  it('계정 기록: 서킷 순서대로, 가장 빠른 랩 하나', () => {
    const s = { nickname: 'GT_레이서', laps: { city: 64_905, coast: 68_412 } };
    expect(accountLaps(s).map((l) => [l.name, l.time])).toEqual([
      ['크레센트 베이', '1:08.412'],
      ['네오 시티', '1:04.905'],
    ]);
    expect(accountBest(s)).toMatchObject({ track: 'city', time: '1:04.905' });
    expect(accountBest({ nickname: 'x', laps: {} })).toBeNull();
  });
});

describe('기록 띠: 이 브라우저의 최고 랩도 한 시간 이상은 깨진 값', () => {
  it('3_600_000ms 이상은 세지 않는다', () => {
    const storage = {
      getItem: (k: string) =>
        k === 'apex-overdrive:save' ? JSON.stringify({ records: { coast: { bestLapMs: 3_600_000 }, city: { bestLapMs: 70_001 } } }) : null,
    };
    expect(readBestLap(storage)).toMatchObject({ track: 'city', ms: 70_001 });
  });
});
