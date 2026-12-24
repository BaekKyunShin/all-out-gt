import type { Contact } from '../../sim/collision/collision';

/**
 * 맞닿은 금속에서 튀는 불꽃(순수 계산 — 그리기는 sparkRenderer.ts). 가늘고 많고 저마다 달라야 불꽃으로 읽힌다:
 * 대부분은 느리고 금세 꺼지고, 몇 개만 빠르거나 오래 남아 바닥에서 튄다.
 */

/** 불꽃이 떨어질 노면: (x, y, z)를 지나고 X·Z로 sx·sz만큼 기운 평면. */
export interface Ground { x: number; y: number; z: number; sx: number; sz: number }

export interface Spark {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number;
  /** 줄기의 폭(m). */
  width: number;
  /** 공기 저항(1/s). */
  drag: number;
  /** 바닥에서 튀어 오르는 몫. */
  bounce: number;
}

/** 이보다 약하게 닿으면(N·s) 튀지 않는다 · 한 번에 튀는 가장 많은 수. */
const HIT_MIN = 600;
const HIT_MOST = 200;
/** 부딪힌 불꽃을 초당 이만큼까지만 채워 준다: 밀고 있는 동안에는 프레임마다 다시 부딪힌다. */
const HIT_REFILL = 420;
/** 이보다 천천히 비비면(m/s) 튀지 않는다 · 초당 가장 많은 수. */
const SCRAPE_MIN = 2.5;
const SCRAPE_MOST = 1100;
const GRAVITY = 9.8;

/** 부딪힌 순간 튀는 수(법선 충격량 N·s). */
export const hitCount = (impulse: number): number => (impulse > HIT_MIN ? Math.min(HIT_MOST, Math.round(18 + impulse / 55)) : 0);

export class Sparks {
  readonly capacity: number;
  readonly px: Float32Array; readonly py: Float32Array; readonly pz: Float32Array;
  readonly vx: Float32Array; readonly vy: Float32Array; readonly vz: Float32Array;
  readonly age: Float32Array; readonly life: Float32Array;
  readonly width: Float32Array;
  private readonly drag: Float32Array; private readonly bounce: Float32Array;
  /** 살아 있는 수 · 지금까지 뿌린 수. */
  count = 0;
  made = 0;
  private next = 0;
  private carry = 0;
  private budget = HIT_MOST;
  private readonly random: () => number;

  constructor(capacity: number, random: () => number = Math.random) {
    const row = (): Float32Array => new Float32Array(capacity);
    this.capacity = capacity;
    this.random = random;
    this.px = row(); this.py = row(); this.pz = row();
    this.vx = row(); this.vy = row(); this.vz = row();
    this.age = row(); this.life = row();
    this.width = row(); this.drag = row(); this.bounce = row();
  }

  /** 돌아가며 채운다: 다 차면 가장 오래된 것이 새것이 된다. */
  spawn(p: Spark): void {
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    if (this.life[i]! <= 0) this.count++;
    this.made++;
    this.px[i] = p.x; this.py[i] = p.y; this.pz[i] = p.z;
    this.vx[i] = p.vx; this.vy[i] = p.vy; this.vz[i] = p.vz;
    this.age[i] = 0; this.life[i] = p.life;
    this.width[i] = p.width; this.drag[i] = p.drag; this.bounce[i] = p.bounce;
  }

  /** 이번 프레임의 접점 하나(없으면 null): 세게 부딪혔으면 다발, 닿은 채 미끄러지면 줄기. car = 내 차 속도, roadY = 노면 높이. */
  contact(dt: number, car: { vx: number; vz: number }, c: Contact | null, roadY: number): void {
    this.budget = Math.min(HIT_MOST, this.budget + HIT_REFILL * dt);
    if (!c) return;
    const hit = Math.min(Math.floor(this.budget), hitCount(c.impulse));
    this.budget -= hit;
    for (let k = 0; k < hit; k++) this.fly(dt, car, c, roadY, true);
    if (c.slide <= SCRAPE_MIN) return;
    this.carry += Math.min(SCRAPE_MOST, 60 + c.slide * 24) * dt;
    for (; this.carry >= 1; this.carry--) this.fly(dt, car, c, roadY, false);
  }

  private fly(dt: number, car: { vx: number; vz: number }, c: Contact, roadY: number, hit: boolean): void {
    const { random } = this, both = (): number => random() * 2 - 1;
    const pace = Math.hypot(car.vx, car.vz), bx = pace > 1 ? -car.vx / pace : 0, bz = pace > 1 ? -car.vz / pace : 0;
    // 불꽃마다 물려받는 차 속도가 달라 달리는 쪽으로 길게 흩어진다(같으면 폭죽처럼 둥글게 터진다).
    // 두 차(차와 벽)의 틈을 따라 앞뒤로 부채처럼 퍼지고, 틈을 가로지르는 쪽으로는 조금만 간다. 빠른 것은 드물다.
    const ember = random() < 0.14, speed = hit ? 2 + 15 * random() ** 1.9 : 1 + 7 * random() ** 1.8;
    const seam = both(), cross = both() * 0.34, up = 0.08 + 1.1 * random() ** 1.4;
    const dx = -c.nz * seam + c.nx * cross + bx * (hit ? 0.25 : 0.9), dz = c.nx * seam + c.nz * cross + bz * (hit ? 0.25 : 0.9);
    const k = speed / Math.hypot(dx, up, dz), keep = hit ? 1 - 0.42 * random() ** 1.2 : 0.86 + 0.14 * random();
    const vx = car.vx * keep + dx * k, vy = up * k, vz = car.vz * keep + dz * k;
    // 프레임 사이에 차가 지나온 길에 고루 뿌린다: 한 점에 뭉치면 빠를수록 덩어리로 끊겨 보인다.
    const ago = random() * dt, spread = both() * (hit ? 0.35 : 0.12);
    this.spawn({
      x: c.x + (vx - car.vx) * ago - c.nz * spread, y: roadY + 0.22 + random() * 0.36, z: c.z + (vz - car.vz) * ago + c.nx * spread,
      vx, vy, vz,
      life: ember ? 0.55 + random() * 0.65 : 0.13 + 0.45 * random() ** 1.6,
      width: 0.009 + 0.011 * random(),
      drag: ember ? 1.4 + random() : 2.4 + 2.6 * random(),
      bounce: 0.2 + 0.35 * random(),
    });
  }

  update(dt: number, g: Ground): void {
    if (this.count === 0) return;
    let count = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i]! <= 0) continue;
      this.age[i] = this.age[i]! + dt;
      if (this.age[i]! >= this.life[i]!) {
        this.life[i] = 0;
        continue;
      }
      count++;
      const k = Math.exp(-this.drag[i]! * dt);
      this.vx[i] = this.vx[i]! * k;
      this.vy[i] = this.vy[i]! * k - GRAVITY * dt;
      this.vz[i] = this.vz[i]! * k;
      this.px[i] = this.px[i]! + this.vx[i]! * dt;
      this.py[i] = this.py[i]! + this.vy[i]! * dt;
      this.pz[i] = this.pz[i]! + this.vz[i]! * dt;
      const floor = g.y + (this.px[i]! - g.x) * g.sx + (this.pz[i]! - g.z) * g.sz;
      if (this.py[i]! >= floor) continue;
      this.py[i] = floor;
      if (this.vy[i]! < 0) this.vy[i] = -this.vy[i]! * this.bounce[i]!;
      // 바닥을 스치며 느려진다
      this.vx[i] = this.vx[i]! * 0.8;
      this.vz[i] = this.vz[i]! * 0.8;
    }
    this.count = count;
  }
}
