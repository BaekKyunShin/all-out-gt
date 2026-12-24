import { CAR_OUTLINES } from '../../data/carOutlines';
import { boxOutline, outlineFrom } from '../collision/outline';
import { gearRedlineSpeeds, torqueShape } from './powertrain';
import type { CarSpec, VehicleParams } from './types';

export const GRAVITY = 9.81;
const DEG = Math.PI / 180;
const HP = 745.7;

function firstGearFraction(gears: number): number {
  if (gears <= 1) return 1;
  if (gears <= 5) return 0.32;
  if (gears === 6) return 0.3;
  if (gears === 7) return 0.28;
  return 0.25;
}

/** 스펙에서 물리 상수 초기값을 만든다. 성능 목표 맞춤은 calibrate()가 한다. */
export function deriveParams(spec: CarSpec): VehicleParams {
  const d = spec.dims;
  const m = spec.massKg;
  const L = d.wheelbase;
  const cgToRear = L * spec.weightFront;
  const cgToFront = L - cgToRear;
  const inertiaScale = spec.layout === 'MR' ? 0.92 : spec.layout === 'RR' ? 1.05 : 1;
  const topSpeed = spec.targets.topSpeedKmh / 3.6;
  const e = spec.engine;
  const half = CAR_OUTLINES[spec.id];
  const peakPower = e.powerHp * HP;
  const omegaP = (e.peakPowerRpm * Math.PI) / 30;
  const peakTorque = peakPower / omegaP / torqueShape(e.peakPowerRpm, e);
  const vRef = 200 / 3.6;
  const v100 = 100 / 3.6;
  const brakeDecel = (v100 * v100) / (2 * spec.targets.brake100m);

  return {
    mass: m,
    inertiaYaw: ((m * (d.length * d.length + d.width * d.width)) / 12) * inertiaScale,
    cgToFront,
    cgToRear,
    cgHeight: d.height * 0.37,
    trackFront: d.trackFront,
    trackRear: d.trackRear,
    wheelRadius: d.wheelRadius,
    halfLength: d.length / 2,
    halfWidth: d.width / 2,
    outline: half ? outlineFrom(half) : boxOutline(d.length / 2, d.width / 2),
    muLat: spec.targets.lateralG,
    latEfficiency: 1,
    driftGrip: 1,
    muLong: brakeDecel / GRAVITY,
    driveGrip: 1,
    rearGrip: spec.handling.rearGrip,
    tire: { B: spec.handling.tireB, C: 1.3, E: 0.3 },
    loadSensitivity: 0.08,
    rollFront: spec.handling.rollFront,
    engine: {
      electric: e.electric,
      cylinders: e.cylinders,
      idleRpm: e.idleRpm,
      redlineRpm: e.redlineRpm,
      peakTorqueRpm: e.peakTorqueRpm,
      peakPowerRpm: e.peakPowerRpm,
      turbo: e.turbo,
    },
    peakTorque,
    drivetrain: spec.drivetrain,
    awdFrontShare: spec.handling.awdFrontShare ?? 0,
    gearSpeeds: gearRedlineSpeeds(spec.gears, topSpeed * 1.08, firstGearFraction(spec.gears)),
    shiftTime: spec.shiftTime,
    driveEfficiency: 0.88,
    launchRpm: e.electric ? 0 : e.redlineRpm * (e.turbo ? 0.55 : 0.65),
    topSpeed,
    engineBrake: e.electric ? 0.08 : 0.14,
    dragK: (peakPower * 0.88) / (topSpeed * topSpeed * topSpeed),
    downforceK: spec.aero.downforce200 / (vRef * vRef),
    downforceFront: spec.aero.frontShare,
    brakeForce: m * GRAVITY * 1.8,
    brakeBias: 0.62,
    brakeRampTime: 0.12,
    maxSteer: spec.handling.steerLockDeg * DEG,
    springFreq: 1.8,
    springDamping: 0.45,
    travelExtend: 0.1,
    travelCompress: 0.08,
    nitroBoost: 0.35,
    nitroDrain: 0.22,
  };
}
