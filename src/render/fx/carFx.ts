import { Vector3, type Scene } from 'three';
import type { Conditions } from '../../data/conditions';
import { SURFACES } from '../../sim/track/surfaces';
import type { Vehicle } from '../../sim/vehicle/vehicle';
import type { CarModel } from '../car/buildCar';
import { ParticlePool, type SpawnParams } from './fxCore';
import { ParticleRenderer } from './particleRenderer';
import { SkidMarks } from './skidMarks';
import { SnowRenderer } from './snowRenderer';
import { SnowSpray } from './snowSpray';
import { SparkRenderer } from './sparkRenderer';
import { Sparks, SPARKS_MOST, type Ground, type Mover, type SparkContact } from './sparks';

const tmp = new Vector3();
const fwd = new Vector3();
const back = new Vector3();
const STILL = { vx: 0, vz: 0 };

/** 서킷의 흙먼지: 색(선형) · 피어오르는 크기와 머무는 시간(배) · 길 가장자리에 앉은 모래의 폭(m, 없으면 0). */
export interface Dust {
  color: readonly [number, number, number];
  plume: number;
  verge: number;
}
const PLAIN_DUST: Dust = { color: [0.55, 0.45, 0.33], plume: 1, verge: 0 };
type Rgb = [number, number, number];
/** 자리마다 다른 빛: 해가 닿는 정도(0~1, 없으면 어디나 볕이다)와 투광등의 불빛(없으면 0). */
export interface PlaceLight {
  sunAt?: (x: number, z: number) => number;
  lampAt?: (x: number, z: number) => number;
}
/** 투광등의 색 × 떠 있는 알갱이가 받는 몫(바닥에 견줘). */
const LAMP: Readonly<Rgb> = [0.7, 0.665, 0.6];
/** 눈가루의 반사율. */
const SNOW = 0.9;
/** 물보라 속의 미등 빛이 제 밝기로 보이는 하늘의 밝기: 이보다 어두우면(도시 불빛이 없는 밤) 그만큼 약하다. */
const GLOW_SKY = 0.1;
/** 부스트 불길: 배기구 하나가 1초에 내는 입자 수. */
const FLAME_RATE = 90;
/** 배기구의 불이 제 색으로 보이는 노출(도심의 밤): 이보다 높으면(도시 불빛이 없는 산골의 밤) 그만큼 낮춘다. 그대로 두면 하얗게 탄다. */
const FIRE_EXPOSURE = 1.3;
/** emitCarry에서 배기구가 쓰는 첫 칸(배기구는 넷까지). */
const PIPE_SLOT = 12;
/** 배기구에서 나오는 불의 모습. life는 평균이다. */
type Flame = Pick<SpawnParams, 'life' | 'size0' | 'size1' | 'r' | 'g' | 'b' | 'a' | 'drag'>;
const FLAME: Flame = { life: 0.12, size0: 0.22, size1: 0.04, r: 0.45, g: 0.68, b: 2.3, a: 0.6, drag: 1.2 };
/** 배기구가 넷인 차는 하나하나가 가늘다: 합친 불길이 둘인 차와 비슷하게. */
const FLAME_THIN: Flame = { ...FLAME, size0: 0.18, a: 0.42 };
const BACKFIRE: Flame = { life: 0.13, size0: 0.3, size1: 0.05, r: 1.8, g: 0.7, b: 0.2, a: 1, drag: 3 };
/** 팡팡: 60fps에서 5~12프레임 — 짧지만 낮은 프레임에서도 한 번은 그려지게. */
const POP: Flame = { life: 0.12, size0: 0.27, size1: 0.04, r: 2.1, g: 0.75, b: 0.16, a: 1, drag: 7 };
const POP_CORE: Flame = { ...POP, life: 0.17, size0: 0.5, g: 1.1, b: 0.35 };
const spawn: SpawnParams = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size0: 0.3, size1: 1, r: 1, g: 1, b: 1, a: 1, drag: 1, gravity: 0, glow: false };

