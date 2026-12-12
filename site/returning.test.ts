import { describe, expect, it } from 'vitest';
import { readReturning } from './returning';

const store = (items: Record<string, unknown>): Pick<Storage, 'getItem'> => ({
  getItem: (k) => (k in items ? (typeof items[k] === 'string' ? (items[k] as string) : JSON.stringify(items[k])) : null),
});

describe('readReturning', () => {
  it('처음 온 사람(저장 없음)은 null', () => {
    expect(readReturning(store({}))).toBeNull();
    expect(readReturning(null)).toBeNull();
  });

  it('깨진 저장은 조용히 null', () => {
    expect(readReturning(store({ 'apex-overdrive:save': '{oops' }))).toBeNull();
  });

  it('레이스 기록: 지난번 차, 서킷 순서대로 최고 랩, 레이스 수', () => {
    const r = readReturning(
      store({
        'apex-overdrive:save': {
          last: { carId: 'porsche-911-gt3-rs' },
          records: { city: { bestLapMs: 95_432 }, coast: { bestLapMs: 63_061 }, proving: { bestLapMs: 30_000 } },
          stats: { races: 4, wins: 1 },
        },
      }),
    );
    expect(r?.carId).toBe('porsche-911-gt3-rs');
    expect(r?.challenge).toEqual({ track: 'coast', ghost: false });
    expect(r?.facts).toEqual([
      ['지난번에 탄 차', 'Porsche 911 GT3 RS'],
      ['크레센트 베이 최고 기록', '1:03.061'],
      ['네오 시티 최고 기록', '1:35.432'],
      ['레이스', '4회 · 우승 1회'],
    ]);
  });

  it('기록 도전만 한 사람도 다시 온 사람으로 보고, 더 빠른 랩을 쓴다', () => {
    const r = readReturning(
      store({
        'apex-overdrive:save': { records: { coast: { bestLapMs: 64_000 } } },
        'apex-overdrive:ghosts': { version: 1, slots: { 'coast:wet': { best: { lapMs: 70_000 } }, 'coast:dry': { best: { lapMs: 62_500 } } } },
      }),
    );
    expect(r?.facts).toEqual([['크레센트 베이 최고 기록', '1:02.500']]);
    expect(r?.challenge).toEqual({ track: 'coast', ghost: true });
  });

  it('모르는 차와 음수 값은 보이지 않는다', () => {
    const r = readReturning(store({ 'apex-overdrive:save': { last: { carId: 'nope' }, stats: { races: 2, wins: -3 } } }));
    expect(r?.carId).toBeUndefined();
    expect(r?.challenge).toBeUndefined();
    expect(r?.facts).toEqual([['레이스', '2회 · 우승 0회']]);
  });

  it('기록 깨러 가기: 고스트가 남은 칸의 서킷과 날씨(젖은 노면 = 비)', () => {
    const r = readReturning(
      store({
        'apex-overdrive:save': { records: { coast: { bestLapMs: 64_000 } } },
        'apex-overdrive:ghosts': { slots: { 'city:wet': { best: { lapMs: 99_000 } } } },
      }),
    );
    expect(r?.challenge).toEqual({ track: 'city', weather: 'rain', ghost: true });
  });

  it('최고 랩이 없는 빈 고스트 칸만 있으면 처음 온 사람으로 본다', () => {
    expect(readReturning(store({ 'apex-overdrive:ghosts': { slots: { 'coast:dry': {}, 'city:wet': { best: null } } } }))).toBeNull();
  });
});
