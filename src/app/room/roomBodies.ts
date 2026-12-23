import { copyState } from '../../sim/room/copyState';
import type { RoomWorld } from '../../sim/room/roomWorld';
import { SIM_STEP } from '../../sim/step';
import type { Vehicle } from '../../sim/vehicle/vehicle';

/** 되감아 자리가 달라진 차를 화면에서 새 자리까지 잇는 시간(초). 이보다 멀면(m) 잇지 않고 바로 옮긴다. */
const EASE = 0.2, FAR = 12;

/** 한 축의 어긋남이 남은 시간(초) 동안 매끄럽게 0이 되는 길(3차식). */
class Ease {
  x = 0;
  private v = 0;
  private left = 0;

  add(dx: number): void {
    this.x += dx;
    this.left = EASE;
  }
  clear(): void {
    this.x = this.v = this.left = 0;
  }
  step(t: number): void {
    if (this.left <= t) return this.clear();
    const u = t / this.left, e = this.x, p = this.v * this.left;
    this.x = e * (1 - u * u * (3 - 2 * u)) + p * u * (1 - u) * (1 - u);
    this.v = (6 * e * u * (u - 1) + p * (1 - u) * (1 - 3 * u)) / this.left;
    this.left -= t;
  }
}

const AXES = ['x', 'y', 'z', 'yaw'] as const;
type Axes<T> = Record<(typeof AXES)[number], T>;

/** 그림이 앞 틱에서 이어 올 자리. */
export type Prev = Axes<number>;

/**
 * 화면의 몸: 판(RoomWorld)의 차를 그대로 그리면 되감을 때마다 튀므로, 달라진 만큼을 잠깐 메우며 따라간다. 내 차도 같다.
 * 그리기 · 카메라 · 소리 · HUD는 이것을 읽는다. 판에는 아무것도 되돌려 쓰지 않는다.
 */
export class RoomBodies {
  /** 판의 차 차례. */
  readonly cars: readonly Vehicle[];
  readonly prev: readonly Prev[];
  /** 이번 프레임에 잇지 않고 옮긴 차(카메라를 다시 붙이고, 친구 차는 옅어졌다 나타난다). 판을 돌리는 쪽이 프레임마다 비운다. */
  readonly jumped = new Set<number>();
  private readonly off: readonly Axes<Ease>[];

  /** cars = 그릴 차(판의 차와 다른 물체). */
  constructor(cars: readonly Vehicle[], world: RoomWorld) {
    this.cars = cars;
    this.off = cars.map(() => ({ x: new Ease(), y: new Ease(), z: new Ease(), yaw: new Ease() }));
    this.prev = cars.map(() => ({ x: 0, y: 0, z: 0, yaw: 0 }));
    this.place(world);
    this.keep(world);
  }

  /** 판을 바꿔 끼웠다(같은 틱): 보이던 자리에서 이어 간다. 이어서 place를 부른다. */
  shift(before: RoomWorld, after: RoomWorld): void {
    this.off.forEach((off, i) => {
      const a = before.cars[i]!, b = after.cars[i]!;
      if (Math.hypot(off.x.x + a.x - b.x, off.z.x + a.z - b.z) > FAR) this.jump(i);
      else for (const k of AXES) if (a[k] !== b[k]) off[k].add(k === 'yaw' ? Math.atan2(Math.sin(a.yaw - b.yaw), Math.cos(a.yaw - b.yaw)) : a[k] - b[k]);
    });
  }

  /** 그 차를 이어 온 것 없이 판의 자리에 둔다(트랙 복귀). */
  jump(i: number): void {
    for (const k of AXES) this.off[i]![k].clear();
    this.jumped.add(i);
  }

  /** 판이 한 틱 갔다. */
  step(): void {
    for (const off of this.off) for (const k of AXES) off[k].step(SIM_STEP);
  }

  /** 판의 지금 모습을 옮겨 그린다. 옮긴 차는 앞 틱의 자리도 여기다(옛 자리에서 끌려오지 않게). */
  place(world: RoomWorld): void {
    this.cars.forEach((body, i) => {
      copyState(world.cars[i]!, body);
      for (const k of AXES) body[k] += this.off[i]![k].x;
    });
    for (const i of this.jumped) this.keepOne(i, world);
  }

  /** 판의 지금 자리를 앞 틱의 자리로 삼는다(마지막 틱을 돌기 전에). 여기서는 그리지 않으므로 자리만 옮긴다. */
  keep(world: RoomWorld): void {
    for (let i = 0; i < this.cars.length; i++) this.keepOne(i, world);
  }

  private keepOne(i: number, world: RoomWorld): void {
    for (const k of AXES) this.prev[i]![k] = world.cars[i]![k] + this.off[i]![k].x;
  }
}
