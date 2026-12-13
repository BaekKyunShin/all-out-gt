import { CITY_CIRCUIT } from '../src/data/tracks/city';
import { COAST_CIRCUIT } from '../src/data/tracks/coast';
import type { TrackDef } from '../src/data/tracks/types';
import { buildTrack } from '../src/sim/track/track';

/**
 * 트랙 카드의 길이(km). 게임이 쓰는 트랙 데이터(src/data/tracks)로 빌드 때 잰다.
 * 트랙을 고치면 카드 숫자도 같이 바뀐다(HTML에 손으로 적지 않는다). 빌드가 `<!--@km:트랙-->` 자리에 넣는다(site/plugin.ts).
 */
const DEFS: Record<string, TrackDef> = { coast: COAST_CIRCUIT, city: CITY_CIRCUIT };

/** 소수 첫째 자리 km(예: '3.5'). */
export function trackKm(id: string): string {
  const def = DEFS[id];
  if (!def) throw new Error(`unknown track ${id}`);
  return (Math.round(buildTrack(def.layout).length / 100) / 10).toFixed(1);
}
