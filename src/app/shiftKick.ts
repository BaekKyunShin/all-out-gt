import { clamp, damp } from '../core/math';

/** 다 걸린 킥의 시야각 더하기(도)와 흔들림. */
const FOV = 2.6;
const SHAKE = 0.3;
/** 가라앉는 빠르기(1/s)와 부풀어 오르는 빠르기(1/s, 튀지 않게 아주 짧게 따라간다). */
const DECAY = 9;
const RISE = 40;

/**
 * 올려 변속 순간 카메라 킥: 다음 기어가 물리며 차가 앞으로 튀어 나가는 느낌을 시야각이 확 부풀었다(약 0.05초)
 * 가라앉고(약 0.5초) 살짝 흔들리는 것으로 준다. 높은 rpm에서 변속할수록 세고, comfort(멀미 방지 배수)를 따른다.
 */
export class ShiftKick {
  private readonly comfort: number;
  private level = 0;
  private fov = 0;
  private readonly out = { fov: 0, shake: 0 };

  constructor(comfort = 1) {
    this.comfort = clamp(comfort, 0, 1);
  }

  /** upshift = 이번 프레임에 올려 변속했으면 그때 rpm 비율(0~1), 아니면 0. */
  update(dt: number, upshift: number): { fov: number; shake: number } {
    if (upshift > 0) this.level = Math.max(this.level, 0.4 + 0.6 * clamp(upshift, 0, 1));
    else this.level *= Math.exp(-DECAY * dt);
    if (this.level < 1e-3) this.level = 0;
    const want = this.level * FOV * this.comfort;
    this.fov = want > this.fov ? damp(this.fov, want, RISE, dt) : want;
    if (this.fov < 1e-3) this.fov = 0;
    this.out.fov = this.fov;
    this.out.shake = this.level * SHAKE * this.comfort;
    return this.out;
  }
}
