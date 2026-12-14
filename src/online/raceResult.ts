import { CARS } from '../data/cars';
import { TIMES_OF_DAY, WEATHERS } from '../data/conditions';
import { TRACKS } from '../data/tracks';
import type { RaceResult } from './types';

/** 한 판 최고 랩 상한(ms, 10분). 서버 표 race_results의 CHECK와 같은 값이다(server/db/schema.test.ts가 묶는다). */
export const MAX_RACE_LAP_MS = 600_000;
/** 한 판 달린 거리 상한(km) — 같은 CHECK. */
export const MAX_RACE_KM = 500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TRACK_IDS = TRACKS.map((t) => t.id);
const CAR_IDS = CARS.map((c) => c.id);

const isIn = <T>(list: readonly T[], v: unknown): v is T => list.includes(v as T);

/**
 * POST /api/race 몸통 검사: 모양·범위가 맞으면 필요한 칸만 새 객체로(여분 칸은 버린다), 아니면 undefined.
 * 범위는 NaN·무한대도 걸러 낸다(비교가 거짓).
 */
export function checkRaceResult(body: unknown): RaceResult | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const { id, trackId, carId, timeOfDay, weather, bestLapMs, won, distanceKm } = body as Record<string, unknown>;
  if (typeof id !== 'string' || !UUID.test(id)) return undefined;
  if (!isIn(TRACK_IDS, trackId) || !isIn(CAR_IDS, carId) || !isIn(TIMES_OF_DAY, timeOfDay) || !isIn(WEATHERS, weather)) return undefined;
  if (bestLapMs !== null && !(typeof bestLapMs === 'number' && bestLapMs > 0 && bestLapMs <= MAX_RACE_LAP_MS)) return undefined;
  if (typeof won !== 'boolean') return undefined;
  if (!(typeof distanceKm === 'number' && distanceKm >= 0 && distanceKm <= MAX_RACE_KM)) return undefined;
  return { id, trackId, carId, timeOfDay, weather, bestLapMs, won, distanceKm };
}
