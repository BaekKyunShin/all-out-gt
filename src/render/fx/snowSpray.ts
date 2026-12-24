import { clamp, smoothstep } from '../../core/math';
import { SURFACES, type SurfaceId } from '../../sim/track/surfaces';
import { ParticlePool, type SpawnParams } from './fxCore';

/**
 * 눈길에서 바퀴가 튀기는 눈(순수 로직). 곧게 달리면 뒷바퀴 뒤로 눈가루가 낮게 깔리고, 미끄러지면 코너 바깥으로 눈구름을 크게 뿜는다.
 * 입자 자리를 연기·불꽃과 나누지 않는다: 눈이 배기 불꽃을 밀어내지 않고, 양의 상한이 곧 자리 수다.
 */

/** 눈구름 하나의 가장 큰 지름(m). 화면에서 차지하는 크기는 그릴 때 한 번 더 누른다(snowRenderer). */
export const SNOW_BIGGEST = 2.6;
/** 입자 자리가 이만큼이면 제 양을 다 뿌린다(높음 품질). 적으면 그만큼 덜 뿌린다. */
const FULL_ROOM = 650;
/** 상대 차들은 자리의 이만큼까지만 채운다(가까워지면 서서히 줄인다). 나머지는 내 차 몫 — 내 드리프트는 길어야 절반을 채워 서로 밀어내지 않는다. */
const RIVAL_ROOM = 0.45;
/** 눈가루·눈구름이 나오는 자리: 접지점에서 바퀴 뒤로(m). */
const BEHIND = 0.4;
/** 이보다 느리면(m/s) 굴러가는 바퀴는 눈을 날리지 않는다. */
const ROLL_MIN = 5;

export interface SnowWheelState {
  steer: number;
  skid: number;
  locked: boolean;
  spinning: boolean;
  surface: SurfaceId;
}
/** 눈을 뿌리는 데 필요한 차 상태(Vehicle이 그대로 맞는다). */
export interface SnowCar {
  vx: number;
  vz: number;
  yaw: number;
  airborne: boolean;
  /** 발밑 노면의 법선(눈이 오르막에 묻히거나 내리막에서 뜨지 않게). */
  q: { nx: number; ny: number; nz: number };
  wheels: readonly SnowWheelState[];
}

export interface SnowKick {
  /** 굴러가며 날리는 눈가루(0~1). */
  powder: number;
  /** 미끄러지며 뿜는 눈구름(0~1). */
  plume: number;
  /** 눈구름을 뿜는 쪽(수평 단위 벡터). */
  outX: number;
  outZ: number;
}

/** 바퀴 i가 눈을 얼마나, 어디로 차내나. 옆으로 미끄러지면 그쪽으로 밀어내며 뒤로 던지고, 헛돌면 뒤로만 던진다. */
export function snowKick(c: SnowCar, i: number, out: SnowKick = { powder: 0, plume: 0, outX: 0, outZ: 0 }): SnowKick {
  const w = c.wheels[i]!;
  const heading = c.yaw + (i < 2 ? w.steer : 0);
  const fx = Math.sin(heading), fz = Math.cos(heading);
  // 바퀴가 옆으로 미끄러지는 속도(왼쪽 +)
  const slide = c.vx * fz - c.vz * fx;
  const speed = Math.hypot(c.vx, c.vz);
  const deep = 1 + SURFACES[w.surface].dust * 0.5;
  const sideways = smoothstep(2, 9, Math.abs(slide));
  const churn = (w.spinning || w.locked ? 0.55 : 0) * w.skid;
  out.powder = c.airborne ? 0 : Math.min(1, smoothstep(ROLL_MIN, 45, speed) * deep);
  out.plume = c.airborne ? 0 : Math.max(sideways, churn);
  const side = Math.sign(slide) * sideways;
  const x = fz * side - fx * 0.6, z = -fx * side - fz * 0.6;
  const len = Math.hypot(x, z);
  out.outX = x / len;
  out.outZ = z / len;
  return out;
}

