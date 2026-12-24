import type { Contact } from '../../sim/collision/collision';
import { SIM_STEP } from '../../sim/step';

/**
 * 맞닿은 금속에서 튀는 불꽃(순수 계산 — 그리기는 sparkRenderer.ts). 가늘고 많고 저마다 달라야 불꽃으로 읽힌다:
 * 대부분은 느리고 금세 꺼지고, 몇 개만 빠르거나 오래 남아 바닥에서 튄다.
 */

/** 불꽃이 떨어질 노면: (x, y, z)를 지나고 X·Z로 sx·sz만큼 기운 평면. */
export interface Ground { x: number; y: number; z: number; sx: number; sz: number }

/** 불꽃이 튀는 접점. wall = 상대가 벽이다. */
export interface SparkContact extends Contact { wall?: boolean }

/** 내 차의 자리와 속도(Vehicle이 그대로 맞는다). */
export interface Mover { x: number; z: number; vx: number; vz: number }

export interface Spark {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number;
  /** 태어나서 벌써 날아온 시간(초). */
  age?: number;
  /** 줄기의 폭(m) · 태어날 때의 뜨겁기(1 = 희노랑, 낮을수록 어둡고 붉다). */
  width: number;
  heat: number;
  /** 공기 저항(1/s). */
  drag: number;
  /** 바닥에서 튀어 오르는 몫. */
  bounce: number;
}

/** 이보다 약하게 닿으면(N·s) 튀지 않는다 · 한 번에 튀는 가장 많은 수. */
const HIT_MIN = 600;
const HIT_MOST = 260;
/** 부딪힌 불꽃을 초당 이만큼까지만 채워 준다: 밀고 있는 동안에는 프레임마다 다시 부딪힌다. */
const HIT_REFILL = 400;
/** 이보다 천천히 비비면(m/s) 튀지 않는다 · 초당 가장 많은 수. */
const SCRAPE_MIN = 2.5;
const SCRAPE_MOST = 1100;
const GRAVITY = 9.8;
/** 가장 오래 남는 불티의 수명(초). */
const LIFE_MOST = 1.2;
/** 자리 수: 가장 세게 부딪히며 긁어도 아직 빛나는 불꽃을 덮어쓰지 않는다(없을 때는 비용도 없다). */
export const SPARKS_MOST = Math.ceil((SCRAPE_MOST + HIT_REFILL) * LIFE_MOST) + HIT_MOST;

/** 부딪힌 순간 튀는 수(법선 충격량 N·s). */
export const hitCount = (impulse: number): number => (impulse > HIT_MIN ? Math.min(HIT_MOST, Math.round(18 + impulse / 58)) : 0);

export class Sparks {
  readonly capacity: number;
  readonly px: Float32Array; readonly py: Float32Array; readonly pz: Float32Array;
  readonly vx: Float32Array; readonly vy: Float32Array; readonly vz: Float32Array;
  readonly age: Float32Array; readonly life: Float32Array;
  readonly width: Float32Array; readonly heat: Float32Array;
  private readonly drag: Float32Array; private readonly bounce: Float32Array;
  /** 살아 있는 수 · 지금까지 뿌린 수. */
  count = 0;
  made = 0;
  private next = 0;
  private carry = 0;
  /** 긁는 불꽃은 이만큼 모였을 때 한꺼번에 튄다. */
  private puff = 4;
  private budget = HIT_MOST;
  private readonly random: () => number;

  constructor(capacity: number, random: () => number = Math.random) {
    const row = (): Float32Array => new Float32Array(capacity);
    this.capacity = capacity;
    this.random = random;
    this.px = row(); this.py = row(); this.pz = row();
    this.vx = row(); this.vy = row(); this.vz = row();
    this.age = row(); this.life = row();
    this.width = row(); this.heat = row(); this.drag = row(); this.bounce = row();
  }

  /** 돌아가며 채운다: 다 차면 가장 오래된 것이 새것이 된다. */
  spawn(p: Spark): void {
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    if (this.life[i]! <= 0) this.count++;
    this.made++;
    this.px[i] = p.x; this.py[i] = p.y; this.pz[i] = p.z;
    this.vx[i] = p.vx; this.vy[i] = p.vy; this.vz[i] = p.vz;
    this.age[i] = p.age ?? 0; this.life[i] = p.life;
    this.width[i] = p.width; this.heat[i] = p.heat; this.drag[i] = p.drag; this.bounce[i] = p.bounce;
  }

