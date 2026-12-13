import { approach, clamp, damp, lerp } from '../../core/math';
import { DEFAULT_STEERING, SteeringFilter, steerLockFraction } from '../../input/steeringFilter';
import { DMath } from '../math/detMath';
import { SURFACES, surfaceAt, type SurfaceId } from '../track/surfaces';
import { createTrackQuery, type Track, type TrackQuery } from '../track/track';
import { GRAVITY } from './params';
import { Gearbox, torqueShape } from './powertrain';
import { combineEllipse, lateralCurve, type CombinedForce } from './tire';
import type { Assists, DriverInput, VehicleParams } from './types';

export interface VehicleEnv {
  track: Track;
  /** 날씨 그립 배수(맑음 1). */
  gripScale: number;
  assists: Assists;
  /** 공기저항 배수(슬립스트림이면 1보다 작음). */
  dragScale?: number;
}

export interface WheelState {
  /** 차 기준 위치: x 전방, y 왼쪽(m). */
  x: number;
  y: number;
  load: number;
  slipAngle: number;
  usage: number;
  /** 스키드 마크·스퀼 세기(0~1). */
  skid: number;
  locked: boolean;
  spinning: boolean;
  surface: SurfaceId;
  steer: number;
  /** 렌더용 회전각(rad). */
  spin: number;
  spinRate: number;
  /** 렌더용 서스펜션 압축(m, +가 눌림). */
  compression: number;
}

/**
 * 브레이크 탭 드리프트(NFS식 '브레이크 드리프트') 조율값.
 * 달리는 중 조향을 크게 꺾은 채 브레이크를 짧게 톡 쳤다 떼면, 떼는 순간 뒤 그립을 잠깐 빼고 꺾은 쪽으로 요를 걸어 준다.
 * 길게 밟는 제동(트레일 브레이킹)·직진 제동·조향 없는 제동은 건드리지 않는다.
 */
export const BRAKE_DRIFT = {
  /** 이보다 오래 밟으면 '탭'이 아니라 보통 제동이다(초). */
  tapMax: 0.35,
  /** 이 속도(m/s) 이상에서만(시속 60km). */
  minSpeed: 60 / 3.6,
  /** 조향 입력이 이만큼 이상 꺾여 있어야 한다(0~1). */
  minSteer: 0.6,
  /** 탭을 뗀 직후 이 시간 안에 꺾어도 인정(키를 거의 동시에 누를 때, 초). */
  steerGrace: 0.1,
  /** 뒤 그립을 빼고 요를 거는 시간(초). 점점 줄어든다. */
  kickTime: 0.5,
  /** 탭 순간 뒤 타이어 횡그립 배수(시간이 지나며 1로 돌아온다). */
  rearGrip: 0.45,
  /** 꺾은 쪽으로 더하는 요 각가속도(rad/s²). 미끄럼각이 커질수록 줄인다. */
  yawAccel: 2.6,
  /** 이 미끄럼각(rad)에 가까워지면 요 걸기를 멈춘다. */
  yawFade: 0.5,
};

/**
 * 드리프트 유지 보조(드리프트 모드, 상용 아케이드식).
 * 가속 페달을 밟고 조향을 안쪽으로 꺾고 있으면 그만큼의 미끄럼각을 붙잡고, 조향을 놓거나 페달을 떼면 펴지며,
 * 반대로 꺾으면 빨리 빠져나온다. 핸드브레이크·브레이크 탭 진입 중에는 페달을 밟은 것으로 본다.
 */
export const DRIFT_HOLD = {
  /** 안쪽으로 끝까지 꺾었을 때 붙잡는 미끄럼각(rad, 약 30°). */
  angle: 0.52,
  /** 반대로 끝까지 꺾었을 때의 목표각(rad, 음수 = 빨리 편다). */
  counter: -0.25,
  /** 각 오차 1rad당 더하는 요 각가속도(rad/s²). */
  kp: 10,
  /** 미끄럼각 변화 속도 감쇠(rad/s²·s/rad). */
  kd: 2.5,
  /** 미끄러지는 동안 속도를 잃지 않게 밀어 주는 힘(가속 페달 끝까지, sin(미끄럼각)당 m/s²). */
  push: 4.5,
};

/** DMath.sincos가 채우는 자리(부른 바로 뒤에 읽는다). */
const SC = { sin: 0, cos: 0 };

function fxMaxDrive(fxMaxBrake: number, driveGrip: number): number {
  return fxMaxBrake * driveGrip;
}

function peakSlipAngle(B: number, C: number, E: number): number {
  let best = 0;
  let at = 0;
  for (let a = 0.005; a < 0.5; a += 0.0025) {
    const x = B * a;
    const v = DMath.sin(C * DMath.atan(x - E * (x - DMath.atan(x))));
    if (v > best) {
      best = v;
      at = a;
    }
  }
  return at;
}