/**
 * 차 한 대의 이펙트: 스키드 마크, 타이어 연기, 흙먼지, 빗물 보라, 눈길의 눈, 벽 불꽃, 니트로 화염, 변속 역화.
 * 시뮬레이션 상태를 읽어 입자를 뿌리기만 한다.
 */
export class CarFx {
  private readonly pool: ParticlePool;
  private readonly renderer: ParticleRenderer;
  private readonly skids: SkidMarks;
  private readonly snowSpray: SnowSpray;
  private readonly snowView: SnowRenderer;
  private readonly sparks: Sparks;
  private readonly sparkView: SparkRenderer;
  private readonly ground: Ground = { x: 0, y: 0, z: 0, sx: 0, sz: 0 };
  private readonly me: Mover = { x: 0, z: 0, vx: 0, vz: 0 };
  private time = 0;
  private lastGear = 1;
  private wet = 0;
  /** 눈 덮인 노면인가 — 타이어 연기·흙먼지·물보라 대신 눈이 튄다. */
  private snowy = false;
  private night = false;
  private dust: Dust = PLAIN_DUST;
  private place: PlaceLight = {};
  /** 투광등이 켜진 정도. */
  private lamps = 0;
  /** 공기에 뜬 것이 받는 빛. 없는 서킷은 층의 밝기(renderer.setLight)가 시간대마다 정해져 있다. */
  private air?: Conditions['air'];
  /** lightAt이 채워 돌려주는 자리. air가 없으면 늘 1이다. */
  private readonly light: Rgb = [1, 1, 1];
  /** 물보라 속 미등 빛의 세기(배). */
  private glow = 1;
  /** 배기구에서 나오는 불의 세기(배). */
  private fire = 1;
  private emitCarry = new Float32Array(16);
  /** 물보라 입자 이월(차마다 따로: 바퀴 4 물줄기 + 뒷바퀴 2 물안개 + 2 테일램프 빛). */
  private readonly sprayCarry = new WeakMap<object, Float32Array>();
  /** 플레이어 차 위치(상대 차 물보라를 가까운 차만 뿌리게). */
  private readonly playerAt = new Vector3();

  constructor(scene: Scene, maxParticles: number) {
    this.pool = new ParticlePool(maxParticles);
    this.renderer = new ParticleRenderer(scene, maxParticles);
    this.skids = new SkidMarks(scene, 4, 6000);
    // 눈은 자리를 따로 둔다: 양의 상한이 되고, 배기 불꽃·연기를 밀어내지 않는다
    const flakes = Math.round(Math.sqrt(maxParticles / 2600) * 1000);
    this.snowSpray = new SnowSpray(flakes);
    this.snowView = new SnowRenderer(scene, flakes);
    this.sparks = new Sparks(SPARKS_MOST);
    this.sparkView = new SparkRenderer(scene, SPARKS_MOST);
  }

  apply(c: Conditions): void {
    this.wet = c.wetness;
    this.snowy = c.snowCover > 0.5;
    if (!this.snowy) this.snowSpray.clear();
    const night = c.time === 'night';
    this.night = night;
    const { air } = c;
    this.air = air;
    this.lamps = night ? c.streetLights : 0;
    this.fire = Math.min(1, FIRE_EXPOSURE / c.seenExposure);
    this.glow = 1;
    if (air) {
      // 빛은 뿌릴 때 그 자리에서 곱한다(lightAt).
      this.renderer.setLight(1, 1, 1);
      this.glow = Math.min(1, Math.max(0.12, air.sky[1] / GLOW_SKY));
      return;
    }
    this.light.fill(1);
    const k = night ? 0.28 : c.time === 'sunset' ? 0.75 : 0.95;
    this.renderer.setLight(k, k * (night ? 1.05 : 0.97), k * (night ? 1.2 : 0.95));
    // 눈은 그 시간의 빛에 물든다: 밤은 가로등·전조등, 노을은 누런 하늘(연기의 푸른 밤빛을 쓰면 눈밭 위에 푸른 얼룩으로 뜬다)
    if (night) this.snowView.setLight(0.74, 0.65, 0.54);
    else if (c.time === 'sunset') this.snowView.setLight(0.76, 0.69, 0.62);
    else this.snowView.setLight(k, k, k);
  }

