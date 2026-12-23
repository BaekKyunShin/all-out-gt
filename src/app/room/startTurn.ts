import { DEG, lerp, smoothstep } from '../../core/math';
import type { CamPose, CarPose } from '../../render/camera/cinematic';
import type { StageCar } from '../menuStage';

/** 「출발」을 누르고 카메라가 내 차 뒤에 설 때까지(초). 신호등이 켜지기 시작할 즈음 끝난다. */
export const TURN_S = 2.5;
/** 거리는 각보다 이만큼 빨리 줄인다: 내 차가 옆모습일 때 가까이에서 크게 지나간다. */
const CLOSE_IN = 1.4;
/** 넘어가는 차의 지붕과 카메라 사이 · 옆으로 스치는 사이(m). */
const OVER = 0.45, BESIDE = 0.45;
/** 높이를 올려 보는 눈금과 끝(m). */
const LIFT = { step: 0.2, max: 2.6 } as const;
/** 길을 살피는 칸 수. 끝의 몇 칸은 올려도 거의 오르지 않는 곳이라 보지 않는다. */
const SAMPLES = 60, SKIP = 9;

/** 둘레에 선 차. ahead · left는 내 차에서 잰다(m). */
export type TurnCar = StageCar & { ahead: number; left: number };

const ease = (u: number): number => smoothstep(0, 1, u);

/**
 * 대기실의 카메라가 내 차의 오른쪽을 돌아 뒤로 들어간다(순수 계산). 떠나는 자리와 보던 곳은 만들 때의 것이고, 닿을 자리는 부를 때마다 준다 —
 * 달릴 때의 카메라로 끊기지 않고 이어진다. 옆 차를 지나야 하면 지붕 위로 넘는다.
 */
export class StartTurn {
  private readonly from: CamPose;
  private readonly car: CarPose;
  private readonly sin: number;
  private readonly cos: number;
  /** 떠나는 자리: 앞에서 왼쪽으로 잰 각(rad) · 거리(m). */
  private readonly angle: number;
  private readonly radius: number;
  private readonly side: number;
  private readonly lift: number;

  /** side = 내 차에서 오른쪽으로 카메라가 나갈 수 있는 거리(m, 옆벽 앞까지). */
  constructor(from: CamPose, car: CarPose, others: readonly TurnCar[], side: number) {
    this.car = { ...car };
    this.sin = Math.sin(car.yaw);
    this.cos = Math.cos(car.yaw);
    const { position: p, look: l } = from, dx = p.x - car.x, dz = p.z - car.z;
    this.angle = Math.atan2(dx * this.cos - dz * this.sin, dx * this.sin + dz * this.cos);
    this.radius = Math.hypot(dx, dz);
    this.side = side;
    // 보던 쪽으로 내 차만큼 떨어진 점을 본다: 시선을 내 차로 옮길 때 고르게 돈다
    const reach = this.radius / Math.hypot(l.x - p.x, l.y - p.y, l.z - p.z);
    this.from = { position: { ...p }, look: { x: p.x + (l.x - p.x) * reach, y: p.y + (l.y - p.y) * reach, z: p.z + (l.z - p.z) * reach }, fov: from.fov, roll: from.roll };
    this.lift = this.clearance(others);
  }

  /** u = 간 만큼(0~1). to = 지금 달릴 때의 카메라. */
  pose(u: number, to: CamPose, out: CamPose): CamPose {
    const { from, car, sin, cos } = this;
    if (u >= 1) {
      Object.assign(out.position, to.position);
      Object.assign(out.look, to.look);
      return Object.assign(out, { fov: to.fov, roll: to.roll });
    }
    const dx = to.position.x - car.x, dz = to.position.z - car.z;
    const { ahead, left, up } = this.at(u, dx * sin + dz * cos, dx * cos - dz * sin, to.position.y);
    out.position.x = car.x + sin * ahead + cos * left;
    out.position.y = up;
    out.position.z = car.z + cos * ahead - sin * left;
    // 보던 곳에서 떠나 내 차를 훑고 앞길로
    const k = ease(u), a = (1 - k) ** 2, b = 2 * k * (1 - k), c = k ** 2;
    out.look.x = from.look.x * a + car.x * b + to.look.x * c;
    out.look.y = from.look.y * a + (car.y + 0.6) * b + to.look.y * c;
    out.look.z = from.look.z * a + car.z * b + to.look.z * c;
    out.fov = (2 * Math.atan(lerp(Math.tan((from.fov * DEG) / 2), Math.tan((to.fov * DEG) / 2), k))) / DEG;
    out.roll = lerp(from.roll, to.roll, k);
    return out;
  }

  /** 닿을 자리(내 차에서 앞 ahead · 왼쪽 left, 높이 up)로 가는 길의 한 점. 각 · 거리 · 높이를 함께 옮긴다. */
  private at(u: number, ahead: number, left: number, up: number, lift = this.lift): { ahead: number; left: number; up: number } {
    const k = ease(u);
    let end = Math.atan2(left, ahead);
    while (end > this.angle) end -= 2 * Math.PI; // 오른쪽으로만 돈다
    const angle = lerp(this.angle, end, k), out = Math.abs(Math.sin(angle));
    let radius = lerp(this.radius, Math.hypot(left, ahead), ease(Math.min(1, u * CLOSE_IN)));
    // 멀리서 떠나 옆벽을 넘게 되면 벽을 따라 안으로 눕는다
    radius *= lerp(1, (1 + ((radius * out) / this.side) ** 8) ** (-1 / 8), smoothstep(0, 0.2, u));
    return { ahead: Math.cos(angle) * radius, left: Math.sin(angle) * radius, up: lerp(this.from.position.y, up, k) + lift * Math.sin(Math.PI * k) };
  }

  /** 둘레의 차를 뚫지 않으려면 가운데에서 이만큼(m) 더 올라야 한다. 닿을 자리는 차 바로 뒤로 어림한다. */
  private clearance(others: readonly TurnCar[]): number {
    let best = 0, least = Infinity;
    for (let lift = 0; lift <= LIFT.max; lift += LIFT.step) {
      let hit = 0;
      for (let i = 1; i < SAMPLES - SKIP; i++) {
        const { ahead, left, up } = this.at(i / SAMPLES, -5.6, 0, this.car.y + 1.7, lift);
        for (const o of others)
          if (Math.abs(ahead - o.ahead - o.centerAhead) < o.length / 2 + BESIDE && Math.abs(left - o.left) < o.width / 2 + BESIDE)
            hit += Math.max(0, this.car.y + o.height + OVER - up);
      }
      if (hit < least - 1e-6) [best, least] = [lift, hit];
      if (hit === 0) break;
    }
    return best;
  }
}