  /** 이번 프레임의 접점 하나(없으면 null): 세게 부딪혔으면 다발, 닿은 채 미끄러지면 줄기. car = 내 차, roadY = 노면 높이. */
  contact(dt: number, car: Mover, c: SparkContact | null, roadY: number): void {
    this.budget = Math.min(HIT_MOST, this.budget + HIT_REFILL * dt);
    if (!c) return;
    const hit = Math.min(Math.floor(this.budget), hitCount(c.impulse));
    this.budget -= hit;
    const power = Math.min(1.6, 0.65 + c.impulse / 14000);
    // 접점은 물리 틱이 돈 프레임에만 온다: 120Hz보다 빠른 화면에서도 한 틱 몫을 뿌린다
    const span = Math.max(dt, SIM_STEP);
    for (let k = 0; k < hit; k++) this.fly(span, car, c, roadY, power);
    if (c.slide <= SCRAPE_MIN) return;
    this.carry += Math.min(SCRAPE_MOST, (c.slide - 1.5) * 27) * span;
    // 약하게 비빌 때 하나씩 흘리면 깨진 점처럼 보인다: 몇 개씩 모아 불규칙하게 뿜는다
    if (this.carry < this.puff) return;
    for (; this.carry >= 1; this.carry--) this.fly(span, car, c, roadY, 0);
    this.puff = 4 + 9 * this.random();
  }

  /** 불꽃 하나. power = 부딪힌 세기(0이면 긁힌 것). */
  private fly(span: number, car: Mover, c: SparkContact, roadY: number, power: number): void {
    const { random } = this, both = (): number => random() * 2 - 1, hit = power > 0;
    const pace = Math.hypot(car.vx, car.vz), lean = Math.min(1, pace / 8), rx = c.x - car.x, rz = c.z - car.z;
    // 뒤(달리는 반대쪽)와 바깥(내 차에서 접점 쪽). 거의 섰으면 두 면의 틈을 따라 앞뒤로.
    const bx = pace > 1 ? -car.vx / pace : -c.nz, bz = pace > 1 ? -car.vz / pace : c.nx;
    const out = rx * -bz + rz * bx >= 0 ? 1 : -1, ox = -bz * out, oz = bx * out;
    // 맞닿은 두 면의 틈(t)을 따라 뒤나 바깥으로 빠져나간다. 곧장 뒤로 보내면 둥근 모서리에서 내 차체를 뚫는다.
    const flip = (-c.nz * (bx + 0.5 * ox) + c.nx * (bz + 0.5 * oz)) >= 0 ? 1 : -1, tx = -c.nz * flip, tz = c.nx * flip;
    // m = 내 차에서 상대 쪽. 조금 그쪽으로 기울어 내 차체에서 떨어진다(앞을 막은 차로는 덜 — 앞지르는 불꽃은 없다).
    // 벽은 불투명한 면이라 거꾸로 벽에서 떨어진다.
    const mine = (c.nx * rx + c.nz * rz >= 0) !== !!c.wall ? 1 : -1, mx = c.nx * mine, mz = c.nz * mine;
    const stray = random() < 0.2, along = tx * bx + tz * bz;
    const gone = lean * (stray ? 0.2 + 0.6 * random() : 0.45 + 1.1 * random()) + (1 - lean) * both();
    const apart = (stray ? 0.1 + 0.45 * random() : 0.02 + 0.22 * random()) * (1 + 0.85 * Math.min(0, mx * bx + mz * bz));
    const up = stray ? 0.15 + 0.85 * random() : 0.05 + 0.6 * random() ** 1.5;
    const speed = hit ? (2 + 15 * random() ** 1.9) * power : 1 + 7 * random() ** 1.8;
    const k = speed / Math.hypot(gone, apart, up);
    // 물려받는 차 속도가 저마다 달라 달리는 쪽으로 길게 흩어진다(같으면 폭죽처럼 둥글게 터진다)
    const slip = pace * (0.04 + (hit ? 0.4 : 0.14) * random()), run = gone * k + slip * Math.max(0, along), lag = slip * 0.25 * (1 - Math.max(0, along));
    const vx = car.vx + tx * run + mx * apart * k + bx * lag, vy = up * k, vz = car.vz + tz * run + mz * apart * k + bz * lag;
    // 프레임 사이에 차가 지나온 길에 고루 뿌린다: 한 점에 뭉치면 빠를수록 덩어리로 끊겨 보인다
    const ago = random() * span, shift = both() * 0.08, ember = random() < 0.14, hot = random() < 0.2;
    this.spawn({
      x: c.x + (vx - car.vx) * ago + tx * shift, y: roadY + 0.22 + random() * 0.36, z: c.z + (vz - car.vz) * ago + tz * shift,
      vx, vy, vz,
      age: ago,
      life: ember ? 0.55 + random() * (LIFE_MOST - 0.55) : 0.13 + 0.45 * random() ** 1.6,
      width: hot ? 0.015 + 0.007 * random() : 0.009 + 0.006 * random(),
      heat: hot ? 0.88 + 0.12 * random() : 0.52 + 0.32 * random(),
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
