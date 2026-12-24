import { resolveWalls, type Contact } from '../collision/collision';
import { slipstreamFactor } from '../race/slipstream';
import { SIM_STEP } from '../step';
import type { Track } from '../track/track';
import { FULL_ASSISTS, type DriverInput } from '../vehicle/types';
import type { Vehicle } from '../vehicle/vehicle';
import type { AiDriver } from './driver';

/** 슬립스트림이 가장 셀 때 줄어드는 공기저항. */
export const SLIP_DRAG = 0.3;
/** 슬립스트림이 가장 셀 때 1초에 차는 부스트(사람 차만). */
export const SLIP_NITRO = 0.04;

/** AI 한 대: 차와 운전자. */
export interface AiCar {
  readonly vehicle: Vehicle;
  readonly ai: AiDriver;
  readonly input: DriverInput;
}

/**
 * AI 차들의 한 틱: 한 대씩 운전 → 물리 → 벽. 뒤차는 앞에서 움직인 차의 새 자리를 본다.
 * 혼자 하는 레이스(Rivals)와 친구 방의 판(RoomWorld)이 같은 이 코드를 돈다. all = AI가 보고, 그 뒤에 붙으면 공기저항이 주는 차 모두.
 */
export function stepAi(
  field: readonly (Pick<AiCar, 'vehicle' | 'input'> & { readonly ai: Pick<AiDriver, 'update'> })[],
  all: readonly Vehicle[], track: Track, gripScale: number, contact: Contact,
): void {
  for (const { vehicle, ai, input } of field) {
    ai.update(SIM_STEP, all, input);
    vehicle.step(SIM_STEP, input, { track, gripScale, assists: FULL_ASSISTS, dragScale: 1 - SLIP_DRAG * slipstreamFactor(vehicle, all) });
    resolveWalls(vehicle, track, contact);
  }
}
