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
 * 상대 실력의 폭(목표 속도 배수, 1 = 그 차의 한계). 사람 흉내 운전자 여섯 솜씨로 64판씩 돌려 정했다.
 * 맨 앞 0.89: 아주 잘하는 사람이 세 판에 한 번쯤 이긴다. 예전(모두 0.82~0.92)의 1등과 같은 때에 들어온다 — 이제 앞 칸에서 출발하고 앞차에 덜 막힌다.
 * 맨 뒤 0.65: 서툰 사람이 두 판에 한 번쯤 꼴찌를 한다(사용자 결정 2026-12-30). 예전에는 거의 늘, 0.55로 넓혔을 때는 열여섯 판에 한 번이었다.
 */
export const RIVAL_PACE = { fastest: 0.89, slowest: 0.65 } as const;
/**
 * 실력도 판마다 조금씩 다르고(±), 출발 순서도 실력과 이만큼 어긋난다(±). 벌어진 폭에 견준 비율이다:
 * 폭만 좁히고 이것을 그대로 두면 느린 차가 앞 칸에 서서 뒤를 막는다.
 */
const PACE_JITTER = 0.03, GRID_NOISE = 0.35;

/**
 * 상대 n대의 실력(앞 칸부터). 가장 빠른 상대부터 가장 느린 상대까지 고르게 벌리되(몇 대든 앞과 뒤가 있다) 앞쪽을 조금 더 촘촘히 둔다.
 * 예선 순서처럼 앞 칸일수록 대체로 빠르다: 뒤섞으면 느린 차가 앞을 막아 빠른 상대까지 한 판에 10초 늦고, 서로 세 배 자주 부딪혔다.
 * 한 대뿐이면 가장 빠른 상대다.
 */
export function rivalPaces(n: number, rng: Rng): number[] {
  const { fastest, slowest } = RIVAL_PACE, spread = fastest - slowest, jitter = spread * PACE_JITTER, noise = spread * GRID_NOISE;
  return Array.from({ length: n }, (_, k) => {
    const u = n > 1 ? k / (n - 1) : 0;
    const pace = lerp(fastest - jitter, slowest + jitter, u * (0.6 + 0.4 * u)) + rng.range(-jitter, jitter);
    return { pace, order: pace + rng.range(-noise, noise) };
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
