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

  it('미리보기: loading이면 「내 기록」을 받는 중(계정 기록 시안 — 로그인 기억이 있어 서버에 묻는 동안)', () => {
    expect(sessionFromPreview({ loading: true }, true)).toBe('loading');
    expect(sessionFromPreview({ loading: true, session: { nickname: 'a' } }, true)).toBe('loading');
    expect(sessionFromPreview({ loading: true }, false)).toBeUndefined();
    expect(sessionFromPreview({ loading: 'yes' }, true)).toBeUndefined();
  });

  it('미리보기: 랩은 트랙 id → ms 숫자만, label이 있으면 함께', () => {
    expect(sessionFromPreview({ session: { nickname: ' GT_레이서 ' }, laps: { coast: 68_412, city: 64_905 }, label: '미리보기 예시' }, true)).toEqual({
      nickname: 'GT_레이서',
      laps: { coast: 68_412, city: 64_905 },
      label: '미리보기 예시',
    });
    // 글로 된 랩, 모르는 트랙, session 안의 laps는 받지 않는다(READY 약속: detail.laps의 ms만).
    expect(sessionFromPreview({ session: { nickname: 'a', laps: { city: 59_500 } }, laps: { coast: '1:08.4', proving: 1000 } }, true)).toEqual({
      nickname: 'a',
      laps: {},
    });
  });

  it('랩 값: 0 이하·한 시간 이상·숫자 아닌 값은 버린다', () => {
    expect(parseLap(0)).toBeNull();
    expect(parseLap(-1)).toBeNull();
    expect(parseLap(LAP_MAX_MS)).toBeNull();
    expect(parseLap(NaN)).toBeNull();
    expect(parseLap('1:08.4')).toBeNull();
    expect(parseLap(68_400.4)).toBe(68_400);
    expect(parseLap(LAP_MAX_MS - 1)).toBe(LAP_MAX_MS - 1);
  });

  it('닉네임은 16글자(코드 포인트)까지, 이모지를 반쪽으로 자르지 않는다. 아바타는 첫 글자(영문 대문자)', () => {
    expect(cleanNickname('가'.repeat(30))).toHaveLength(16);
    expect([...cleanNickname('😀'.repeat(20))!]).toHaveLength(16);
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
        k === 'apex-overdrive:save' ? JSON.stringify({ version: 3, records: { coast: { bestLapMs: 3_600_000 }, city: { bestLapMs: 70_001 } } }) : null,
    };
    expect(readBestLap(storage)).toMatchObject({ track: 'city', ms: 70_001 });
  });
});