  setDust(dust: Dust = PLAIN_DUST, place: PlaceLight = {}): void {
    this.dust = dust;
    this.place = place;
  }

  /** 이 자리에 뜬 흰 알갱이가 받는 빛(층의 밝기에 곱한다). 다음 부름까지만 쓴다. */
  private lightAt(x: number, z: number): Readonly<Rgb> {
    const { air, light, place } = this;
    if (air) {
      const lit = place.sunAt?.(x, z) ?? 1;
      const lamp = this.lamps && place.lampAt ? this.lamps * place.lampAt(x, z) : 0;
      for (let i = 0; i < 3; i++) light[i] = air.sky[i]! + air.sun[i]! * lit + LAMP[i]! * lamp;
    }
    return light;
  }

  /** 이 바퀴가 일으키는 먼지의 양(노면의 dust 값과 같은 눈금). 길 가장자리의 모래는 얇다. */
  private dustOf(v: Vehicle, i: number, at: Vector3, surface: Vehicle['wheels'][number]['surface']): number {
    const own = SURFACES[surface].dust;
    if (own > 0 || this.dust.verge === 0) return own;
    // 바퀴의 옆 자리: 차 가운데의 자리에 바퀴까지의 옆 거리를 더한다(왼쪽 +).
    const { q } = v;
    const lateral = q.lateral + (at.x - v.x) * q.lx + (at.z - v.z) * q.lz;
    return 0.22 * Math.min(1, Math.max(0, 1 - (q.halfWidth - Math.abs(lateral)) / this.dust.verge)) * (i >= 2 ? 1 : 0.5);
  }

  /** 프레임당 n개(소수점은 다음 프레임으로 이월). */
  private count(slot: number, rate: number, dt: number): number {
    const v = this.emitCarry[slot]! + rate * dt;
    const n = Math.floor(v);
    this.emitCarry[slot] = v - n;
    return n;
  }

  private emit(p: Partial<SpawnParams>): void {
    spawn.streak = undefined;
    Object.assign(spawn, p);
    this.pool.spawn(spawn);
  }

  /** 이제부터 뿌리는 것의 발밑: 이 바퀴가 닿은 땅과 그 비탈. 배기 불꽃처럼 땅과 상관없는 것 앞에서는 비운다. */
  private standOn(at: Vector3 | undefined, { nx, ny, nz }: Vehicle['q']): void {
    spawn.floor = at?.y;
    spawn.slopeX = at && -nx / ny;
    spawn.slopeZ = at && -nz / ny;
  }

  /** 물보라 이월 칸(차마다 8칸). */
  private sprayCount(owner: object, slot: number, rate: number, dt: number): number {
    let carry = this.sprayCarry.get(owner);
    if (!carry) {
      carry = new Float32Array(8);
      this.sprayCarry.set(owner, carry);
    }
    const v = carry[slot]! + rate * dt;
    const n = Math.floor(v);
    carry[slot] = v - n;
    return n;
  }

