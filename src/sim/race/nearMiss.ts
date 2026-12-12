import { clamp } from '../../core/math';
import { DMath } from '../math/detMath';

/** 판정에 필요한 차 상태(Vehicle이 그대로 맞는다). 전방 = (sin yaw, cos yaw), 왼쪽 = (cos yaw, −sin yaw). */
export interface NearMissBody {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  params: { halfLength: number; halfWidth: number };
}

/** 아슬아슬하게 앞지른 순간. */
export interface NearMissEvent {
  /** others 배열에서 그 차의 번호. */
  index: number;
  /** 옆을 지날 때 가장 가까웠던 차체 사이 틈(m). */
  gap: number;
  /** 그때 앞지른 상대 속도(m/s, 양수). */
  relSpeed: number;
  /** 그때 내 속도(m/s). */
  speed: number;
  /** 상대 차가 내 어느 쪽으로 지나갔나. */
  side: 'left' | 'right';
}

export interface NearMissOptions {
  /** 이 틈(m) 안쪽으로 스쳐야 한다. */
  maxGap: number;
  /** 내 속도가 이 이상(m/s)이어야 한다. */
  minSpeed: number;
  /** 앞지르는 상대 속도가 이 이상(m/s)이어야 한다(나란히 달리다 겨우 앞선 것은 빼려고). */
  minRelSpeed: number;
  /** 같은 차로 다시 세기까지 기다리는 시간(초). */
  cooldown: number;
}

export const NEAR_MISS: NearMissOptions = { maxGap: 1.5, minSpeed: 100 / 3.6, minRelSpeed: 3, cooldown: 4 };

/** DMath.sincos가 채우는 자리(부른 바로 뒤에 읽는다). */
const SC = { sin: 0, cos: 0 };

/** 앞뒤·옆으로 이보다 멀면 지켜보지 않는다(m). */
const FAR_ALONG = 40;
const FAR_SIDE = 6;
/** 부딪힌 뒤 이 시간(초) 안에 끝난 추월은 무효. */
const TOUCH_MEMORY = 2;

const NONE = 0;
const AHEAD = 1;
const ALONGSIDE = 2;
const BEHIND = 3;

/**
 * 니어미스 판정: 상대 차가 내 앞에서 옆을 거쳐 뒤로 빠지는 동안(=내가 앞지르는 동안) 가장 가까웠던 차체 틈을 재고,
 * 다 지나간 순간 틈·속도·상대 속도가 조건에 맞고 부딪히지 않았으면 한 번 알린다. 물리 스텝마다 부른다.
 */
export class NearMissDetector {
  private readonly opts: NearMissOptions;
  private state = new Uint8Array(0);
  private minGap = new Float64Array(0);
  private speedAt = new Float64Array(0);
  private relAt = new Float64Array(0);
  private sideAt = new Int8Array(0);
  private dirty = new Uint8Array(0);
  private touch = new Float64Array(0);
  private cool = new Float64Array(0);

  constructor(opts: Partial<NearMissOptions> = {}) {
    this.opts = { ...NEAR_MISS, ...opts };
  }

  /** 레이스를 다시 시작하면 진행 중이던 추월·쿨다운을 잊는다. */
  reset(): void {
    this.state = new Uint8Array(0);
  }

  private resize(n: number): void {
    this.state = new Uint8Array(n);
    this.minGap = new Float64Array(n);
    this.speedAt = new Float64Array(n);
    this.relAt = new Float64Array(n);
    this.sideAt = new Int8Array(n);
    this.dirty = new Uint8Array(n);
    this.touch = new Float64Array(n);
    this.cool = new Float64Array(n);
  }