/**
 * 2.5D 차량 모델: 수평면 운동(x·z·요) + 수직 스프링(높이) + 렌더용 차체 피치·롤.
 * 좌표: 전방 = (sin yaw, cos yaw), 왼쪽 = (cos yaw, −sin yaw), yaw가 늘면 왼쪽으로 돈다.
 */
export class Vehicle {
  readonly params: VehicleParams;
  readonly gearbox: Gearbox;
  readonly steering = new SteeringFilter(DEFAULT_STEERING);
  readonly q: TrackQuery = createTrackQuery();
  readonly wheels: WheelState[];

  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  yawRate = 0;

  /** 전방 속도(m/s, 후진이면 음수). */
  speed = 0;
  lateralSpeed = 0;
  /** 타이어·공기력이 만든 '느껴지는' 가속도(차 기준, m/s²). */
  accelLong = 0;
  accelLat = 0;
  airborne = false;
  airTime = 0;
  /** 이번 스텝 착지 충격 속도(m/s). */
  landingImpact = 0;
  rpm = 0;
  throttle = 0;
  brake = 0;
  steerAngle = 0;
  nitro = 1;
  nitroActive = false;
  /** 차체가 크게 미끄러지는 중(10° 이상). */
  drifting = false;
  /** 의도한 드리프트(핸드브레이크·브레이크 탭으로 시작) 중이라 드리프트 보조가 개입하는 상태. */
  driftMode = false;
  /** 브레이크 탭 드리프트 진입 보조가 남은 비율(1 → 0). 0이면 걸려 있지 않다. */
  driftKick = 0;
  bodyPitch = 0;
  bodyRoll = 0;
  rearSlipAngle = 0;
  frontSlipAngle = 0;
  bodySlipAngle = 0;
  /** 네 바퀴 횡력 합(차 기준 왼쪽 +, N). */
  tireLateralForce = 0;
  loadFactor = 1;
  /** 레브 리미터가 걸린 순간 true(소리용). */
  limiter = false;

  private accelX = 0;
  private accelZ = 0;
  private pitchVel = 0;
  private rollVel = 0;
  private limiterTimer = 0;
  private reverseTimer = 0;
  private brakeRamp = 0;
  private driftIntent = 0;
  /** 브레이크 탭 감지: 지금 누른 시간, 뗀 뒤 조향을 기다리는 시간, 요를 거는 방향(+1 왼쪽). */
  private brakeHeld = 0;
  private tapGrace = 0;
  private kickDir = 0;
  private prevBeta = 0;
  private prevGround = 0;
  private hasPrevGround = false;
  private readonly slipPeak: number;
  private readonly force: CombinedForce = { fx: 0, fy: 0, usage: 0 };
  private readonly scratch = {
    cs: new Float64Array(4),
    sn: new Float64Array(4),
    vLong: new Float64Array(4),
    vLat: new Float64Array(4),
    fyMax: new Float64Array(4),
    fxBrake: new Float64Array(4),
    fxDrive: new Float64Array(4),
    fyRaw: new Float64Array(4),
    margin: new Float64Array(4),
    fx: new Float64Array(4),
    spinning: new Uint8Array(4),
  };

  constructor(params: VehicleParams) {
    this.params = params;
    this.gearbox = new Gearbox(params.gearSpeeds, params.engine.redlineRpm, params.engine.idleRpm, params.shiftTime);
    this.slipPeak = peakSlipAngle(params.tire.B, params.tire.C, params.tire.E);
    const a = params.cgToFront;
    const b = params.cgToRear;
    const tf = params.trackFront / 2;
    const tr = params.trackRear / 2;
    const make = (x: number, y: number): WheelState => ({
      x, y, load: 0, slipAngle: 0, usage: 0, skid: 0, locked: false, spinning: false,
      surface: 'asphalt', steer: 0, spin: 0, spinRate: 0, compression: 0,
    });
    this.wheels = [make(a, tf), make(a, -tf), make(-b, tr), make(-b, -tr)];
    this.rpm = params.engine.idleRpm;
  }

  /** 트랙 복귀(R): 지금 진행거리의 도로 가운데에 앞을 보고 멈춰 세운다. 부스트 게이지는 건드리지 않는다. */
  recover(track: Track): void {
    this.placeAt(track, this.q.s, 0);
  }

