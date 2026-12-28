import { angleDelta, clamp, damp, smoothstep } from '../../core/math';

export interface ChaseConfig {
  distance: number;
  height: number;
  lookHeight: number;
  lookAhead: number;
  /** 속도(m/s)당 늘어나는 거리. */
  distancePerSpeed: number;
  fovBase: number;
  fovMax: number;
  /** 이 속도(m/s)에서 fovMax에 도달. */
  fovSpeed: number;
  nitroKick: number;
  posLambda: number;
  heightLambda: number;
  /** 오르내리는 빠르기를 알아채는 정도(1/s). 카메라가 그 빠르기로 같이 오르내려 언덕에서 처지지 않는다. */
  climbLambda: number;
  yawLambda: number;
  /** 드리프트 때 카메라가 차 방향 대신 진행 방향을 따르는 비율. */
  velocityBlend: number;
  /** 횡G 1g당 바깥쪽으로 밀리는 거리(m). */
  lateralShift: number;
  /** 횡G 1g당 기울어지는 각(rad). */
  rollPerG: number;
  shakeAmount: number;
  /** 종가속 1m/s²당 뒤로 밀리는 거리(m, 최대 ±1.2). */
  accelPull: number;
  /** 드리프트가 다 걸렸을 때 진행 방향을 따르는 비율(평소 velocityBlend보다 크다). */
  driftVelocityBlend: number;
  /** 드리프트 때 미끄럼각 1rad당 차 옆면이 보이는 쪽으로 도는 거리(m). */
  driftSide: number;
  /** 드리프트가 다 걸렸을 때 더 물러나는 거리(m). 옆으로 선 차를 화면에 담는다. */
  driftPull: number;
  /** 이 미끄럼각(rad)부터 드리프트 카메라가 걸리기 시작해 driftSlipFull에서 다 걸린다. */
  driftSlipMin: number;
  driftSlipFull: number;
  /** 드리프트 카메라의 추가 움직임은 이 미끄럼각(rad)에서 멈춘다(스핀 때 휘둘리지 않게). */
  driftSlipMax: number;
  /** 드리프트 카메라로 들어가고 나오는 빠르기(1/s). */
  driftLambda: number;
}

/**
 * 상용 레이싱 게임식 추적 카메라: 속도가 오르면 시야각을 크게 넓히면서 카메라는 조금 다가붙어(돌리 줌)
 * 배경이 쏟아지는 느낌을 주고, 코너에서는 원심력 쪽으로 기울고, 가속하면 뒤로 밀린다.
 */
export const DEFAULT_CHASE: ChaseConfig = {
  distance: 5.6,
  height: 1.7,
  lookHeight: 1.0,
  lookAhead: 5,
  distancePerSpeed: -0.008,
  fovBase: 62,
  fovMax: 82,
  fovSpeed: 72,
  nitroKick: 8,
  posLambda: 10,
  heightLambda: 6,
  climbLambda: 8,
  yawLambda: 8,
  velocityBlend: 0.45,
  lateralShift: 0.5,
  rollPerG: 0.032,
  shakeAmount: 0.06,
  accelPull: 0.05,
  driftVelocityBlend: 0.82,
  driftSide: 2.4,
  driftPull: 0.6,
  driftSlipMin: 8 * (Math.PI / 180),
  driftSlipFull: 26 * (Math.PI / 180),
  driftSlipMax: 40 * (Math.PI / 180),
  driftLambda: 3,
};

export interface CameraTarget {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  speed: number;
  /** 차 기준 횡가속도(m/s², 왼쪽 +). */
  accelLat: number;
  /** 차 기준 종가속도(m/s², 가속 +). 없으면 0. */
  accelLong?: number;
  nitro: boolean;
  /** 추가 흔들림 세기(연석·충돌·착지, 0~1.5). */
  shake: number;
}

/** 카메라가 따라 주는 가장 가파른 내리막(기울기). 뛰어올랐다 떨어지는 차를 따라 치솟지 않게 한다. */
const FALL_MAX = 0.15;

function noise(t: number): number {
  return (Math.sin(t) + Math.sin(t * 2.31 + 1.7) * 0.6 + Math.sin(t * 5.13 + 0.3) * 0.3) / 1.9;
}

/** 3인칭 추적 카메라(순수 계산). 렌더 쪽에서 position·look·fov·roll을 THREE 카메라에 적용한다. */
export class ChaseCamera {
  readonly position = { x: 0, y: 0, z: 0 };
  readonly look = { x: 0, y: 0, z: 1 };
  readonly shakeOffset = { x: 0, y: 0 };
  fov: number;
  roll = 0;
  private readonly cfg: ChaseConfig;
  private camYaw = 0;
  private nitroBlend = 0;
  private latG = 0;
  private pull = 0;
  /** 차가 오르내리는 빠르기(m/s, 감쇠)와 지난 프레임의 차 높이. */
  private climb = 0;
  private carY = 0;
  /** 드리프트 카메라가 걸린 정도(0~1)와 감쇠한 미끄럼각(rad, 왼쪽 드리프트면 음수). */
  private drift = 0;
  private slip = 0;
  /** 차 기준 카메라 오프셋(감쇠 대상). 절대 위치를 감쇠하면 속도만큼 지연이 쌓인다. */
  private readonly offset = { x: 0, z: 0 };
  private time = 0;
  private ready = false;

  constructor(cfg: ChaseConfig) {
    this.cfg = cfg;
    this.fov = cfg.fovBase;
  }

  /** 차 방향에서 진행 방향까지의 각(rad). 느리거나 후진이면 0. */
  private slipOf(t: CameraTarget): number {
    if (Math.abs(t.speed) < 3 || t.speed < 0) return 0;
    return angleDelta(t.yaw, Math.atan2(t.vx, t.vz));
  }

