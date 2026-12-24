import { NearMissDetector, type NearMissEvent } from '../../sim/race/nearMiss';
import { slipstreamFrom } from '../../sim/race/slipstream';
import type { RoomWorld } from '../../sim/room/roomWorld';
import { SIM_STEP } from '../../sim/step';
import type { Vehicle } from '../../sim/vehicle/vehicle';

/** 내 곁의 차: 바람을 태워 주는 앞차와 스쳐 앞지른 것(화면의 연출과 보너스). 차의 물리는 바꾸지 않는다. */
export class RoomNear {
  /** 번호 → 판의 차. AI가 앞이고, 사람끼리 부딪히는 방이면 친구가 그 뒤다. */
  readonly cars: readonly number[];
  /** 내가 받는 바람의 세기와 그 앞차 번호(없으면 −1). */
  slip = 0;
  lead = -1;
  /** 스쳐 앞지른 사건(index = 위의 번호): 읽은 쪽이 비운다. */
  readonly nearMisses: NearMissEvent[] = [];
  private readonly me: number;
  private readonly others: Vehicle[] = [];
  /** 이번 틱에 나와 닿은 차(1). */
  private readonly hits: Uint8Array;
  private readonly detector = new NearMissDetector();

  constructor({ people, cars, rules }: RoomWorld, me: number) {
    const all = cars.map((_, i) => i);
    this.me = me;
    this.cars = [...all.slice(people.length), ...all.slice(0, rules.bump ? people.length : 0).filter((i) => i !== me)];
    this.hits = new Uint8Array(this.cars.length);
  }

  /** 그 차와 부딪혔다. */
  touch(car: number): void {
    this.hits[this.cars.indexOf(car)] = 1;
  }

  /** 한 틱이 끝났다. */
  tick(world: RoomWorld): void {
    const { cars, others, hits, me } = this, mine = world.cars[me]!;
    this.slip = 0;
    this.lead = -1;
    cars.forEach((car, i) => {
      const other = (others[i] = world.cars[car]!);
      if (!world.touches(me, car)) return void (hits[i] = 1); // 서로 지나가는 차는 스친 것도, 바람도 아니다
      const slip = slipstreamFrom(mine, other);
      if (slip <= this.slip) return;
      this.slip = slip;
      this.lead = i;
    });
    this.detector.update(SIM_STEP, mine, others, this.nearMisses, hits);
    hits.fill(0);
  }
}
