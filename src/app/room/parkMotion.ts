/**
 * 대기실의 출발 자리로 굴러와 서는 움직임(순수 계산). 물리로 몰지 않는다: 어디에 언제 설지가 정해져 있고, 그 사이를 시각으로 그대로 푼다.
 * 일정하게 달리다가 일정하게 줄여 자리에서 딱 멈추고, 차체는 용수철로 숙었다가 되튄다.
 */

/**
 * 들어오는 속도(m/s) · 줄이는 세기(m/s²) · 멈추기 전에 그대로 달리는 시간(초). 66m 뒤에서 나타난다: 출발 자리 뒤는 곧은 길이라 어디서 나타나도
 * 카메라에 들어오므로, 초점이 흐려 불빛만 보이는 데서 시작한다.
 */
const SPEED = 20, BRAKE = 5.6, COAST = 1.5;
const BRAKE_TIME = SPEED / BRAKE;
/** 굴러오기 시작하는 곳: 자리에서 뒤로(m). */
export const ROLL_FROM = SPEED * COAST + (BRAKE * BRAKE_TIME * BRAKE_TIME) / 2;
/** 자리에 설 때까지(초). */
export const ROLL_TIME = COAST + BRAKE_TIME;
/** 비켜 오던 차는 자리까지 SHIFT_TO(m) 남은 데서 옮기기를 마친다. 1m 옮기는 데 앞으로 SHIFT_RUN(m)을 쓴다 — 1.6m면 8m 뒤 AI의 코를 꽁무니가 지날 때 가장 많이 꺾는다. */
const SHIFT_TO = 0.6, SHIFT_RUN = 5.25;
/** 숙임: 감속 1m/s²에 숙는 각(rad) · 흔들리는 빠르기(rad/s) · 잦아드는 정도. */
const DIVE = 0.0048, SWING = 8.8, DAMP = 0.32;
/** 서고도 브레이크를 밟고 있는 시간 · 브레이크등이 켜지고 꺼지는 시간(초). */
const HOLD = 0.7, LAMP = 0.08;
const STEP = 1 / 120;

export class Parking {
  /** 자리에서 뒤로 남은 거리 · 자리에서 왼쪽으로 비켜 있는 거리(m). */
  back = 0;
  aside = 0;
  /** 자리의 방향에서 왼쪽으로 튼 각 · 앞바퀴를 왼쪽으로 꺾은 각 · 바퀴가 굴러간 각(rad). */
  yaw = 0;
  steer = 0;
  spin = 0;
  speed = 0;
  /** 앞으로 숙은 각(rad). 되튀면 음수다. */
  dive = 0;
  /** 브레이크등(0~1). */
  brake = 0;
  private readonly dims: { readonly wheelRadius: number; readonly wheelbase: number };
  private t = Infinity;
  private from = 0;
  private swing = 0;

  constructor(dims: { readonly wheelRadius: number; readonly wheelbase: number }) {
    this.dims = dims;
  }

  /** 굴러오거나, 선 뒤에 차체가 아직 흔들리거나, 브레이크등이 켜져 있다. */
  get moving(): boolean {
    return this.t !== Infinity;
  }

  /** 뒤에서 굴러온다. aside = 오는 동안 자리에서 왼쪽으로 비켜 있을 거리(뒤가 비었으면 0). */
  rollIn(aside: number): void {
    this.place();
    this.t = 0;
    this.from = aside;
    this.follow();
  }

  /** 바로 자리에 선다. */
  place(): void {
    this.t = Infinity;
    this.back = this.aside = this.yaw = this.steer = this.speed = this.dive = this.brake = this.swing = 0;
  }

  update(dt: number): void {
    if (this.t === Infinity) return;
    for (let left = dt; left > 1e-9; left -= STEP) {
      const h = Math.min(STEP, left);
      this.t += h;
      const slowing = this.t > COAST && this.t < ROLL_TIME ? BRAKE : 0;
      this.swing += (-SWING * SWING * (this.dive - DIVE * slowing) - 2 * DAMP * SWING * this.swing) * h;
      this.dive += this.swing * h;
      const pressed = this.t > COAST && this.t < ROLL_TIME + HOLD ? 1 : 0;
      this.brake = Math.min(1, Math.max(0, this.brake + (pressed ? h : -h) / LAMP));
    }
    this.follow();
    if (this.t > ROLL_TIME + HOLD + LAMP && Math.abs(this.dive) < 2e-4 && Math.abs(this.swing) < 2e-3) this.place();
  }

  private follow(): void {
    const { wheelRadius, wheelbase } = this.dims;
    const before = this.back, left = Math.max(0, ROLL_TIME - this.t), braking = Math.min(left, BRAKE_TIME);
    this.speed = BRAKE * braking;
    this.back = (BRAKE * braking * braking) / 2 + SPEED * (left - braking);
    if (before > 0) this.spin += (before - this.back) / wheelRadius;
    // 옆으로 옮기는 길: 남은 거리의 5차 곡선(시작과 끝에서 곧고 앞바퀴도 바로 있다)
    const length = Math.max(4, Math.abs(this.from) * SHIFT_RUN), u = Math.min(1, Math.max(0, (this.back - SHIFT_TO) / length));
    this.aside = this.from * u * u * u * (10 - 15 * u + 6 * u * u);
    // 앞으로 갈수록 남은 거리가 줄어든다 → 진행 방향의 기울기는 부호가 반대다
    const slope = (-this.from * 30 * u * u * (1 - u) * (1 - u)) / length;
    const bend = (this.from * 60 * u * (1 - u) * (1 - 2 * u)) / (length * length);
    this.yaw = Math.atan(slope);
    this.steer = Math.atan(wheelbase * bend * Math.cos(this.yaw) ** 3);
    if (left === 0) this.aside = this.yaw = this.steer = this.speed = this.back = 0;
  }
}