  /**
   * 젖은 노면 바퀴 물보라(at = 바퀴 접지점 월드 위치). 뒷바퀴: 바퀴가 걷어 올린 굵은 물줄기 + 차 뒤로 길게 남는 물안개,
   * 밤에는 테일램프 빛에 붉게 물든 안개(가산). 앞바퀴: 옆으로 옅은 물줄기.
   * mist: 물안개 양(플레이어 차는 카메라가 그 안을 지나므로 옅게, 앞서 가는 상대 차는 진하게).
   */
  private sprayWheel(owner: object, i: number, at: Vector3, v: Vehicle, speed: number, dt: number, mist: number): void {
    const rear = i >= 2;
    const fast = Math.min(1, (speed - 8) / 30) * this.wet;
    this.standOn(at, v.q);
    // 밤에는 주변광(uLight)이 어두워 물안개가 안 보이므로 색을 조금 올려 둔다(가로등·뒤차 불빛에 비친 안개).
    const tone = this.night && !this.air ? 1.05 : 0.88;
    const light = this.lightAt(at.x, at.z);
    const [r, g, b] = [tone * light[0], tone * 1.02 * light[1], tone * 1.06 * light[2]];
    const back = 2.5 + speed * 0.06;
    const nJet = this.sprayCount(owner, i, (rear ? 30 : 10) * fast, dt);
    for (let k = 0; k < nJet; k++) {
      const out = (Math.random() - 0.5) * (rear ? 1.6 : 3);
      this.emit({
        x: at.x + (Math.random() - 0.5) * 0.25,
        y: at.y + 0.15,
        z: at.z + (Math.random() - 0.5) * 0.25,
        vx: v.vx * 0.72 - fwd.x * back + fwd.z * out,
        vy: 0.6 + Math.random() * (rear ? 1.9 : 1.1),
        vz: v.vz * 0.72 - fwd.z * back - fwd.x * out,
        life: 0.32 + Math.random() * 0.3,
        size0: 0.22,
        size1: rear ? 1.5 : 1,
        r,
        g,
        b,
        a: rear ? 0.26 : 0.14,
        drag: 1.8,
        gravity: -6,
        glow: false,
      });
    }
    if (!rear) return;
    const nMist = this.sprayCount(owner, 4 + i - 2, 15 * fast * mist, dt);
    for (let k = 0; k < nMist; k++) {
      this.emit({
        x: at.x + (Math.random() - 0.5) * 0.5,
        y: at.y + 0.3 + Math.random() * 0.3,
        z: at.z + (Math.random() - 0.5) * 0.5,
        vx: v.vx * 0.84 + (Math.random() - 0.5) * 1.4,
        vy: 0.3 + Math.random() * 0.6,
        vz: v.vz * 0.84 + (Math.random() - 0.5) * 1.4,
        life: 0.9 + Math.random() * 0.8,
        size0: 0.7,
        size1: 3.4 + Math.random() * 1.4,
        r,
        g,
        b,
        a: this.night ? 0.08 : 0.1,
        drag: 1.1,
        gravity: 0.15,
        glow: false,
      });
    }
    if (!this.night) return;
    const nGlow = this.sprayCount(owner, 6 + i - 2, 6 * fast * mist, dt);
    for (let k = 0; k < nGlow; k++) {
      this.emit({
        x: at.x - fwd.x * 0.6,
        y: at.y + 0.55,
        z: at.z - fwd.z * 0.6,
        vx: v.vx * 0.86,
        vy: 0.25,
        vz: v.vz * 0.86,
        life: 0.55 + Math.random() * 0.35,
        size0: 1.1,
        size1: 3.2,
        r: 0.42 * this.glow,
        g: 0.035 * this.glow,
        b: 0.02 * this.glow,
        a: 0.2,
        drag: 1.2,
        gravity: 0.1,
        glow: true,
      });
    }
  }

  /** 상대 차의 물보라·눈(플레이어 가까이 있는 차만). update() 앞에 부른다. */
  spray(dt: number, v: Vehicle, model: CarModel): void {
    const { snowy } = this;
    if ((this.wet <= 0.4 && !snowy) || v.airborne) return;
    const speed = Math.abs(v.speed);
    if (speed <= 8 && !snowy) return;
    const root = model.root;
    const gap = root.position.distanceTo(this.playerAt);
    if (gap > 90) return;
    root.updateMatrixWorld();
    fwd.set(Math.sin(v.yaw), 0, Math.cos(v.yaw));
    for (let i = 0; i < 4; i++) {
      const wp = model.wheels[i]!;
      tmp.set(wp.x, 0, wp.z).applyMatrix4(root.matrixWorld);
      if (snowy) this.snowSpray.wheel(v, i, tmp, v, dt, Math.max(1, gap));
      else this.sprayWheel(v, i, tmp, v, speed, dt, 1);
    }
  }

