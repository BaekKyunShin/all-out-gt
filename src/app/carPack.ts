import type { AiDriver } from '../sim/ai/driver';
import { createContact, resolveCarPair, resolveWalls, type Contact } from '../sim/collision/collision';
import { NearMissDetector, type NearMissEvent } from '../sim/race/nearMiss';
import { slipstreamFactor, slipstreamFrom } from '../sim/race/slipstream';
import { SIM_STEP } from '../sim/step';
import type { Track } from '../sim/track/track';
import { FULL_ASSISTS, type DriverInput } from '../sim/vehicle/types';
import type { Vehicle, VehicleEnv } from '../sim/vehicle/vehicle';

/** AI 차들을 한 틱 움직이는 쪽: 혼자 하는 레이스는 Rivals, 친구 방은 AiPack. all = 이 묶음의 차 모두. */
export interface PackRivals {
  step(all: readonly Vehicle[], gripScale: number): void;
  /** 이 둘(cars의 번호)이 서로 부딪히는가. 없으면 모두 부딪힌다. */
  touches?(a: number, b: number): boolean;
}

/** 슬립스트림이 가장 셀 때 줄어드는 공기저항. */
const SLIP_DRAG = 0.3;
/** 슬립스트림이 가장 셀 때 1초에 차는 부스트. */
const SLIP_NITRO = 0.04;

/**
 * AI 차들의 한 틱: 한 대씩 운전 → 물리 → 벽. 뒤차는 앞에서 움직인 차의 새 자리를 본다.
 * 혼자 하는 레이스(Rivals)와 친구 방의 판(AiRun)이 같은 이 코드를 돈다. all = AI가 보고, 그 뒤에 붙으면 공기저항이 주는 차 모두.
 */
export function stepAi(
  field: readonly { readonly vehicle: Vehicle; readonly ai: Pick<AiDriver, 'update'>; readonly input: DriverInput }[],
  all: readonly Vehicle[], track: Track, gripScale: number, contact: Contact,
): void {
  for (const { vehicle, ai, input } of field) {
    ai.update(SIM_STEP, all, input);
    vehicle.step(SIM_STEP, input, { track, gripScale, assists: FULL_ASSISTS, dragScale: 1 - SLIP_DRAG * slipstreamFactor(vehicle, all) });
    resolveWalls(vehicle, track, contact);
  }
}

/**
 * 서로 부딪히는 차 묶음(내 차 + AI)의 한 틱: 슬립스트림 → 물리 → 차끼리 충돌 → 벽 → 스침 판정.
 * 레이스(Game)와 친구 방의 판(RoomSession)이 같은 이 코드를 돈다 — 두 곳에 있으면 한쪽만 고친 물리로 달리게 된다.
 * 화면 · 소리는 모른다. 부른 쪽이 돌려준 충격과 접점으로 낸다.
 */
export class CarPack {
  /** 0번 = 내 차, 그 뒤로 AI. */
  readonly cars: Vehicle[] = [];
  readonly rivals: Vehicle[] = [];
  /** 내가 받는 슬립스트림 세기와 그 앞차 번호(rivals 순서, 없으면 −1). */
  slip = 0;
  lead = -1;
  /** 이번 틱 내 차가 벽에 닿은 자리. */
  readonly wall = createContact();
  /** 방금 푼 차끼리의 접점(onPair 안에서만 읽는다 — 다음 쌍이 덮어쓴다). */
  readonly pair = createContact();
  /** 스쳐 앞지른 사건: 읽은 쪽이 비운다. */
  readonly nearMisses: NearMissEvent[] = [];
  private readonly nearMiss = new NearMissDetector();
  /** 이번 틱에 나와 부딪힌 AI(1 = 부딪힘). */
  private hits = new Uint8Array(0);

  /** 새 판. */
  reset(me: Vehicle, rivals: readonly Vehicle[]): void {
    this.rivals.length = 0;
    this.rivals.push(...rivals);
    this.cars.length = 0;
    this.cars.push(me, ...rivals);
    this.hits = new Uint8Array(rivals.length);
    this.nearMiss.reset();
    this.nearMisses.length = 0;
    this.slip = 0;
    this.lead = -1;
  }

  /**
   * 한 틱. racing = 출발 신호가 꺼졌는가(전에는 아무도 달리지 않는다). onPair = 내가 낀 충돌(충격량 N·s).
   * 돌려주는 값은 내 차의 벽 충격량(0 = 없음).
   */
  tick(racing: boolean, input: DriverInput, env: VehicleEnv, ai: PackRivals, onPair: (impulse: number, contact: Contact) => void): number {
    const { cars, hits } = this;
    const me = cars[0]!;
    if (racing) {
      const slip = this.findLead(me);
      me.step(SIM_STEP, input, { ...env, dragScale: 1 - SLIP_DRAG * slip });
      me.nitro = Math.min(1, me.nitro + slip * SIM_STEP * SLIP_NITRO);
      ai.step(cars, env.gripScale);
    }
    hits.fill(0);
    for (let a = 0; a < cars.length; a++)
      for (let b = a + 1; b < cars.length; b++) {
        if (ai.touches?.(a, b) === false) continue;
        const impulse = resolveCarPair(cars[a]!, cars[b]!, this.pair);
        if (a !== 0 || !(impulse > 0)) continue;
        hits[b - 1] = 1;
        onPair(impulse, this.pair);
      }
    const wall = resolveWalls(me, env.track, this.wall);
    // 시속 100km 넘게 AI 차를 1.5m 안쪽으로 스쳐 앞지르면(부딪히면 무효)
    if (racing) this.nearMiss.update(SIM_STEP, me, this.rivals, this.nearMisses, hits);
    return wall;
  }

  /** 가장 센 앞차를 찾아 기억한다(누구 뒤인지는 슬립스트림 추월이 쓴다). */
  private findLead(me: Vehicle): number {
    this.slip = 0;
    this.lead = -1;
    for (let i = 0; i < this.rivals.length; i++) {
      const f = slipstreamFrom(me, this.rivals[i]!);
      if (f <= this.slip) continue;
      this.slip = f;
      this.lead = i;
    }
    return this.slip;
  }
}
