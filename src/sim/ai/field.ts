import { lerp } from '../../core/math';
import { createRng, type Rng } from '../../core/rng';
import type { Track } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { emptyInput, type CarSpec } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { AiDriver } from './driver';
import type { RacingLine } from './racingLine';
import type { AiCar } from './stepAi';

/**
 * 상대 실력의 폭(목표 속도 배수, 1 = 그 차의 한계). 예전에는 모두 0.82~0.92라, 처음 온 사람은 어느 서킷에서나 꼴찌로 처음부터 끝까지 혼자 달렸다.
 * 뒤쪽만 넓히고 맨 앞 상대의 빠르기는 그대로 두었다: 이제 앞 칸에서 출발하고 앞차에 덜 막히므로, 0.89면 예전의 1등과 같은 때에 들어온다.
 */
export const RIVAL_PACE = { fastest: 0.89, slowest: 0.55 } as const;
/** 실력도 판마다 조금씩 다르고(±), 출발 순서도 실력과 이만큼 어긋난다(±). */
const PACE_JITTER = 0.01, GRID_NOISE = 0.12;

/**
 * 상대 n대의 실력(앞 칸부터). 가장 빠른 상대부터 가장 느린 상대까지 고르게 벌리되(몇 대든 앞과 뒤가 있다) 앞쪽을 조금 더 촘촘히 둔다.
 * 예선 순서처럼 앞 칸일수록 대체로 빠르다: 뒤섞으면 느린 차가 앞을 막아 빠른 상대까지 한 판에 10초 늦고, 서로 세 배 자주 부딪혔다.
 * 한 대뿐이면 가장 빠른 상대다.
 */
export function rivalPaces(n: number, rng: Rng): number[] {
  const { fastest, slowest } = RIVAL_PACE;
  return Array.from({ length: n }, (_, k) => {
    const u = n > 1 ? k / (n - 1) : 0;
    const pace = lerp(fastest - PACE_JITTER, slowest + PACE_JITTER, u * (0.6 + 0.4 * u)) + rng.range(-PACE_JITTER, PACE_JITTER);
    return { pace, order: pace + rng.range(-GRID_NOISE, GRID_NOISE) };
  }).sort((a, b) => b.order - a.order).map(({ pace }) => pace);
}

/**
 * 출발 칸에 선 AI 차들. 실력은 판의 시드에서 나온다.
 * 혼자 하는 레이스 · 친구 방의 모든 PC(화면 없는 봇도)가 같은 이 코드로 세워야 같은 AI가 달린다.
 */
export function aiField(specs: readonly CarSpec[], slots: readonly { s: number; lateral: number }[], seed: number, gripScale: number, track: Track, line: RacingLine): AiCar[] {
  const paces = rivalPaces(specs.length, createRng(seed + 17));
  return specs.map((spec, i) => {
    const vehicle = new Vehicle(calibrate(spec)), { s, lateral } = slots[i]!;
    vehicle.placeAt(track, s, lateral);
    return { vehicle, ai: new AiDriver(track, line, vehicle, { pace: paces[i]!, seed: i, gripScale }), input: emptyInput() };
  });
}
