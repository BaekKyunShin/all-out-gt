import { createRng } from '../../core/rng';
import type { Track } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { emptyInput, type CarSpec } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { AiDriver, rivalPace } from './driver';
import type { RacingLine } from './racingLine';
import type { AiCar } from './stepAi';

/**
 * 출발 칸에 선 AI 차들. 실력은 판의 시드에서 나온다.
 * 혼자 하는 레이스 · 친구 방의 모든 PC(화면 없는 봇도)가 같은 이 코드로 세워야 같은 AI가 달린다.
 */
export function aiField(specs: readonly CarSpec[], slots: readonly { s: number; lateral: number }[], seed: number, gripScale: number, track: Track, line: RacingLine): AiCar[] {
  const rng = createRng(seed + 17);
  return specs.map((spec, i) => {
    const vehicle = new Vehicle(calibrate(spec)), { s, lateral } = slots[i]!;
    vehicle.placeAt(track, s, lateral);
    return { vehicle, ai: new AiDriver(track, line, vehicle, { pace: rivalPace(rng.next()), seed: i, gripScale }), input: emptyInput() };
  });
}
