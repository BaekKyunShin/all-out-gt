import { describe, expect, it } from 'vitest';
import { MAX_RACE_KM, MAX_RACE_LAP_MS, checkRaceResult } from './raceResult';
import type { RaceResult } from './types';

/** 레이스 판 결과 몸통 검사(POST /api/race — 서버가 받기 전에 본다). */

const GOOD: RaceResult = {
  id: '0f8e2c1a-3b4d-4e5f-8a6b-7c8d9e0f1a2b',
  trackId: 'coast',
  carId: 'mazda-rx7',
  timeOfDay: 'sunset',
  weather: 'rain',
  bestLapMs: 83_456.25,
  won: true,
  distanceKm: 12.5,
};

describe('레이스 판 결과 검사', () => {
  it('맞는 몸통 → 같은 값의 새 객체', () => {
    const got = checkRaceResult(GOOD);
    expect(got).toEqual(GOOD);
    expect(got).not.toBe(GOOD);
  });

  it('여분 칸은 버린다', () => {
    expect(checkRaceResult({ ...GOOD, playerId: 7, finishedAt: '2026-01-01' })).toEqual(GOOD);
  });

  it('완주 못 한 판(bestLapMs null) · 거리 0 · 경계값은 받는다', () => {
    expect(checkRaceResult({ ...GOOD, bestLapMs: null, won: false, distanceKm: 0 })).toEqual({ ...GOOD, bestLapMs: null, won: false, distanceKm: 0 });
    expect(checkRaceResult({ ...GOOD, bestLapMs: MAX_RACE_LAP_MS, distanceKm: MAX_RACE_KM })).toEqual({ ...GOOD, bestLapMs: MAX_RACE_LAP_MS, distanceKm: MAX_RACE_KM });
    expect(checkRaceResult({ ...GOOD, trackId: 'proving' })?.trackId).toBe('proving');
  });

  it('상한: 랩 10분 · 거리 500km', () => {
    expect(MAX_RACE_LAP_MS).toBe(600_000);
    expect(MAX_RACE_KM).toBe(500);
  });

  it.each<[string, Record<string, unknown>]>([
    ['대문자 UUID', { id: GOOD.id.toUpperCase() }],
    ['UUID가 아님', { id: 'race-1' }],
    ['id 없음', { id: undefined }],
    ['모르는 트랙', { trackId: 'monaco' }],
    ['모르는 차', { carId: 'tesla' }],
    ['모르는 시간대', { timeOfDay: 'dawn' }],
    ['모르는 날씨', { weather: 'storm' }],
    ['랩 NaN', { bestLapMs: Number.NaN }],
    ['랩 무한대', { bestLapMs: Number.POSITIVE_INFINITY }],
    ['랩 0', { bestLapMs: 0 }],
    ['랩 음수', { bestLapMs: -1 }],
    ['랩 10분 초과', { bestLapMs: MAX_RACE_LAP_MS + 0.001 }],
    ['랩 글자', { bestLapMs: '83456' }],
    ['랩 없음(undefined)', { bestLapMs: undefined }],
    ['won 글자', { won: 'true' }],
    ['won 숫자', { won: 1 }],
    ['거리 NaN', { distanceKm: Number.NaN }],
    ['거리 음수', { distanceKm: -0.1 }],
    ['거리 500km 초과', { distanceKm: MAX_RACE_KM + 0.1 }],
    ['거리 글자', { distanceKm: '12' }],
  ])('%s → 받지 않음', (_, patch) => {
    expect(checkRaceResult({ ...GOOD, ...patch })).toBeUndefined();
  });

  it.each([null, undefined, 'race', 42, [GOOD], []])('객체가 아님(%j) → 받지 않음', (body) => {
    expect(checkRaceResult(body)).toBeUndefined();
  });
});
