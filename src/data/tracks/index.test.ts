import { describe, expect, it } from 'vitest';
import { TRACKS, isChallengeTrack, trackById } from './index';

describe('트랙 목록', () => {
  it('id로 찾는다(모르는 id면 undefined)', () => {
    expect(trackById('coast')?.id).toBe('coast');
    expect(trackById('nowhere')).toBeUndefined();
  });

  it('기록 도전(과 메뉴)에서 고를 수 있는 트랙: 개발용 시험 트랙만 뺀다 — 온라인 기록 검증도 이것으로 칸을 거른다', () => {
    expect(TRACKS.filter(isChallengeTrack).map((t) => t.id)).toEqual(['coast', 'alpine', 'canyon', 'city']);
    expect(isChallengeTrack(trackById('proving')!)).toBe(false);
  });
});