  /** 플레이어 차가 건너뛰었다(친구 방에서 창을 떠나 있다 돌아옴): 타이어 자국을 옛 자리와 잇지 않는다. update 앞에 부른다. */
  jumped(): void {
    this.skids.cut();
  }

  /**
   * contact: 이번 프레임 가장 센 충돌, 없으면 닿은 채 긁는 접점(impulse 0, slide > 0).
   * pops: 이번 프레임 오버런 팝 세기(exhaustVoice의 ExhaustEvents, 소리와 같은 값).
   */
  update(dt: number, v: Vehicle, model: CarModel, contact: SparkContact | null, roadY: number, pops?: readonly number[]): void {
    this.time += dt;
    const root = model.root;
    root.updateMatrixWorld();
    this.playerAt.copy(root.position);
    const speed = Math.abs(v.speed);
    fwd.set(Math.sin(v.yaw), 0, Math.cos(v.yaw));

    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i]!;
      const wp = model.wheels[i]!;
      tmp.set(wp.x, 0, wp.z).applyMatrix4(root.matrixWorld);
      const onRoad = w.surface === 'asphalt' || w.surface === 'curb';
      const sliding = !v.airborne && onRoad && w.skid > 0.32 && speed > 2.5;
      const heading = v.yaw + (i < 2 ? w.steer : 0);
      this.skids.add(i, sliding, tmp.x, tmp.y + 0.015, tmp.z, Math.sin(heading), Math.cos(heading), wp.width * 0.42, (w.skid - 0.25) * 1.4, this.time);

