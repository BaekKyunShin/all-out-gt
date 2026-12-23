import { carById, CARS } from '../../data/cars';
import type { RoomView } from '../../online/room/protocol';
import { calibrate } from '../../sim/vehicle/calibrate';
import type { CarSpec } from '../../sim/vehicle/types';
import { lobbyAi } from './lobbyAi';

/** 한 대를 맞추고 다음 차까지(초). */
const GAP = 0.25;

/**
 * 달릴 차들의 물리값(calibrate)을 대기실의 쉬는 프레임에 한 대씩 미리 맞춘다. 처음 보는 차는 한 대에 약 20ms라, 출발하는 프레임에 여덟 대를 몰아 하면
 * 카메라가 돌기 시작하는 순간에 멈칫한다. 맞춘 값은 calibrate가 기억한다.
 */
export class RoomTune {
  private readonly tune: (spec: CarSpec) => void;
  private readonly done = new Set<CarSpec>();
  private left: CarSpec[] = [];
  private wait = 0;

  constructor(tune: (spec: CarSpec) => void = calibrate) {
    this.tune = tune;
  }

  setRoom(room: RoomView | null): void {
    const specs = room ? [...room.seats.map((s) => carById(s.carId) ?? CARS[0]!), ...lobbyAi(room).map((e) => e.spec)] : [];
    this.left = [...new Set(specs)].filter((s) => !this.done.has(s));
  }

  /** idle = 이 프레임에 다른 무거운 일이 없다. */
  frame(dt: number, idle: boolean): void {
    this.wait -= dt;
    if (!idle || this.wait > 0) return;
    const spec = this.left.shift();
    if (!spec) return;
    this.wait = GAP;
    this.done.add(spec);
    this.tune(spec);
  }
}
