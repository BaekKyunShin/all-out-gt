import { clamp } from '../../core/math';
import { DMath } from '../math/detMath';
import type { Track } from '../track/track';
import { steadyStateLateralG } from '../vehicle/calibrate';
import { GRAVITY } from '../vehicle/params';
import type { DriverInput } from '../vehicle/types';
import type { Vehicle } from '../vehicle/vehicle';
import { purePursuitSteer } from './purePursuit';
import { speedProfile, type RacingLine } from './racingLine';

export interface AiOptions {
  /** 실력: 목표 속도 배수(0.8 느림 ~ 1 한계). */
  pace: number;
  /** 차마다 다른 버릇(추월 방향 등)을 정하는 시드. */
  seed?: number;
  /** 날씨 그립 배수. */
  gripScale?: number;
}

/**
 * 상대 실력(목표 속도 배수, u = 0~1 난수): 한계의 82~92%로 조금씩 다르게 — 매번 같은 순서로 끝나지 않게.
 * 사용자 피드백(2026-12-05) "상대가 다소 어렵다"로 90~99%에서 낮췄다.
 */
export function rivalPace(u: number): number {
  return 0.82 + u * 0.1;
}

/** 앞차를 의식하는 거리(m). 빨리 다가갈수록 더 멀리 본다(옆으로 비켜 서는 데 2초 남짓 걸린다). */
const LOOK_TRAFFIC = 38;
const LOOK_TIME = 2.6;
const LOOK_MAX = 180;
/** 비켜 지나갈 때 두 차 옆면 사이 여유(m). */
const PASS_CLEARANCE = 1.3;
/**
 * 멈췄거나 거꾸로 오는 차 쪽으로는 이 속도(m/s)까지만 줄이고 서지는 않는다.
 * 서 버리면 옆으로 비켜 갈 수도 없어(차선을 바꾸려면 앞으로 가야 한다) 뒤차까지 줄줄이 멈춰 섰다.
 */
const CRAWL = 4;
/** 막힌 차에 다가갈 때 쓰는 감속도(m/s²)와 남겨 둘 범퍼 간격(m). */
const APPROACH_DECEL = 6;
const FOLLOW_GAP = 4;
/** 달리는 앞차에는 이만큼(m/s) 더 빠르게 다가가도 된다(따라붙어 앞지를 틈). 바짝 붙으면 아래 따라가기 규칙이 속도를 맞춘다. */
const PASS_SURPLUS = 10;
/** 가고 싶은데 이만큼(초) 앞으로 못 나가면 후진, 후진은 이만큼(초). */
const STUCK_TIME = 1.2;
const REVERSE_TIME = 2.2;
/** 후진 속도(m/s): 천천히 몇 m만 물러나 틈을 만든다. */
const REVERSE_SPEED = 3.5;

/** DMath.sincos가 채우는 자리(부른 바로 뒤에 읽는다). */
const SC = { sin: 0, cos: 0 };

/**
 * 다른 차 o가 내 차 v의 옆 방향으로 덮는 반폭(m): 나란히 달리면 차폭의 반, 나에 대해 가로로 서 있으면 차 길이의 반.
 * 두 차의 각도 차이로 잰다(코너에서 같이 기울어 달리는 차는 차폭 그대로).
 */
function sideSpan(o: Vehicle, v: Vehicle): number {
  const { sin, cos } = DMath.sincos(o.yaw - v.yaw, SC);
  return Math.abs(o.params.halfLength * sin) + Math.abs(o.params.halfWidth * cos);
}

/** 다른 차 o가 내 차 v의 앞뒤 방향으로 덮는 반길이(m). */
function lengthSpan(o: Vehicle, v: Vehicle): number {
  const { sin, cos } = DMath.sincos(o.yaw - v.yaw, SC);
  return Math.abs(o.params.halfLength * cos) + Math.abs(o.params.halfWidth * sin);
}

/**
 * 앞차 o의 속도를 내 차 v 기준으로(m/s): 같은 쪽으로 달리면 o의 속력 그대로, 크게 꺾여 있거나(60° 넘게) 마주 오면
 * 내 진행 방향 성분(서 있거나 가로로 가면 ≈0, 마주 오면 −). 같은 쪽으로 달리는 차까지 방향 성분으로 재면
 * 코너에서 각도만큼 느려 보여 뒤에서 괜히 물러나 앞지르지 못했다.
 */
function speedToward(o: Vehicle, v: Vehicle): number {
  const { sin, cos } = DMath.sincos(v.yaw, SC);
  const toward = o.vx * sin + o.vz * cos;
  return toward > 0.5 * Math.abs(o.speed) ? o.speed : toward;
}

/** 트랙 진행 방향 속도(m/s): 역주행이면 음수. */
function alongSpeed(v: Vehicle): number {
  const h = DMath.hypot2(v.q.tx, v.q.tz) || 1;
  return (v.vx * v.q.tx + v.vz * v.q.tz) / h;
}