      if (this.snowy) this.snowSpray.wheel(v, i, tmp, v, dt);
      this.standOn(tmp, v.q);
      // 타이어 연기(젖은 길에서는 하얀 물안개). 눈길에서는 위의 눈이 대신한다.
      if (sliding && w.skid > 0.42 && !this.snowy) {
        const rate = (w.skid - 0.35) * 70 * Math.min(1, speed / 12 + 0.3);
        const n = this.count(i, rate, dt);
        const light = this.lightAt(tmp.x, tmp.z);
        for (let k = 0; k < n; k++) {
          const white = this.wet > 0.5;
          this.emit({
            x: tmp.x + (Math.random() - 0.5) * 0.3,
            y: tmp.y + 0.15,
            z: tmp.z + (Math.random() - 0.5) * 0.3,
            vx: v.vx * 0.25 + (Math.random() - 0.5) * 1.6,
            vy: 0.6 + Math.random() * 1.2,
            vz: v.vz * 0.25 + (Math.random() - 0.5) * 1.6,
            life: 1.6 + Math.random() * 1.6,
            size0: 0.5,
            size1: 3.6 + Math.random() * 1.5,
            r: (white ? 0.95 : 0.86) * light[0],
            g: (white ? 0.96 : 0.86) * light[1],
            b: (white ? 1 : 0.88) * light[2],
            a: white ? 0.28 : 0.42,
            drag: 1.4,
            gravity: 0.35,
            glow: false,
          });
        }
      }
      // 흙·자갈·잔디 먼지
      const dust = v.airborne || this.snowy || this.wet > 0.4 && this.dust.verge > 0 ? 0 : this.dustOf(v, i, tmp, w.surface);
      if (dust > 0 && speed > 4) {
        const { color, plume } = this.dust;
        const n = this.count(4 + i, dust * speed * 1.6, dt);
        const light = this.lightAt(tmp.x, tmp.z);
        for (let k = 0; k < n; k++) {
          this.emit({
            x: tmp.x,
            y: tmp.y + 0.2,
            z: tmp.z,
            vx: v.vx * 0.15 + (Math.random() - 0.5) * 2,
            vy: 0.8 + Math.random() * 1.5,
            vz: v.vz * 0.15 + (Math.random() - 0.5) * 2,
            life: (1.4 + Math.random()) * plume,
            size0: 0.6,
            size1: 3.2 * plume,
            r: color[0] * light[0],
            g: color[1] * light[1],
            b: color[2] * light[2],
            a: Math.min(0.6, 0.38 * plume),
            drag: 1.6,
            gravity: -0.4,
            glow: false,
          });
        }
      }
      // 빗길 물보라: 뒷바퀴 물줄기 + 뒤로 끌리는 물안개(밤엔 테일램프 빛), 앞바퀴는 옆으로 옅게.
      if (this.wet > 0.4 && speed > 8 && !v.airborne) this.sprayWheel(v, i, tmp, v, speed, dt, 0.45);
    }
    this.skids.flush(this.time);
    this.standOn(undefined, v.q);

    // contact는 그린 차에 붙인 접점(app/frameHit)이라 내 차의 자리도 그린 자리로 준다
    const { me } = this;
    me.x = root.position.x;
    me.z = root.position.z;
    me.vx = v.vx;
    me.vz = v.vz;
    // 벽·차에 부딪히면 불꽃 다발, 닿은 채 긁는 동안은 긁는 속도만큼 이어지는 불꽃 줄기
    const { ground, sparks } = this, { q } = v;
    ground.x = v.x;
    ground.y = roadY;
    ground.z = v.z;
    ground.sx = -q.nx / q.ny;
    ground.sz = -q.nz / q.ny;
    sparks.update(dt, ground); // 접점은 이 프레임의 자리다: 있던 불꽃을 먼저 흘려보내고 새로 뿌린다
    sparks.contact(dt, me, contact, roadY);
    this.sparkView.sync(sparks, me);

    // 부스트 불길 / 변속 역화
    const gear = v.gearbox.gear;
    const backfire = gear > this.lastGear && v.rpm > v.params.engine.redlineRpm * 0.75 && !v.params.engine.electric;
    this.lastGear = gear;
    if (v.nitroActive || backfire) {
      const hot = v.nitroActive, burst = backfire ? Math.round(20 / model.exhausts.length) : 0;
      const flame = model.exhausts.length > 2 ? FLAME_THIN : FLAME;
      model.exhausts.forEach((e, i) => {
        this.pipe(e, model);
        const slot = PIPE_SLOT + i, n = hot ? this.count(slot, FLAME_RATE, dt) : 0;
        // 프레임 사이에 고르게 나온 것으로 친다: 한 프레임 몫이 한 점에서 나오면 느릴 때 공이 띄엄띄엄 떨어진다.
        for (let k = 0; k < n; k++) this.puff(v, dt, (this.emitCarry[slot]! + k) / FLAME_RATE, 7.5 + Math.random() * 3, 1, flame);
        for (let k = 0; k < burst; k++) this.puff(v, dt, Math.random() * dt, 6 + Math.random() * 6, 1, hot ? flame : BACKFIRE);
      });
    }

    // 오버런 팡팡: 소리와 같은 팝 목록으로 배기구에서 짧은 불덩이
    if (pops) for (const p of pops) this.exhaustPop(p, v, model, dt);

    this.pool.update(dt);
    this.renderer.sync(this.pool);
    this.snowSpray.update(dt);
    if (this.air && this.snowy) {
      // 눈보라는 한 덩어리라 내 차 둘레의 빛을 함께 받는다.
      const [r, g, b] = this.lightAt(root.position.x, root.position.z);
      this.snowView.setLight(SNOW * r, SNOW * g, SNOW * b);
    }
    this.snowView.sync(this.snowSpray, v);
  }

  /** 새로 뿌리지 않고 남은 입자만 흘려보낸다(메뉴 배경: 직전 레이스의 연기·물보라가 공중에 멈춰 남지 않게). */
  settle(dt: number): void {
    this.pool.update(dt);
    this.renderer.sync(this.pool);
    this.snowSpray.update(dt);
    this.snowView.sync(this.snowSpray, STILL);
    this.sparks.update(dt, this.ground);
    this.sparkView.sync(this.sparks, STILL);
  }

  /** 배기구 끝의 자리(tmp)와 차의 뒤쪽(back). 배기구는 서스펜션 위 차체에 붙어 급가속이면 함께 내려간다. */
  private pipe(e: Vector3, { body }: CarModel): void {
    tmp.copy(e).applyMatrix4(body.matrixWorld);
    back.setFromMatrixColumn(body.matrixWorld, 2).negate();
  }

  /**
   * pipe()가 짚은 배기구에서 하나 뿜는다: 나온 지 age초 된 것을 sp(m/s)로, 옆으로 spread(m/s)만큼 흩어지게.
   * 가스는 차의 빠르기를 안고 나온다(비탈에서 오르내리는 것까지). 이 프레임의 pool.update가 곧 한 걸음 옮기니 그만큼 뒤에서 시작해야 배기구 끝에 그려진다.
   */
  private puff(v: Vehicle, dt: number, age: number, sp: number, spread: number, look: Flame): void {
    const vx = back.x * sp + (Math.random() - 0.5) * spread;
    const vy = back.y * sp + (Math.random() - 0.4) * spread * 0.8;
    const vz = back.z * sp + (Math.random() - 0.5) * spread;
    const step = Math.exp(-look.drag * dt) * dt;
    // 차 뒤로 늘여 그린다(빠를수록 길게). 나아가는 대로 늘이면 차가 가스만큼 느릴 때 세상 기준으로 멈춰 둥근 공이 된다.
    const long = Math.max(sp, (Math.abs(v.speed) - sp) * 0.4);
    const { fire } = this;
    this.emit({
      ...look,
      r: look.r * fire,
      g: look.g * fire,
      b: look.b * fire,
      x: tmp.x + vx * age - (v.vx + vx) * step,
      y: tmp.y + vy * age - (v.vy + vy) * step,
      z: tmp.z + vz * age - (v.vz + vz) * step,
      vx: v.vx + vx,
      vy: v.vy + vy,
      vz: v.vz + vz,
      streak: [back.x * long, back.y * long, back.z * long],
      life: look.life * (0.7 + Math.random() * 0.6),
      gravity: 0,
      glow: true,
    });
  }

  /** 배기구마다 짧은 불덩이(세기만큼 크고 많이). 가속을 뗀 오버런·리미터·변속 팝. */
  private exhaustPop(p: number, v: Vehicle, model: CarModel, dt: number): void {
    if (v.params.engine.electric) return;
    this.standOn(undefined, v.q);
    const n = Math.round(((2 + 6 * p) * 2) / model.exhausts.length), grow = 0.6 + 0.6 * p;
    model.exhausts.forEach((e, i) => {
      this.pipe(e, model);
      for (let k = 0; k < n; k++) {
        // 큰 불덩이는 양쪽에 하나씩(배기구가 넷이면 앞의 둘이 양쪽이다 — exhausts.ts)
        const core = k === 0 && p > 0.5 && i < 2, look = core ? POP_CORE : POP;
        this.puff(v, dt, 0, 2 + Math.random() * 6 * (0.5 + p), 1.4, { ...look, size0: look.size0 * (core ? 1 : 0.7 + Math.random() * 0.6) * grow });
      }
    });
  }

  dispose(): void {
    this.skids.dispose();
    this.snowView.dispose();
    this.sparkView.dispose();
  }
}