const kick: SnowKick = { powder: 0, plume: 0, outX: 0, outZ: 0 };
/** 입자의 꼴(그리는 쪽이 읽는다): 낮게 깔리는 눈가루 · 뭉게뭉게한 눈구름 · 작은 알갱이. */
export const SNOW_LOOK = { powder: 0, plume: 0.5, grain: 1 } as const;
/** r = 무늬 번호와 돌린 각을 정하는 난수(0~1), g = 바닥 높이, b = 꼴(SNOW_LOOK). */
const spawn: SpawnParams = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size0: 0.3, size1: 1, r: 0, g: 0, b: 0, a: 1, drag: 1, gravity: 0, glow: false };

export class SnowSpray {
  readonly pool: ParticlePool;
  /** 품질에 따른 양 배수(0~1). 적을수록 덩어리를 더 크고 고르게 편다(드문드문 떨어져 솜뭉치로 보이지 않게). */
  readonly density: number;
  private readonly rand: () => number;
  /** 칸마다: 상대 차가 뿌렸나, 태어난 곳의 노면 기울기(x·z로 1m 갈 때 오르는 높이). */
  private readonly theirs: Uint8Array;
  private readonly slopeX: Float32Array;
  private readonly slopeZ: Float32Array;
  /** 상대 차들이 뿌려 살아 있는 수. */
  private rivals = 0;
  /** 차마다 이월 칸(바퀴 넷 × 눈가루·눈구름·알갱이). */
  private readonly carry = new WeakMap<object, Float32Array>();

  constructor(capacity: number, rand: () => number = Math.random) {
    this.pool = new ParticlePool(capacity);
    this.theirs = new Uint8Array(capacity);
    this.slopeX = new Float32Array(capacity);
    this.slopeZ = new Float32Array(capacity);
    this.density = clamp(capacity / FULL_ROOM, 0, 1);
    this.rand = rand;
  }

  get alive(): number {
    return this.pool.alive;
  }

  private count(carry: Float32Array, slot: number, expected: number): number {
    const v = carry[slot]! + expected;
    const n = Math.floor(v);
    carry[slot] = v - n;
    return n;
  }