  /**
   * 트랙 진행거리 s, 횡오프셋 lateral 위치에 정지 상태로 놓는다.
   * 부스트 게이지(nitro) 말고는 새로 만든 차와 같은 상태가 된다 — 같은 조작이면 같은 주행이 나와야 한다(기록 도전 재현).
   */
  placeAt(track: Track, s: number, lateral = 0): void {
    const i = Math.round(s / track.spacing) % track.count;
    const tx = track.tx[i]!;
    const tz = track.tz[i]!;
    const h = DMath.hypot2(tx, tz) || 1;
    this.x = track.px[i]! + (tz / h) * lateral;
    this.z = track.pz[i]! + (-tx / h) * lateral;
    this.yaw = DMath.atan2(tx, tz);
    this.q.index = -1;
    track.query(this.x, track.py[i]!, this.z, this.q);
    this.y = this.q.height;
    this.prevGround = this.y;
    this.hasPrevGround = false;
    this.resetDynamics();
  }

  /** 움직임·엔진·변속·조향·보조·바퀴 상태를 새 차와 같게 되돌린다. 위치와 부스트 게이지는 그대로. */
  private resetDynamics(): void {
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yawRate = 0;
    this.speed = 0;
    this.lateralSpeed = 0;
    this.accelLong = 0;
    this.accelLat = 0;
    this.airborne = false;
    this.airTime = 0;
    this.landingImpact = 0;
    this.rpm = this.params.engine.idleRpm;
    this.throttle = 0;
    this.brake = 0;
    this.steerAngle = 0;
    this.nitroActive = false;
    this.drifting = false;
    this.driftMode = false;
    this.driftKick = 0;
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.rearSlipAngle = 0;
    this.frontSlipAngle = 0;
    this.bodySlipAngle = 0;
    this.tireLateralForce = 0;
    this.loadFactor = 1;
    this.limiter = false;
    this.accelX = 0;
    this.accelZ = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.limiterTimer = 0;
    this.reverseTimer = 0;
    this.brakeRamp = 0;
    this.driftIntent = 0;
    this.brakeHeld = 0;
    this.tapGrace = 0;
    this.kickDir = 0;
    this.prevBeta = 0;
    this.gearbox.reset();
    this.steering.reset();
    for (const w of this.wheels) {
      w.load = 0;
      w.slipAngle = 0;
      w.usage = 0;
      w.skid = 0;
      w.locked = false;
      w.spinning = false;
      w.surface = 'asphalt';
      w.steer = 0;
      w.spin = 0;
      w.spinRate = 0;
      w.compression = 0;
    }
  }

  /** 현재 방향으로 속도를 준다(테스트·리셋용). */
  setSpeed(speed: number): void {
    DMath.sincos(this.yaw, SC);
    this.vx = SC.sin * speed;
    this.vz = SC.cos * speed;
    this.speed = speed;
    if (!this.params.engine.electric) {
      for (let g = 1; g <= this.gearbox.count; g++) {
        this.gearbox.gear = g;
        if (this.gearbox.rpmAt(speed, g) < this.params.engine.redlineRpm * 0.9) break;
      }
    }
  }

  /** 외부에서 속도를 바꾼 뒤(충돌 등) 전방·횡 속도 값을 다시 계산한다. */
  refreshSpeed(): void {
    const { sin: s, cos: c } = DMath.sincos(this.yaw, SC);
    this.speed = this.vx * s + this.vz * c;
    this.lateralSpeed = this.vx * c - this.vz * s;
  }

