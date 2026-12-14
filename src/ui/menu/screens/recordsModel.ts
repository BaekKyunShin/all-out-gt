import { CARS } from '../../../data/cars';
import { TRACKS } from '../../../data/tracks';
import type { TrackDef } from '../../../data/tracks/types';
import type { CarSpec } from '../../../sim/vehicle/types';
import { formatLapTime } from '../../hud/format';
import { TIME_LABEL, WEATHER_LABEL, formatKm, formatRecordDate, trackLengthKm, type RaceBests } from '../model';
import { selectableTracks } from './setupModel';

/**
 * 기록 화면의 순수 뷰모델: 지금 계정의 레이스 사본 → 트랙별 기록 한 장 + 통산 통계. DOM을 모른다.
 */

/** 이름표 + 값(+ 단위) 한 칸. 단위는 값보다 작게 찍는다. */
export interface Stat {
  k: string;
  v: string;
  unit?: string;
}

export interface RecordEntry {
  trackId: string;
  /** 한글 이름·영문 이름. */
  track: string;
  trackEn: string;
  /** 한 바퀴 길이("3.3 km"). */
  length: string;
  has: boolean;
  /** 최고 랩("1:23.184"). 없으면 "--:--.---". */
  time: string;
  /** 그 기록을 낸 차. 기록이 없으면 null. 지금은 없는 차면 brand가 비고 model이 id다. */
  car: { id: string; brand: string; model: string } | null;
  /** 시간대 · 날씨 · 평균 속도 · 날짜(옛 기록이면 날짜 없음). 기록이 없으면 빈 배열. */
  cells: Stat[];
}

/** 조건 칸의 이름표(기록 화면이 받는 중에 그리는 빈 칸 줄도 같은 이름표를 쓴다 — records.ts). */
export const CELL_K = { time: '시간대', weather: '날씨', speed: '평균 속도', date: '날짜' } as const;
/** 통산 칸의 이름표(받는 중의 빈 칸 줄도 같다). 승률은 레이스가 있을 때만 값으로 나온다. */
export const CAREER_K = { races: '레이스', wins: '우승', rate: '승률', distance: '주행 거리' } as const;

/** 한 바퀴 평균 속도(km/h): 길이 ÷ 랩 타임. */
export function averageSpeedKmh(lengthKm: number, lapMs: number): number {
  return lapMs > 0 ? lengthKm / (lapMs / 3_600_000) : 0;
}

/**
 * 트랙마다 한 장: 메뉴(레이스 설정)에서 고를 수 있는 트랙은 늘, 그 밖의 트랙(주소로만 여는 시험 트랙)은 기록이 있을 때만 —
 * 달릴 방법이 없는 트랙에 "달려 보세요"라고 하지 않기 위해서다.
 */
export function recordEntries(race: RaceBests | undefined, tracks: readonly TrackDef[] = TRACKS, cars: readonly CarSpec[] = CARS): RecordEntry[] {
  const selectable = new Set(selectableTracks(tracks).map((t) => t.id));
  const out: RecordEntry[] = [];
  for (const t of tracks) {
    const r = race?.best(t.id);
    if (!r && !selectable.has(t.id)) continue;
    const lengthKm = trackLengthKm(t);
    const entry: RecordEntry = {
      trackId: t.id,
      track: t.name.ko,
      trackEn: t.name.en,
      length: formatKm(lengthKm),
      has: r !== undefined,
      time: formatLapTime(r?.lapMs),
      car: null,
      cells: [],
    };
    if (r) {
      const car = cars.find((c) => c.id === r.carId);
      entry.car = { id: r.carId, brand: car?.brand ?? '', model: car?.model ?? r.carId };
      entry.cells = [
        { k: CELL_K.time, v: TIME_LABEL[r.timeOfDay] },
        { k: CELL_K.weather, v: WEATHER_LABEL[r.weather] },
        { k: CELL_K.speed, v: averageSpeedKmh(lengthKm, r.lapMs).toFixed(1), unit: 'km/h' },
      ];
      const date = formatRecordDate(r.date);
      if (date) entry.cells.push({ k: CELL_K.date, v: date });
    }
    out.push(entry);
  }
  return out;
}

const KM = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** 통산 통계: 레이스 · 우승 · (레이스가 있을 때만) 승률 · 주행 거리. 유도 값은 실제 데이터로만 만든다. */
export function careerStats(stats: { races: number; wins: number; distanceKm: number }): Stat[] {
  const out: Stat[] = [
    { k: CAREER_K.races, v: String(stats.races) },
    { k: CAREER_K.wins, v: String(stats.wins) },
  ];
  if (stats.races > 0) out.push({ k: CAREER_K.rate, v: String(Math.min(100, Math.round((stats.wins / stats.races) * 100))), unit: '%' });
  out.push({ k: CAREER_K.distance, v: KM.format(stats.distanceKm), unit: 'km' });
  return out;
}