  /** hits[i] = 1이면 이번 스텝에 그 차와 부딪혔다. 사건은 out에 덧붙인다. */
  update(dt: number, me: NearMissBody, others: readonly NearMissBody[], out: NearMissEvent[], hits?: ArrayLike<number>): void {
    if (this.state.length !== others.length) this.resize(others.length);
    const { sin: fx, cos: fz } = DMath.sincos(me.yaw, SC);
    const mySpeed = me.vx * fx + me.vz * fz;
    for (let i = 0; i < others.length; i++) {
      const c = others[i]!;
      this.cool[i] = Math.max(0, this.cool[i]! - dt);
      this.touch[i] = Math.max(0, this.touch[i]! - dt);
      const dx = c.x - me.x;
      const dz = c.z - me.z;
      const along = dx * fx + dz * fz;
      const lat = dx * fz - dz * fx;
      // 상대 차체를 내 앞뒤·옆 축에 비춘 반 길이
      const rel = c.yaw - me.yaw;
      DMath.sincos(rel, SC);
      const cr = Math.abs(SC.cos);
      const sr = Math.abs(SC.sin);
      const reach = me.params.halfLength + c.params.halfLength * cr + c.params.halfWidth * sr;
      const sideReach = me.params.halfWidth + c.params.halfLength * sr + c.params.halfWidth * cr;
      if (Math.abs(along) > FAR_ALONG || Math.abs(lat) > sideReach + FAR_SIDE) {
        this.state[i] = NONE;
        continue;
      }
      const hit = hits !== undefined && hits[i] === 1;
      const gap = Math.abs(lat) - sideReach;
      if (hit || (gap <= 0 && Math.abs(along) < reach)) this.touch[i] = TOUCH_MEMORY;
      const st = this.state[i]!;
      if (along >= reach) {
        // 앞에 있다. 옆까지 왔다가 다시 앞으로 빠지면(추월 실패) 처음부터.
        if (st !== AHEAD && st !== ALONGSIDE) this.dirty[i] = 0;
        this.state[i] = AHEAD;
      } else if (along > -reach) {
        // 옆에 나란히: 앞에서 들어온 경우만 잰다(뒤에서 온 차가 나를 앞지르는 것은 빼고).
        if (st === AHEAD) {
          this.state[i] = ALONGSIDE;
          this.minGap[i] = Infinity;
        }
        if (this.state[i] === ALONGSIDE) {
          if (hit || gap <= 0) this.dirty[i] = 1;
          if (gap < this.minGap[i]!) {
            this.minGap[i] = gap;
            this.speedAt[i] = mySpeed;
            this.relAt[i] = (me.vx - c.vx) * fx + (me.vz - c.vz) * fz;
            this.sideAt[i] = lat > 0 ? 1 : -1;
          }
        }
      } else {
        if (st === ALONGSIDE) this.judge(i, out);
        this.state[i] = BEHIND;
      }
    }
  }

  /** 다 지나간 순간의 판정. */
  private judge(i: number, out: NearMissEvent[]): void {
    const o = this.opts;
    const gap = this.minGap[i]!;
    if (this.dirty[i] || this.touch[i]! > 0 || this.cool[i]! > 0) return;
    if (gap > o.maxGap || this.speedAt[i]! < o.minSpeed || this.relAt[i]! < o.minRelSpeed) return;
    this.cool[i] = o.cooldown;
    out.push({ index: i, gap, relSpeed: this.relAt[i]!, speed: this.speedAt[i]!, side: this.sideAt[i]! > 0 ? 'left' : 'right' });
  }
}

/** 가까움(0 = 1.5m, 1 = 맞닿음). */
function closeness(gap: number): number {
  return clamp(1 - gap / NEAR_MISS.maxGap, 0, 1);
}

/** 니어미스 점수: 가까울수록(250 → 1000), 빠르게 스칠수록(×1 → ×1.5) 크다. 10점 단위. */
export function nearMissPoints(gap: number, relSpeed: number): number {
  const base = 250 + 750 * closeness(gap);
  const fast = 1 + 0.5 * clamp((relSpeed - 3) / 12, 0, 1);
  return Math.round((base * fast) / 10) * 10;
}

/** 니어미스 니트로 보너스(탱크 비율): 4% → 맞닿을 듯 가까우면 12%. */
export function nearMissNitro(gap: number): number {
  return 0.04 + 0.08 * closeness(gap);
}