  step(dt: number, input: DriverInput, env: VehicleEnv): void {
    const p = this.params;
    const m = p.mass;
    const track = env.track;
    const assists = env.assists;
    const q = this.q;
    track.query(this.x, this.y, this.z, q, q.index);

    const groundY = q.height;
    const groundVy = this.hasPrevGround ? (groundY - this.prevGround) / dt : 0;
    this.prevGround = groundY;
    this.hasPrevGround = true;

    const { sin: sinY, cos: cosY } = DMath.sincos(this.yaw, SC);
    const fwdX = sinY;
    const fwdZ = cosY;
    const leftX = cosY;
    const leftZ = -sinY;
    const u = this.vx * fwdX + this.vz * fwdZ;
    const w = this.vx * leftX + this.vz * leftZ;
    const absU = Math.abs(u);

    // ── 수직: 노면을 따라가는 스프링, 크레스트에서는 뜬다 ──
    const springOmega = 2 * Math.PI * p.springFreq;
    const k = m * springOmega * springOmega;
    const c = 2 * p.springDamping * Math.sqrt(k * m);
    const gap = this.y - groundY;
    let springF = 0;
    const touching = gap < p.travelExtend;
    if (touching) springF = Math.max(0, m * GRAVITY - k * gap + c * (groundVy - this.vy));
    this.vy += (springF / m - GRAVITY) * dt;
    this.y += this.vy * dt;
    this.landingImpact = 0;
    const floor = groundY - p.travelCompress;
    if (this.y < floor) {
      if (this.vy < groundVy) {
        this.landingImpact = groundVy - this.vy;
        this.vy = groundVy;
      }
      this.y = floor;
    }
    const wasAirborne = this.airborne;
    this.airborne = this.y - groundY > p.travelExtend;
    if (this.airborne) this.airTime += dt;
    else if (wasAirborne) this.airTime = 0;
    this.loadFactor = touching ? clamp(springF / (m * GRAVITY), 0, 3) : 0;
    const onGround = !this.airborne;

    // ── 수직 하중: 중력·뱅크(a·n)·다운포스 ──
    const vh2 = this.vx * this.vx + this.vz * this.vz;
    const vh = Math.sqrt(vh2);
    const normalLoad = onGround ? this.loadFactor * m * Math.max(0, GRAVITY * q.ny + this.accelX * q.nx + this.accelZ * q.nz) : 0;
    const down = onGround ? p.downforceK * vh2 : 0;
    const L = p.cgToFront + p.cgToRear;
    const frontStatic = p.cgToRear / L;
    const longShift = (m * this.accelLong * p.cgHeight) / L;
    const front = Math.max(0, normalLoad * frontStatic - longShift + down * p.downforceFront);
    const rear = Math.max(0, normalLoad * (1 - frontStatic) + longShift + down * (1 - p.downforceFront));
    const dWf = (p.rollFront * m * this.accelLat * p.cgHeight) / p.trackFront;
    const dWr = ((1 - p.rollFront) * m * this.accelLat * p.cgHeight) / p.trackRear;
    const wh = this.wheels;
    wh[0]!.load = Math.max(0, front / 2 - dWf);
    wh[1]!.load = Math.max(0, front / 2 + dWf);
    wh[2]!.load = Math.max(0, rear / 2 - dWr);
    wh[3]!.load = Math.max(0, rear / 2 + dWr);

    // ── 기어·후진 ──
    const gb = this.gearbox;
    let throttle = clamp(input.throttle, 0, 1);
    let brake = clamp(input.brake, 0, 1);
    if (gb.gear >= 1 && u < 0.6 && brake > 0.5 && throttle < 0.1) {
      this.reverseTimer += dt;
      if (this.reverseTimer > 0.25) {
        gb.gear = -1;
        this.reverseTimer = 0;
      }
    } else if (gb.gear === -1 && throttle > 0.5 && u > -0.6) {
      gb.gear = 1;
    } else {
      this.reverseTimer = 0;
    }
    if (gb.gear === -1) [throttle, brake] = [brake, throttle];
    if (gb.gear >= 1) {
      if (assists.autoGear) gb.updateAuto(u, throttle, dt);
      else {
        if (input.shiftUp) gb.shiftUp();
        if (input.shiftDown) gb.shiftDown();
        gb.tick(dt);
      }
    }

    // ── 브레이크 탭 드리프트: 짧게 톡 쳤다 뗀 순간(또는 직후) 조향이 크게 꺾여 있으면 진입 보조를 건다 ──
    // AI(직접 조향)는 브레이크를 연속값으로 자주 끊어 밟으므로 사람 입력(키보드·패드)에만 쓴다.
    this.driftKick = Math.max(0, this.driftKick - dt / BRAKE_DRIFT.kickTime);
    // 뗀 그 스텝에는 늘 조향을 보고, 그 뒤로는 steerGrace 동안 더 기다린다(0이면 뗄 때 꺾여 있어야 한다).
    let released = false;
    if (gb.gear >= 1 && brake > 0.5) {
      this.brakeHeld += dt;
      this.tapGrace = 0;
    } else {
      released = this.brakeHeld > 0 && this.brakeHeld <= BRAKE_DRIFT.tapMax;
      if (released) this.tapGrace = BRAKE_DRIFT.steerGrace;
      this.brakeHeld = 0;
    }
    if (released || this.tapGrace > 0) {
      const steerHard = Math.abs(input.steer) >= BRAKE_DRIFT.minSteer;
      if (steerHard && assists.drift && input.steerMode !== 'direct' && onGround && u > BRAKE_DRIFT.minSpeed) {
        this.driftKick = 1;
        this.kickDir = -Math.sign(input.steer);
        this.tapGrace = 0;
      } else {
        this.tapGrace = Math.max(0, this.tapGrace - dt);
      }
    }
    if (!onGround || absU < 8) this.driftKick = 0;

    // ── 조향 ──
    let steerInput = input.steer;
    let delta: number;
    if (input.steerMode === 'direct') {
      delta = -clamp(steerInput, -1, 1) * p.maxSteer;
    } else {
      // 고속 점진 조향은 직진·코너의 톡 조향용. 드리프트 진입(핸드브레이크·브레이크 탭)·드리프트·미끄러짐 중(직전 스텝 기준)에는
      // 카운터스티어가 0을 지나 다시 차오를 때 늦지 않게 선형으로 낸다.
      const sliding = input.handbrake || this.driftKick > 0 || this.driftMode || this.drifting;
      steerInput = this.steering.update(steerInput, u, dt, input.steerMode === 'analog', !sliding);
      delta = -steerInput * p.maxSteer * steerLockFraction(u, DEFAULT_STEERING);
    }
    const frontLatVel = w + this.yawRate * p.cgToFront;
    const betaFront = DMath.atan2(frontLatVel, Math.max(absU, 0.5));
    this.bodySlipAngle = DMath.atan2(w, Math.max(absU, 1));
    this.drifting = onGround && absU > 8 && Math.abs(this.bodySlipAngle) > 0.17;
    // 드리프트는 핸드브레이크·브레이크 탭으로 시작했을 때만 '의도'로 본다. 그 밖의 미끄러짐은 안정성 보조가 잡는다.
    if ((input.handbrake || this.driftKick > 0) && absU > 8) this.driftIntent = 1.2;
    else if (this.drifting && this.driftIntent > 0) this.driftIntent = Math.max(this.driftIntent, 0.5);
    else if (!assists.traction && this.drifting && throttle > 0.7) this.driftIntent = 0.5;
    else this.driftIntent = Math.max(0, this.driftIntent - dt);
    const holdAngle = this.driftMode ? 0.07 : 0.1;
    this.driftMode = assists.drift && onGround && absU > 8 && this.driftIntent > 0 && Math.abs(this.bodySlipAngle) > holdAngle;
    if (this.driftMode) this.driftIntent = Math.max(this.driftIntent, 0.5);
    if (u > 4) {
      if (this.driftMode) {
        // 자동 카운터스티어: 앞바퀴를 진행 방향 쪽으로 끌어 준다.
        const pull = Math.abs(steerInput) > 0.1 ? 0.35 : 0.7;
        delta = lerp(delta, betaFront, pull);
      }
      if (assists.stability) {
        const lim = this.slipPeak * 1.15;
        delta = clamp(delta, betaFront - lim, betaFront + lim);
      }
    }
    delta = clamp(delta, -p.maxSteer * 1.2, p.maxSteer * 1.2);
    this.steerAngle = delta;

    // ── 엔진·구동력 ──
    const e = p.engine;
    let rpm: number;
    if (e.electric) {
      rpm = gb.rpmAt(u, 1);
    } else {
      rpm = gb.rpmAt(u, Math.max(1, gb.gear));
      if (gb.gear === 1 || gb.gear === -1) {
        const clutchRpm = lerp(e.idleRpm, p.launchRpm, throttle);
        if (rpm < clutchRpm) rpm = clutchRpm;
      }
      rpm = Math.max(rpm, e.idleRpm);
    }
    this.limiter = false;
    if (!e.electric && rpm >= e.redlineRpm) {
      this.limiterTimer = 0.05;
      this.limiter = true;
    }
    let torque = 0;
    if (!gb.shifting && this.limiterTimer <= 0) torque = p.peakTorque * torqueShape(rpm, e) * throttle;
    this.limiterTimer -= dt;
    if (throttle < 0.05 && absU > 1) {
      torque -= e.electric ? p.engineBrake * p.peakTorque * Math.min(1, absU / 10) : p.engineBrake * p.peakTorque * (rpm / e.redlineRpm);
    }
    let drive = torque * gb.forcePerTorque(gb.gear) * p.driveEfficiency;
    if (gb.gear === -1) drive = -drive;
    if (e.electric) {
      const over = (u - p.topSpeed) / (p.topSpeed * 0.01);
      if (over > -1 && drive > 0) drive *= clamp(-over, 0, 1);
    }
    if (gb.gear === -1 && u < -12 && drive < 0) drive = 0;
    this.nitroActive = input.nitro && this.nitro > 0 && throttle > 0.1 && gb.gear >= 1;
    if (this.nitroActive) {
      this.nitro = Math.max(0, this.nitro - p.nitroDrain * dt);
      if (drive > 0) drive *= 1 + p.nitroBoost;
    }
    // ESC: 과도한 오버스티어면 출력을 줄인다.
    if (assists.stability && !this.driftMode && Math.abs(this.bodySlipAngle) > 0.2 && drive > 0) drive *= 0.5;

    let frontShare = 0;
    if (p.drivetrain === 'AWD') frontShare = p.awdFrontShare;
    const driveWheel = [drive * frontShare * 0.5, drive * frontShare * 0.5, drive * (1 - frontShare) * 0.5, drive * (1 - frontShare) * 0.5];

    this.brakeRamp = approach(this.brakeRamp, brake, dt / p.brakeRampTime);
    const brakeTotal = this.brakeRamp * p.brakeForce;
    this.throttle = throttle;
    this.brake = this.brakeRamp;

    // ── 바퀴별 타이어 힘 ──
    const tq = DMath.hypot2(q.tx, q.tz) || 1;
    const tlx = q.tz / tq;
    const tlz = -q.tx / tq;
    const fwdDotLeft = fwdX * tlx + fwdZ * tlz;
    const leftDotLeft = leftX * tlx + leftZ * tlz;
    const nominal = (m * GRAVITY) / 4;
    let sumFx = 0;
    let sumFy = 0;
    let moment = 0;
    let frontSlip = 0;
    let rearSlip = 0;
    // 브레이크 탭 직후 잠깐 뒤 횡그립을 뺀다(앞으로 쏠린 하중 + 아케이드식 과장).
    const rearKick = 1 - (1 - BRAKE_DRIFT.rearGrip) * this.driftKick;

    // 1차: 바퀴별 미끄럼·노면·그립 한계
    const sc = this.scratch;
    for (let i = 0; i < 4; i++) {
      const wheel = wh[i]!;
      const isFront = i < 2;
      const steer = isFront ? delta : 0;
      wheel.steer = steer;
      const vxw = u - this.yawRate * wheel.y;
      const vyw = w + this.yawRate * wheel.x;
      const { sin: sn, cos: cs } = DMath.sincos(steer, SC);
      const vLong = vxw * cs + vyw * sn;
      const vLat = -vxw * sn + vyw * cs;
      const slip = -DMath.atan2(vLat, Math.max(Math.abs(vLong), 2));
      wheel.slipAngle = slip;
      if (isFront) frontSlip += slip / 2;
      else rearSlip += slip / 2;
      const lat = q.lateral + fwdDotLeft * wheel.x + leftDotLeft * wheel.y;
      wheel.surface = surfaceAt(track, q.index, lat);
      const sens = clamp(1 - p.loadSensitivity * (wheel.load / nominal - 1), 0.75, 1.15);
      const grip = SURFACES[wheel.surface].grip * env.gripScale * sens;
      const fyMax = p.muLat * (isFront ? 1 : p.rearGrip * rearKick) * (this.driftMode ? p.driftGrip : 1) * grip * wheel.load;
      const fxMaxBrake = p.muLong * grip * wheel.load;
      const fyRaw = fyMax * lateralCurve(slip, p.tire);
      sc.cs[i] = cs;
      sc.sn[i] = sn;
      sc.vLong[i] = vLong;
      sc.vLat[i] = vLat;
      sc.fyMax[i] = fyMax;
      sc.fxBrake[i] = fxMaxBrake;
      sc.fxDrive[i] = fxMaxDrive(fxMaxBrake, p.driveGrip);
      sc.fyRaw[i] = fyRaw;
      // 횡력을 지키고 남는 종방향 여유(마찰 타원)
      const latShare = fyRaw / Math.max(fyMax, 1);
      sc.margin[i] = Math.sqrt(Math.max(0, 1 - latShare * latShare));
    }

    // 2차: 구동력 배분. 트랙션 컨트롤은 앞바퀴에서 넘치는 몫을 뒤로 보낸다.
    const fx = sc.fx;
    let spillToRear = 0;
    for (let i = 0; i < 4; i++) {
      fx[i] = driveWheel[i]!;
      sc.spinning[i] = 0;
      if (fx[i]! <= 0) continue;
      if (assists.traction) {
        const floor = i < 2 ? 0 : this.driftMode ? 0.65 : 0.25;
        const cap = Math.max(sc.margin[i]!, floor) * sc.fxDrive[i]! * 0.98;
        if (fx[i]! > cap) {
          if (i < 2) spillToRear += fx[i]! - cap;
          fx[i] = cap;
        }
      }
    }
    if (spillToRear > 0) {
      for (const i of [2, 3]) {
        const cap = Math.max(sc.margin[i]!, this.driftMode ? 0.65 : 0.25) * sc.fxDrive[i]! * 0.98;
        fx[i] = Math.min(cap, fx[i]! + spillToRear / 2);
      }
    }
    for (let i = 0; i < 4; i++) if (fx[i]! > sc.fxDrive[i]! * 1.02) sc.spinning[i] = 1;

    // 3차: 제동·핸드브레이크 → 마찰 타원으로 합성 → 차체 힘
    for (let i = 0; i < 4; i++) {
      const wheel = wh[i]!;
      const isFront = i < 2;
      if (!onGround) {
        wheel.usage = 0;
        wheel.skid = 0;
        wheel.locked = false;
        wheel.spinning = false;
        wheel.spinRate = damp(wheel.spinRate, 0, 0.5, dt);
        wheel.spin += wheel.spinRate * dt;
        continue;
      }
      const vLong = sc.vLong[i]!;
      const fxMaxBrake = sc.fxBrake[i]!;
      let fyRaw = sc.fyRaw[i]!;
      let f = fx[i]!;
      let brakeF = brakeTotal * (isFront ? p.brakeBias : 1 - p.brakeBias) * 0.5;
      let locked = false;
      const handbrake = !isFront && input.handbrake;
      if (handbrake) brakeF = Math.max(brakeF, fxMaxBrake * 1.5);
      if (brakeF > 0) {
        if (Math.abs(vLong) < 0.25) {
          const hold = Math.min(brakeF, (Math.abs(vLong) / dt) * (m / 4));
          f -= Math.sign(vLong) * hold;
        } else {
          let applied = brakeF;
          if (handbrake) {
            locked = true;
            applied = fxMaxBrake * 0.65;
            fyRaw *= 0.28;
          } else if (assists.abs) {
            // ABS는 조향용 횡력 여유를 남기고, 뒤는 조금 덜 잡아(EBD) 브레이킹 중 꽁무니가 돌지 않게 한다.
            const cap = fxMaxBrake * Math.max(0.3, sc.margin[i]!) * (isFront ? 0.98 : 0.86);
            applied = Math.min(applied, cap);
          } else if (applied > fxMaxBrake) {
            locked = true;
            applied = fxMaxBrake * 0.8;
            fyRaw *= 0.25;
          }
          f -= Math.sign(vLong) * applied;
        }
      }

      combineEllipse(f, fyRaw, f > 0 ? sc.fxDrive[i]! : fxMaxBrake, sc.fyMax[i]!, this.force);
      let fxOut = this.force.fx;
      const fyOut = this.force.fy;
      if (Math.abs(vLong) > 0.1) fxOut -= Math.sign(vLong) * SURFACES[wheel.surface].rolling * wheel.load;

      const cs = sc.cs[i]!;
      const sn = sc.sn[i]!;
      const fcx = fxOut * cs - fyOut * sn;
      const fcy = fxOut * sn + fyOut * cs;
      sumFx += fcx;
      sumFy += fcy;
      moment += wheel.x * fcy - wheel.y * fcx;

      const spinning = sc.spinning[i] === 1;
      wheel.usage = this.force.usage;
      wheel.locked = locked;
      wheel.spinning = spinning;
      const slideSpeed = Math.abs(sc.vLat[i]!) + (locked ? Math.abs(vLong) : 0) + (spinning ? 6 : 0);
      wheel.skid = clamp((this.force.usage - 0.8) / 0.2, 0, 1) * clamp(slideSpeed / 4, 0, 1);
      const roll = locked ? 0 : vLong / p.wheelRadius + (spinning ? 25 : 0);
      wheel.spinRate = roll;
      wheel.spin += roll * dt;
      wheel.compression = (wheel.load - nominal) / (k / 4) + (this.y - groundY < 0 ? groundY - this.y : 0);
    }
    this.frontSlipAngle = frontSlip;
    this.rearSlipAngle = rearSlip;
    this.tireLateralForce = sumFy;

    // 저속 안정화: 거의 멈춘 차가 옆으로 미끄러지거나 도는 것을 막는다.
    if (onGround && absU < 3) {
      const s = (3 - absU) / 3;
      sumFy -= w * m * 4 * s;
      moment -= this.yawRate * p.inertiaYaw * 4 * s;
    }

    // ── 안정성·드리프트 보조(요 모멘트) ──
    if (onGround && absU > 5) {
      const beta = this.bodySlipAngle;
      // 드리프트 보조: 핸드브레이크 + 조향이면 꽁무니를 돌려 주는 초기 회전을 더한다(키보드용).
      if (assists.drift && input.handbrake && absU > 8 && Math.abs(delta) > 0.05) moment += Math.sign(delta) * p.inertiaYaw * 1.8;
      if (this.driftKick > 0) {
        // 브레이크 탭: 꺾은 쪽으로 꽁무니를 돌리는 요. 그쪽으로 충분히 돌았으면 그만 건다.
        const turned = -this.kickDir * beta;
        moment += this.kickDir * p.inertiaYaw * BRAKE_DRIFT.yawAccel * this.driftKick * clamp(1 - turned / BRAKE_DRIFT.yawFade, 0, 1);
      }
      if (assists.stability && !input.handbrake && !this.driftMode && this.driftKick <= 0) {
        // ESC: 조향각·속도로 기대되는 요레이트보다 더 돌면(오버스티어) 그만큼 되돌린다.
        const wheelbase = p.cgToFront + p.cgToRear;
        // 정상 선회에서 낼 수 있는 횡가속도 → 요레이트 한계.
        const limit = (p.muLat * p.latEfficiency * GRAVITY * 1.06) / absU;
        const target = clamp((u * delta) / (wheelbase + 0.0015 * u * u), -limit, limit);
        const over = Math.abs(this.yawRate) > Math.abs(target) + 0.015 || this.yawRate * target < -0.0016;
        if (over) moment -= (this.yawRate - target) * p.inertiaYaw * 20;
        // 큰 미끄럼(11° 이상)은 추가로 되돌린다.
        if (Math.abs(beta) > 0.2 && beta * this.yawRate < 0) moment += (beta - Math.sign(beta) * 0.2) * p.inertiaYaw * 22;
      }
      if (this.driftMode) {
        // 드리프트 각을 30~40° 근처로 붙잡는다: 커지는 속도를 줄이고, 한계를 넘으면 되돌린다.
        const betaRate = (beta - this.prevBeta) / dt;
        if (Math.abs(beta) > 0.4 && Math.sign(betaRate) === Math.sign(beta)) moment += betaRate * p.inertiaYaw * 0.9;
        const lim = 0.62;
        if (Math.abs(beta) > lim) moment += (beta - Math.sign(beta) * lim) * p.inertiaYaw * 70;
        // 각 유지: dir = 차가 도는 쪽(+1 왼쪽), into = 그쪽으로 꺾은 정도(-1 반대 ~ 1 안쪽).
        // 조금만 꺾어도 각이 꽤 남도록 오목하게 잇는다(키보드는 끝까지 꺾으면 30°).
        const dir = beta < 0 ? 1 : -1;
        const into = clamp(-steerInput * dir, -1, 1);
        const power = input.handbrake || this.driftKick > 0 ? 1 : throttle;
        const goal = into >= 0 ? DRIFT_HOLD.angle * into * (2 - into) * power : DRIFT_HOLD.counter * -into;
        const slideRate = -dir * betaRate;
        moment += dir * p.inertiaYaw * (DRIFT_HOLD.kp * (goal - Math.abs(beta)) - DRIFT_HOLD.kd * slideRate);
        sumFx += m * DRIFT_HOLD.push * Math.abs(DMath.sin(beta)) * throttle;
      }
    }

    // ── 적분 ──
    let fwX = sumFx * fwdX + sumFy * leftX;
    let fwZ = sumFx * fwdZ + sumFy * leftZ;
    const drag = p.dragK * (env.dragScale ?? 1) * vh;
    fwX -= drag * this.vx;
    fwZ -= drag * this.vz;
    fwX += normalLoad * q.nx;
    fwZ += normalLoad * q.nz;
    const ax = fwX / m;
    const az = fwZ / m;
    this.vx += ax * dt;
    this.vz += az * dt;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    if (onGround) this.yawRate += (moment / p.inertiaYaw) * dt;
    else this.yawRate *= DMath.exp(-0.6 * dt);
    this.yaw += this.yawRate * dt;
    this.accelX = ax;
    this.accelZ = az;

    const feltLong = (sumFx - drag * u) / m;
    const feltLat = (sumFy - drag * w) / m;
    this.accelLong = damp(this.accelLong, feltLong, 16, dt);
    this.accelLat = damp(this.accelLat, feltLat, 16, dt);

    // 정지 직전 미세 떨림 제거
    if (onGround && throttle < 0.02 && vh < 0.04 && Math.abs(this.yawRate) < 0.02) {
      const slope = DMath.hypot2(q.nx, q.nz) * GRAVITY;
      if (slope < 0.05 || brake > 0.1 || input.handbrake) {
        this.vx = 0;
        this.vz = 0;
        this.yawRate = 0;
      }
    }

    const nu = this.vx * fwdX + this.vz * fwdZ;
    this.speed = nu;
    this.lateralSpeed = this.vx * leftX + this.vz * leftZ;
    this.rpm = damp(this.rpm, gb.shifting ? this.rpm : rpm, 30, dt);

    // ── 렌더용 차체 움직임(감쇠가 약한 스프링 → 출렁임) ──
    const pitchTarget = clamp(this.accelLong * 0.0042, -0.07, 0.07);
    const rollTarget = clamp(this.accelLat * 0.0055, -0.09, 0.09);
    const omega = 2 * Math.PI * 1.6;
    this.pitchVel += (omega * omega * (pitchTarget - this.bodyPitch) - 2 * 0.35 * omega * this.pitchVel) * dt;
    this.bodyPitch += this.pitchVel * dt;
    this.rollVel += (omega * omega * (rollTarget - this.bodyRoll) - 2 * 0.35 * omega * this.rollVel) * dt;
    this.bodyRoll += this.rollVel * dt;
    this.prevBeta = this.bodySlipAngle;
  }
}
