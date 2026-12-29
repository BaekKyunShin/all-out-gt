/**
 * 이펙트의 순수 로직(렌더러 없음): 스키드 마크 링 버퍼, 입자 풀.
 */

/** 바퀴별 스키드 줄. push가 구간 index(링 버퍼 칸)를 돌려주거나, 새 줄 시작이면 −1. */
export class SkidTrails {
  private readonly active: boolean[];
  private head = 0;
  count = 0;
  readonly capacity: number;

  constructor(wheels: number, capacity: number) {
    this.active = new Array<boolean>(wheels).fill(false);
    this.capacity = capacity;
  }

  push(wheel: number, sliding: boolean): number {
    const was = this.active[wheel]!;
    this.active[wheel] = sliding;
    if (!sliding || !was) return -1;
    const slot = this.head;
    this.head = (this.head + 1) % this.capacity;
    this.count = Math.min(this.capacity, this.count + 1);
    return slot;
  }

  /** 다음에 쓸 칸(갱신 범위 계산용). */
  get cursor(): number {
    return this.head;
  }
}

export interface SpawnParams {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  size0: number;
  size1: number;
  r: number;
  g: number;
  b: number;
  a: number;
  /** 공기 저항(1/s). */
  drag: number;
  gravity: number;
  /** 가산 혼합(불꽃·화염)이면 true. */
  glow: boolean;
  /** 발밑 땅의 높이와 비탈(x·z로 1m 갈 때 오르는 높이): 입자를 땅 가까이에서 옅게 하는 데 쓴다. 없으면 땅이 없는 것으로 본다. */
  floor?: number;
  slopeX?: number;
  slopeZ?: number;
  /** 길게 늘여 그릴 방향과 빠르기(m/s). 없으면 나아가는 대로 늘인다 — 차와 함께 달리는 불길은 세상 기준으로 멈춰 있을 때가 있다. */
  streak?: readonly [number, number, number];
}

/** 땅을 정하지 않은 입자의 바닥 높이. */
const NO_FLOOR = -1e6;
const NO_STREAK = [NaN, 0, 0] as const;

/** 고정 크기 입자 풀. 가득 차면 가장 오래된 입자를 덮어쓴다. */
export class ParticlePool {
  readonly capacity: number;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  readonly size0: Float32Array;
  readonly size1: Float32Array;
  readonly color: Float32Array;
  readonly drag: Float32Array;
  readonly gravity: Float32Array;
  readonly glow: Uint8Array;
  readonly floor: Float32Array;
  /** 따로 정한 늘일 방향(x · y · z). 정하지 않은 입자는 x가 NaN이다. */
  readonly streak: Float32Array;
  private readonly slopeX: Float32Array;
  private readonly slopeZ: Float32Array;
  alive = 0;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.px = new Float32Array(capacity);
    this.py = new Float32Array(capacity);
    this.pz = new Float32Array(capacity);
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.vz = new Float32Array(capacity);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.size0 = new Float32Array(capacity);
    this.size1 = new Float32Array(capacity);
    this.color = new Float32Array(capacity * 4);
    this.drag = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.glow = new Uint8Array(capacity);
    this.floor = new Float32Array(capacity);
    this.streak = new Float32Array(capacity * 3);
    this.slopeX = new Float32Array(capacity);
    this.slopeZ = new Float32Array(capacity);
  }

  private cursor = 0;

  /** 커서부터 빈 칸을 찾고, 없으면 커서 자리(가장 먼저 만든 입자)를 덮어쓴다. 쓴 칸을 돌려준다. */
  spawn(p: SpawnParams): number {
    let slot = -1;
    for (let k = 0; k < this.capacity; k++) {
      const i = (this.cursor + k) % this.capacity;
      if (this.life[i]! <= 0) {
        slot = i;
        break;
      }
    }
    if (slot < 0) slot = this.cursor;
    else this.alive++;
    this.cursor = (slot + 1) % this.capacity;
    this.px[slot] = p.x;
    this.py[slot] = p.y;
    this.pz[slot] = p.z;
    this.vx[slot] = p.vx;
    this.vy[slot] = p.vy;
    this.vz[slot] = p.vz;
    this.age[slot] = 0;
    this.life[slot] = p.life;
    this.size0[slot] = p.size0;
    this.size1[slot] = p.size1;
    this.color.set([p.r, p.g, p.b, p.a], slot * 4);
    this.drag[slot] = p.drag;
    this.gravity[slot] = p.gravity;
    this.glow[slot] = p.glow ? 1 : 0;
    this.floor[slot] = p.floor ?? NO_FLOOR;
    this.streak.set(p.streak ?? NO_STREAK, slot * 3);
    this.slopeX[slot] = p.slopeX ?? 0;
    this.slopeZ[slot] = p.slopeZ ?? 0;
    return slot;
  }

  update(dt: number): void {
    let alive = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i]! <= 0) continue;
      const age = this.age[i]! + dt;
      if (age >= this.life[i]!) {
        this.life[i] = 0;
        continue;
      }
      this.age[i] = age;
      const k = Math.exp(-this.drag[i]! * dt);
      this.vx[i] = this.vx[i]! * k;
      this.vy[i] = this.vy[i]! * k + this.gravity[i]! * dt;
      this.vz[i] = this.vz[i]! * k;
      this.px[i] = this.px[i]! + this.vx[i]! * dt;
      this.py[i] = this.py[i]! + this.vy[i]! * dt;
      this.pz[i] = this.pz[i]! + this.vz[i]! * dt;
      this.floor[i] = this.floor[i]! + (this.vx[i]! * this.slopeX[i]! + this.vz[i]! * this.slopeZ[i]!) * dt;
      alive++;
    }
    this.alive = alive;
  }
}
