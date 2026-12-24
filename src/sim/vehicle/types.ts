import type { Outline } from '../collision/outline';
import type { EngineSpec } from './powertrain';
import type { TireShape } from './tire';

export type Drivetrain = 'RWD' | 'AWD';
export type EngineLayout = 'FR' | 'MR' | 'RR';
export type CarClass = 'B' | 'A' | 'S';
export type EngineSound = 'rotary' | 'v8-cross' | 'v8-flat' | 'i6' | 'v6' | 'v10' | 'v12' | 'w16' | 'f6' | 'electric';

/** 차량 원본 데이터(실제 차 기반 + 게임 목표 성능). */
export interface CarSpec {
  id: string;
  brand: string;
  model: string;
  /** 좁은 칸(기록 화면의 기록 도전 칸)에 쓰는 짧은 이름: 흔히 부르는 이름(「Ferrari 812」 「Aventador」 「911 GT3 RS」). */
  shortName: string;
  carClass: CarClass;
  layout: EngineLayout;
  drivetrain: Drivetrain;
  engine: EngineSpec & { sound: EngineSound; label: string; powerHp: number };
  massKg: number;
  /** 앞축 하중 비율(0~1). */
  weightFront: number;
  dims: {
    length: number;
    width: number;
    height: number;
    wheelbase: number;
    trackFront: number;
    trackRear: number;
    wheelRadius: number;
  };
  gears: number;
  shiftTime: number;
  /** 게임 목표 성능. 시뮬레이션이 ±5% 안에서 맞춘다. */
  targets: { topSpeedKmh: number; zeroTo100: number; lateralG: number; brake100m: number };
  /** downforce200: 200km/h에서의 다운포스(N). */
  aero: { downforce200: number; frontShare: number };
  handling: {
    steerLockDeg: number;
    /** 타이어 곡선 날카로움(Pacejka B). 클수록 반응이 빠르고 한계가 좁다. */
    tireB: number;
    /** 뒤 그립 / 앞 그립. 1보다 작으면 오버스티어 성향. */
    rearGrip: number;
    /** 앞축이 받는 횡하중 이동 비율. 클수록 언더스티어 성향. */
    rollFront: number;
    awdFrontShare?: number;
  };
}

/** 시뮬레이션에 쓰는 물리 상수(스펙 + 보정 결과). */
export interface VehicleParams {
  mass: number;
  inertiaYaw: number;
  cgToFront: number;
  cgToRear: number;
  cgHeight: number;
  trackFront: number;
  trackRear: number;
  wheelRadius: number;
  /** 벽에 부딪히는 네모의 반 길이 · 반 폭(m). */
  halfLength: number;
  halfWidth: number;
  /** 차끼리 부딪히는 모양. 기록 도전(다른 차가 없다)에는 쓰지 않아 물리 입력 지문에서 뺀다. */
  outline: Outline;
  muLat: number;
  /** 정상 선회에서 실제로 쓰는 횡그립 비율(하중 이동·하중 민감도 손실 반영). 안정성 보조의 요레이트 한계에 쓴다. */
  latEfficiency: number;
  /** 드리프트 모드에서 횡그립 배수(코너 접지력을 올려도 미끄러지는 동안 속도를 잃는 정도는 그대로 두려고). */
  driftGrip: number;
  muLong: number;
  /** 구동 시 종방향 그립 배수(론치 컨트롤 효과). */
  driveGrip: number;
  rearGrip: number;
  tire: TireShape;
  loadSensitivity: number;
  rollFront: number;
  engine: EngineSpec;
  peakTorque: number;
  drivetrain: Drivetrain;
  awdFrontShare: number;
  gearSpeeds: number[];
  shiftTime: number;
  driveEfficiency: number;
  launchRpm: number;
  topSpeed: number;
  engineBrake: number;
  dragK: number;
  downforceK: number;
  downforceFront: number;
  brakeForce: number;
  brakeBias: number;
  brakeRampTime: number;
  maxSteer: number;
  springFreq: number;
  springDamping: number;
  travelExtend: number;
  travelCompress: number;
  nitroBoost: number;
  nitroDrain: number;
}

export interface DriverInput {
  throttle: number;
  brake: number;
  /** +1 = 오른쪽. */
  steer: number;
  handbrake: boolean;
  nitro: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
  /**
   * keyboard: 조향 필터 + 속도별 조향 제한, analog: 필터 없이 속도별 제한만(게임패드),
   * direct: steer × 최대 조향각 그대로(AI).
   */
  steerMode: SteerMode;
}

export type SteerMode = 'keyboard' | 'analog' | 'direct';

export interface Assists {
  stability: boolean;
  traction: boolean;
  abs: boolean;
  drift: boolean;
  autoGear: boolean;
}

export const FULL_ASSISTS: Assists = { stability: true, traction: true, abs: true, drift: true, autoGear: true };
export const NO_ASSISTS: Assists = { stability: false, traction: false, abs: false, drift: false, autoGear: true };

export function emptyInput(): DriverInput {
  return { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false, shiftUp: false, shiftDown: false, steerMode: 'keyboard' };
}