/**
 * AI 운전자: 레이싱 라인을 앞을 보며 따라가고(조향), 차에 맞춘 목표 속도로 가속·제동하며,
 * 앞차가 느리면 옆으로 비켜 추월하고 막히면 속도를 맞춘다. 벽이나 차에 막혀 못 나가면 후진해서 빠져나온다.
 * 사람과 같은 입력만 만든다.
 */
export class AiDriver {
  /** 레이싱 라인에서 옆으로 비킨 거리(m, 왼쪽 +). */
  lane = 0;
  private laneTarget = 0;
  private readonly track: Track;
  private readonly line: RacingLine;
  private readonly vehicle: Vehicle;
  private readonly pace: number;
  private readonly speed: Float32Array;
  private readonly sideBias: number;
  /** 가고 싶은데 앞으로 못 나간 시간(초)과 남은 후진 시간(초). */
  private stuck = 0;
  private reverse = 0;

  constructor(track: Track, line: RacingLine, vehicle: Vehicle, opts: AiOptions) {
    this.track = track;
    this.line = line;
    this.vehicle = vehicle;
    this.pace = opts.pace;
    this.sideBias = (opts.seed ?? 0) % 2 === 0 ? 1 : -1;
    const p = vehicle.params;
    const grip = opts.gripScale ?? 1;
    // 차가 실제로 낼 수 있는 선회·제동 가속도에 여유를 두고 목표 속도를 만든다.
    this.speed = speedProfile(track, line.curvature, {
      lateralAccel: steadyStateLateralG(p) * GRAVITY * grip * 0.94,
      brakeAccel: Math.min(p.brakeForce / p.mass, p.muLong * GRAVITY) * grip * 0.8,
      topSpeed: p.topSpeed,
      crest: line.crest,
    });
  }

  /** 후진 중이거나 후진을 마치고 전진 기어로 돌아가는 중. */
  private recovering(): boolean {
    return this.reverse > 0 || this.vehicle.gearbox.gear < 0;
  }

  /** 앞뒤 거리(m, 앞 +)를 트랙 길이 기준으로 접어서 구한다. */
  private along(other: Vehicle): number {
    const L = this.track.length;
    let d = other.q.s - this.vehicle.q.s;
    if (d > L / 2) d -= L;
    if (d < -L / 2) d += L;
    return d;
  }