  private goalYaw(t: CameraTarget): number {
    const sp = Math.abs(t.speed);
    if (sp < 3 || t.speed < 0) return t.yaw;
    // 드리프트가 걸릴수록 차 방향보다 진행 방향을 더 따른다(더 따르는 몫은 driftSlipMax까지만).
    const cfg = this.cfg;
    const slip = this.slipOf(t);
    const extra = clamp(slip, -cfg.driftSlipMax, cfg.driftSlipMax) * (cfg.driftVelocityBlend - cfg.velocityBlend) * this.drift;
    return t.yaw + (slip * cfg.velocityBlend + extra) * smoothstep(3, 15, sp);
  }

  /** 보간 없이 즉시 제자리로(레이스 시작·리셋). */
  snap(t: CameraTarget): void {
    this.drift = 0;
    this.slip = 0;
    this.camYaw = this.goalYaw(t);
    this.latG = 0;
    this.roll = 0;
    this.pull = 0;
    this.climb = 0;
    this.carY = t.y;
    const d = this.cfg.distance + this.cfg.distancePerSpeed * Math.abs(t.speed);
    this.offset.x = -Math.sin(this.camYaw) * d;
    this.offset.z = -Math.cos(this.camYaw) * d;
    this.position.x = t.x + this.offset.x;
    this.position.y = t.y + this.cfg.height;
    this.position.z = t.z + this.offset.z;
    this.ready = true;
    this.update(0, t);
  }

  update(dt: number, t: CameraTarget): void {
    if (!this.ready) this.snap(t);
    const cfg = this.cfg;
    this.time += dt;
    const sp = Math.abs(t.speed);
    // 드리프트 카메라: 미끄럼각이 driftSlipMin을 넘으면 서서히 걸리고, 미끄럼이 사라지면 서서히 풀린다.
    const slip = this.slipOf(t);
    const want = smoothstep(cfg.driftSlipMin, cfg.driftSlipFull, Math.abs(slip)) * smoothstep(5, 12, sp);
    this.drift = damp(this.drift, want, cfg.driftLambda, dt);
    this.slip = damp(this.slip, clamp(slip, -cfg.driftSlipMax, cfg.driftSlipMax), cfg.driftLambda, dt);
    this.camYaw += angleDelta(this.camYaw, this.goalYaw(t)) * (1 - Math.exp(-cfg.yawLambda * dt));
    const fx = Math.sin(this.camYaw);
    const fz = Math.cos(this.camYaw);
    const lx = Math.cos(this.camYaw);
    const lz = -Math.sin(this.camYaw);
    this.latG = damp(this.latG, t.accelLat / 9.81, 5, dt);

    this.pull = damp(this.pull, clamp((t.accelLong ?? 0) * cfg.accelPull, -1.2, 1.2), 3, dt);
    const dist = cfg.distance + cfg.distancePerSpeed * sp + this.pull + cfg.driftPull * this.drift;
    // 드리프트 중에는 차가 도는 쪽으로 돌아 옆면이 더 보이게 한다(왼쪽 드리프트 → 왼쪽).
    const side = -this.latG * cfg.lateralShift - this.slip * cfg.driftSide * this.drift;
    this.offset.x = damp(this.offset.x, -fx * dist + lx * side, cfg.posLambda, dt);
    this.offset.z = damp(this.offset.z, -fz * dist + lz * side, cfg.posLambda, dt);
    this.position.x = t.x + this.offset.x;
    // 높이만 감쇠하면 언덕에서 오르는 빠르기만큼 계속 처진다 → 그 빠르기로 같이 오르고, 감쇠는 남은 차이(잔 요철)에만 건다.
    if (dt > 0) this.climb = damp(this.climb, (t.y - this.carY) / dt, cfg.climbLambda, dt);
    this.carY = t.y;
    // 내리막에서는 카메라 아래의 길이 차보다 높다 → 그만큼 들고 앞을 숙여, 차와 앞길이 평지에서와 같은 자리에 보이게 한다.
    // 그대로 두면 뒷날개가 코너를 가린다. 오르막에서는 이렇게 하지 않는다: 카메라가 차보다 낮아져 다시 가라앉은 것처럼 보인다.
    const fall = t.speed > 0 ? clamp(-this.climb / Math.max(t.speed, 10), 0, FALL_MAX) : 0;
    this.position.y = damp(this.position.y + this.climb * dt, t.y + cfg.height + fall * dist, cfg.heightLambda, dt);
    this.position.z = t.z + this.offset.z;
    this.look.x = t.x + fx * cfg.lookAhead;
    this.look.y = t.y + cfg.lookHeight - fall * cfg.lookAhead;
    this.look.z = t.z + fz * cfg.lookAhead;

    this.roll = damp(this.roll, -this.latG * cfg.rollPerG, 6, dt);
    this.nitroBlend = damp(this.nitroBlend, t.nitro ? 1 : 0, 4, dt);
    this.fov = cfg.fovBase + (cfg.fovMax - cfg.fovBase) * smoothstep(0, cfg.fovSpeed, sp) + cfg.nitroKick * this.nitroBlend;

    const intensity = clamp(t.shake + smoothstep(55, 95, sp) * 0.25, 0, 1.5);
    if (intensity <= 0) {
      this.shakeOffset.x = 0;
      this.shakeOffset.y = 0;
    } else {
      this.shakeOffset.x = noise(this.time * 13.1) * cfg.shakeAmount * intensity;
      this.shakeOffset.y = noise(this.time * 17.3 + 4.7) * cfg.shakeAmount * intensity;
    }
  }
}
