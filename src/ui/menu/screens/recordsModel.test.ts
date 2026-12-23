import { describe, expect, it } from 'vitest';
import { TRACKS } from '../../../data/tracks';
import type { RaceTrackRow } from '../../../online/types';
import { trackLengthKm, type RaceBests } from '../model';
import { averageSpeedKmh, careerStats, recordEntries } from './recordsModel';

type Best = NonNullable<RaceTrackRow['best']>;

const lap = (over: Partial<Best> = {}): Best => ({
  lapMs: 83184,
  carId: 'porsche-911-gt3-rs',
  timeOfDay: 'sunset',
  weather: 'rain',
  date: '2026-11-12T03:00:00.000Z',
  ...over,
});

/** 트랙별 최고 랩이 그 표대로인 레이스 사본(지금 계정). */
const race = (bests: Record<string, Best>): RaceBests => ({ best: (id) => bests[id] });

describe('recordEntries — 기록 화면의 트랙별 한 장', () => {
  it('기록이 없으면(로그인 전 — 사본 없음 포함) 메뉴에서 고를 수 있는 트랙만 빈 상태로 보여 준다', () => {
    expect(recordEntries(undefined)).toEqual(recordEntries(race({})));
    const list = recordEntries(race({}));
    expect(list.map((e) => e.trackId)).toEqual(['coast', 'alpine', 'city']);
    const coast = list[0]!;
    expect(coast.has).toBe(false);
    expect(coast.time).toBe('--:--.---');
    expect(coast.car).toBeNull();
    expect(coast.cells).toEqual([]);
    expect(coast.track).toBe('크레센트 베이 서킷');
    expect(coast.trackEn).toBe('Crescent Bay Circuit');
    expect(coast.length).toBe(`${trackLengthKm(TRACKS[0]!).toFixed(1)} km`);
  });

  it('기록이 있으면 랩 타임·차·조건·평균 속도·날짜를 채운다', () => {
    const city = recordEntries(race({ coast: lap() }))[0]!;
    expect(city.has).toBe(true);
    expect(city.time).toBe('1:23.184');
    expect(city.car).toEqual({ id: 'porsche-911-gt3-rs', brand: 'Porsche', model: '911 GT3 RS' });
    const speed = averageSpeedKmh(trackLengthKm(TRACKS[0]!), 83184);
    expect(city.cells).toEqual([
      { k: '시간대', v: '노을' },
      { k: '날씨', v: '비' },
      { k: '평균 속도', v: speed.toFixed(1), unit: 'km/h' },
      { k: '날짜', v: '2026.11.12' },
    ]);
  });

  it('메뉴에서 고를 수 없는 트랙(시험 트랙)은 기록이 있을 때만 나온다', () => {
    const list = recordEntries(race({ proving: lap({ lapMs: 61000 }) }));
    expect(list.map((e) => e.trackId)).toEqual(['coast', 'alpine', 'city', 'proving']);
    expect(list[0]!.has).toBe(false);
    expect(list.at(-1)!.time).toBe('1:01.000');
  });

  it('날짜가 없던 옛 기록은 날짜 칸을 뺀다', () => {
    expect(recordEntries(race({ coast: lap({ date: new Date(0).toISOString() }) }))[0]!.cells.map((c) => c.k)).toEqual(['시간대', '날씨', '평균 속도']);
  });

  it('지금은 없는 차로 세운 기록이면 차 id를 이름으로 쓴다', () => {
    expect(recordEntries(race({ coast: lap({ carId: 'ghost-car' }) }))[0]!.car).toEqual({ id: 'ghost-car', brand: '', model: 'ghost-car' });
  });
});

describe('averageSpeedKmh', () => {
  it('한 바퀴 길이 ÷ 랩 타임', () => {
    expect(averageSpeedKmh(3, 60_000)).toBeCloseTo(180, 6);
    expect(averageSpeedKmh(3.3, 83_184)).toBeCloseTo(142.8, 1);
  });

  it('시간이 0 이하이면 0', () => {
    expect(averageSpeedKmh(3, 0)).toBe(0);
  });
});

describe('careerStats — 통산 통계', () => {
  it('레이스가 없으면 세 칸(승률은 계산할 수 없어 뺀다)', () => {
    expect(careerStats({ races: 0, wins: 0, distanceKm: 0 })).toEqual([
      { k: '레이스', v: '0' },
      { k: '우승', v: '0' },
      { k: '주행 거리', v: '0.0', unit: 'km' },
    ]);
  });

  it('레이스가 있으면 승률을 실제 값으로 넣는다', () => {
    expect(careerStats({ races: 12, wins: 5, distanceKm: 148.24 })).toEqual([
      { k: '레이스', v: '12' },
      { k: '우승', v: '5' },
      { k: '승률', v: '42', unit: '%' },
      { k: '주행 거리', v: '148.2', unit: 'km' },
    ]);
  });

  it('큰 거리는 자릿수를 끊고, 승률은 100%를 넘지 않는다', () => {
    const cells = careerStats({ races: 2, wins: 3, distanceKm: 12345.67 });
    expect(cells.find((c) => c.k === '승률')).toEqual({ k: '승률', v: '100', unit: '%' });
    expect(cells.find((c) => c.k === '주행 거리')).toEqual({ k: '주행 거리', v: '12,345.7', unit: 'km' });
  });
});