  update(dt: number, others: readonly Vehicle[], input: DriverInput): void {
    const v = this.vehicle;
    const track = this.track;
    const n = track.count;
    const i = Math.max(0, v.q.index);
    const speedNow = Math.abs(v.speed);
    /** 조향이 바라보는 앞 점. 비킬 거리도 여기서 잰다: 내 자리의 주행선으로 재면, 주행선이 옆으로 빠르게 옮겨 가는 급커브에서 덜 비킨 채 앞차에 코를 댄다. */
    const look = clamp(7 + speedNow * 0.42, 8, 38);
    const j = (i + Math.round(look / track.spacing)) % n;

    // ── 교통: 앞길을 막은 차(느리거나 멈췄거나 거꾸로 오는 차). 차가 실제로 덮는 폭으로 본다 ──
    let blocker: Vehicle | undefined;
    let blockerGap = Infinity;
    let blockerReach = 0;
    let blockerSpeed = 0;
    for (const o of others) {
      if (o === v) continue;
      const d = this.along(o);
      if (d <= 0) continue;
      const oSpeed = speedToward(o, v);
      if (d > clamp((v.speed - oSpeed) * LOOK_TIME, LOOK_TRAFFIC, LOOK_MAX)) continue;
      const reach = sideSpan(o, v) + v.params.halfWidth;
      if (Math.abs(o.q.lateral - v.q.lateral) > reach + 0.6) continue;
      if (d < blockerGap) {
        blocker = o;
        blockerGap = d;
        blockerReach = reach;
        blockerSpeed = oSpeed;
      }
    }
    if (blocker && v.speed > blockerSpeed - 0.5) {
      // 길이 넓은 쪽(벽에서 먼 쪽)으로 비켜 선다.
      const hw = track.halfWidth[i]! - 1.4;
      const left = blocker.q.lateral + blockerReach + PASS_CLEARANCE;
      const right = blocker.q.lateral - blockerReach - PASS_CLEARANCE;
      const leftRoom = hw - left;
      const rightRoom = right + hw;
      let side = leftRoom > rightRoom ? 1 : -1;
      if (Math.abs(leftRoom - rightRoom) < 0.5) side = this.sideBias;
      const want = clamp(side > 0 ? left : right, -hw, hw);
      this.laneTarget = want - this.line.offset[j]!;
    } else {
      // 옆이나 뒤에, 또는 다가가는 앞에 차가 남아 있어 주행선으로 돌아가면 겹치면 아직 돌아가지 않는다.
      let alongside = false;
      for (const o of others) {
        if (o === v) continue;
        const d = this.along(o), near = lengthSpan(o, v) + v.params.halfLength + 2.3, closing = v.speed - speedToward(o, v);
        if (d < -near || d > (closing > 1 ? clamp(closing * LOOK_TIME, LOOK_TRAFFIC, LOOK_MAX) : near)) continue;
        if (Math.abs(o.q.lateral - this.line.offset[Math.max(0, o.q.index)]!) < sideSpan(o, v) + v.params.halfWidth + 0.2) alongside = true;
      }
      // 빠져나오는 중(후진)에는 비켜 서려던 쪽을 잊지 않는다.
      if (!alongside && !this.recovering()) this.laneTarget = 0;
    }
    this.lane += clamp(this.laneTarget - this.lane, -2.2 * dt, 2.2 * dt);

    // ── 조향: 앞을 보며 주행선(+차선) 위 점을 향한다 ──
    const hwj = track.halfWidth[j]! - 1.3;
    const lateral = clamp(this.line.offset[j]! + this.lane, -hwj, hwj);
    input.steerMode = 'direct';
    input.steer = purePursuitSteer(v, track, look, lateral);

    // ── 속도: 조금 앞의 목표 속도 × 실력. 주행선을 벗어나면 조금 느리게, 막히면 앞차에 맞춘다 ──
    const lead = (i + Math.max(3, Math.round((speedNow * 0.3) / track.spacing))) % n;
    let target = this.speed[lead]! * this.pace * (1 - Math.min(0.05, Math.abs(this.lane) * 0.012));
    if (blocker && Math.abs(blocker.q.lateral - v.q.lateral) < blockerReach + 0.2) {
      // 아직 겹치면: 범퍼 간격을 남기고 앞차 속도 + 여유(멈춘·거꾸로 오는 차면 기어가는 속도)로 줄일 수 있게 다가간다.
      const bumper = blockerGap - lengthSpan(blocker, v) - v.params.halfLength;
      const vb = blockerSpeed > CRAWL ? blockerSpeed + PASS_SURPLUS : CRAWL;
      let limit = Math.sqrt(vb * vb + 2 * APPROACH_DECEL * Math.max(0, bumper - FOLLOW_GAP));
      if (blockerSpeed > CRAWL && blockerGap < 16) limit = Math.min(limit, blockerSpeed - 0.6 + (blockerGap - 9) * 0.3);
      target = Math.min(target, limit);
    }
    const err = target - v.speed;
    // 미끄러지면 스로틀을 줄인다. 아주 느릴 때(돌아서기·빠져나오기)는 미끄럼각이 크게 나와도 줄이지 않는다.
    const slipCut = 1 - clamp(1 - (Math.abs(v.bodySlipAngle) - 0.06) / 0.08, 0.15, 1);
    input.throttle = clamp(err * 0.45 + 0.05, 0, 1) * (1 - slipCut * clamp((speedNow - 4) / 6, 0, 1));
    input.brake = clamp(-err * 0.28, 0, 1);
    input.handbrake = false;
    input.shiftUp = false;
    input.shiftDown = false;

    // ── 니트로: 앞 150m가 직선이고 아직 빨라질 수 있을 때 ──
    let straight = v.nitro > 0.2 && err > 4;
    for (let d = 0; straight && d < 150; d += 10) {
      const k = (i + Math.round(d / track.spacing)) % n;
      if (Math.abs(this.line.curvature[k]!) > 0.004) straight = false;
    }
    input.nitro = straight;

    // ── 빠져나오기: 가고 싶은데 앞으로 못 나가면(벽·차에 막힘, 돌아섬) 반대로 꺾고 후진한다 ──
    if (this.reverse > 0) {
      this.reverse -= dt;
      input.throttle = 0;
      // 후진 기어가 들어갈 때까지 브레이크를 꾹, 들어가면(브레이크 = 후진 가속) 천천히 물러난다.
      input.brake = v.gearbox.gear < 0 ? clamp((REVERSE_SPEED + v.speed) * 0.6, 0, 1) : 1;
      // 반대로 크게 꺾어 물러나며 코를 가려는 쪽으로 돌려 둔다(다시 나갈 때 옆으로 비킬 각을 만든다).
      input.steer = clamp(-2 * input.steer, -1, 1);
      input.nitro = false;
      return;
    }
    // 후진을 마치고 아직 뒤로 구르는 중: 스로틀을 끝까지 밟아 멈추고(후진 기어에선 브레이크) 전진 기어로 바꾼다.
    // 뒤로 구르는 동안은 조향도 반대로(그대로 두면 돌려 놓은 차 방향을 되돌린다).
    if (v.gearbox.gear < 0) {
      input.throttle = 1;
      input.brake = 0;
      if (v.speed < 0) input.steer = -input.steer;
    }
    // 가고 싶은데(목표 속도가 기어가는 속도 이상) 못 나가는 시간. 멈춘 차에 닿아 기어가는 중이어도 센다.
    this.stuck = v.gearbox.gear > 0 && target >= CRAWL && alongSpeed(v) < 1 ? this.stuck + dt : 0;
    if (this.stuck > STUCK_TIME) {
      this.stuck = 0;
      this.reverse = REVERSE_TIME;
    }
  }
}
