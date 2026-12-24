import { isChallengeTrack, TRACKS } from '../src/data/tracks';
import { buildTrack } from '../src/sim/track/track';

/**
 * 랜딩에 보이는 서킷(게임에서 고를 수 있는 것 모두, 같은 순서). 빌드와 시험에서만 쓴다 — 페이지에는 싣지 않는다(트랙 데이터가 크다).
 */
export const CIRCUITS = TRACKS.filter(isChallengeTrack);

/**
 * 트랙 카드의 길이(소수 첫째 자리 km, 예: '3.5'). 게임이 쓰는 트랙 데이터(src/data/tracks)로 빌드 때 잰다.
 * 트랙을 고치면 카드 숫자도 같이 바뀐다(HTML에 손으로 적지 않는다). 빌드가 `<!--@km:트랙-->` 자리에 넣는다(site/plugin.ts).
 */
export function trackKm(id: string): string {
  const def = CIRCUITS.find((t) => t.id === id);
  if (!def) throw new Error(`unknown track ${id}`);
  return (Math.round(buildTrack(def.layout).length / 100) / 10).toFixed(1);
}