  /** 바퀴 하나가 dt초 동안 튀기는 눈. at = 접지점(월드), gap = 내 차에서 떨어진 거리(m, 내 차면 0). 먼 차일수록 덜 뿌린다. */
  wheel(owner: object, i: number, at: { x: number; y: number; z: number }, c: SnowCar, dt: number, gap = 0): void {
    const { powder, plume, outX, outZ } = snowKick(c, i, kick);
    if (powder === 0 && plume === 0) return;
    let carry = this.carry.get(owner);
    if (!carry) this.carry.set(owner, (carry = new Float32Array(12)));
    const { rand, pool } = this;
    const rear = i >= 2, mine = gap === 0;
    const room = mine ? 1 : clamp((RIVAL_ROOM - this.rivals / pool.capacity) * 8, 0, 1) * (1 - 0.75 * smoothstep(15, 70, gap));
    const amount = this.density * room * dt, sparse = 1 - this.density;
    const s = spawn;
    const sx = -c.q.nx / c.q.ny, sz = -c.q.nz / c.q.ny;
    /**
     * 이 프레임에 바퀴가 지나온 길 위의 한 점에서 태어나 지금까지 날아온 자리에 둔다(속도를 정한 뒤 부른다).
     * 뿌린 다음 같은 프레임의 update가 dt만큼 더 옮기므로 그만큼 물려 둔다 — 안 그러면 눈이 바퀴보다 앞에 뜬다.
     */
    const heading = c.yaw + (rear ? 0 : c.wheels[i]!.steer);
    const hx = Math.sin(heading), hz = Math.cos(heading);
    const born = (spread: number, up: number, behind = BEHIND): void => {
      const ago = rand() * dt;
      s.x = at.x - hx * behind - c.vx * ago + s.vx * (ago - dt) + (rand() - 0.5) * spread;
      s.z = at.z - hz * behind - c.vz * ago + s.vz * (ago - dt) + (rand() - 0.5) * spread;
      s.g = at.y + (s.x - at.x) * sx + (s.z - at.z) * sz;
      s.y = s.g + up;
      s.vy += s.vx * sx + s.vz * sz; // 노면과 나란히 간다
      s.r = rand();
      const slot = pool.spawn(s);
      this.theirs[slot] = mine ? 0 : 1;
      this.slopeX[slot] = sx;
      this.slopeZ[slot] = sz;
      if (!mine) this.rivals++;
    };

    // 눈가루: 바퀴 뒤로 낮게 깔리다 금세 사라진다. 미끄러지는 동안은 눈구름이 대신한다.
    for (let n = this.count(carry, i, (rear ? (mine ? 46 : 64) : mine ? 12 : 0) * powder * (1 - 0.7 * plume) * amount); n > 0; n--) {
      const keep = 0.77 + rand() * 0.09;
      s.vx = c.vx * keep + (rand() - 0.5) * 1.6;
      s.vy = 0.4 + rand() * 0.9;
      s.vz = c.vz * keep + (rand() - 0.5) * 1.6;
      s.life = 0.5 + rand() * 0.2;
      s.size0 = 0.25;
      s.size1 = 0.95 + rand() * 0.5;
      s.b = SNOW_LOOK.powder;
      s.a = (mine ? 0.42 : 0.3) * (0.5 + 0.5 * powder);
      s.drag = 0.7;
      s.gravity = -1;
      born(0.3, 0.1);
    }
    if (plume < 0.02) return;

    // 눈구름: 미끄러지는 쪽으로 크게 뿜어 부풀고, 카메라 눈높이 아래에서 가라앉는다.
    for (let n = this.count(carry, 4 + i, (rear ? 72 : 32) * plume * amount); n > 0; n--) {
      const keep = 0.72 + rand() * 0.18, push = (3 + rand() * 8) * plume;
      s.vx = c.vx * keep + outX * push + (rand() - 0.5) * 1.5;
      s.vy = (0.9 + rand() * 1.9) * (0.5 + 0.5 * plume);
      s.vz = c.vz * keep + outZ * push + (rand() - 0.5) * 1.5;
      s.life = 0.6 + rand() * 0.6;
      const least = 1.3 + sparse * 0.8;
      s.size0 = 0.4 + sparse * 0.4;
      s.size1 = (least + rand() * (SNOW_BIGGEST - least)) * (0.6 + 0.4 * plume);
      s.b = SNOW_LOOK.plume;
      s.a = (0.5 + rand() * 0.25) * (0.4 + 0.6 * plume) * (1 - sparse * 0.25);
      s.drag = 1.5;
      s.gravity = -2.6;
      born(0.35, 0.18);
    }

    // 알갱이: 눈덩이가 부서져 튀는 조각. 작아서 거의 공짜이고, 연기가 아니라 눈으로 보이게 한다.
    for (let n = this.count(carry, 8 + i, (rear ? 130 : 50) * plume * amount); n > 0; n--) {
      const keep = 0.66 + rand() * 0.26, push = (3 + rand() * 8) * plume;
      s.vx = c.vx * keep + outX * push + (rand() - 0.5) * 2.5;
      s.vy = 1.2 + rand() * 2.8;
      s.vz = c.vz * keep + outZ * push + (rand() - 0.5) * 2.5;
      s.life = 0.3 + rand() * 0.3;
      s.size0 = s.size1 = 0.025 + rand() * rand() * 0.07;
      s.b = SNOW_LOOK.grain;
      s.a = 0.95;
      s.drag = 0.5;
      s.gravity = -9.8;
      born(0.25, 0.1, 0.1);
    }
  }

  update(dt: number): void {
    const { pool, slopeX, slopeZ, theirs } = this;
    this.rivals = 0;
    if (pool.alive === 0) return;
    pool.update(dt);
    for (let i = 0; i < pool.capacity; i++) {
      if (pool.life[i]! <= 0) continue;
      this.rivals += theirs[i]!;
      const g = i * 4 + 1;
      pool.color[g] = pool.color[g]! + (pool.vx[i]! * slopeX[i]! + pool.vz[i]! * slopeZ[i]!) * dt;
    }
  }

  clear(): void {
    this.pool.life.fill(0);
    this.pool.alive = 0;
    this.rivals = 0;
  }
}
