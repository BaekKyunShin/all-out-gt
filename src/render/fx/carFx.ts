import { Vector3, type Scene } from 'three';
import type { Conditions } from '../../data/conditions';
import type { Contact } from '../../sim/collision/collision';
import { SURFACES } from '../../sim/track/surfaces';
import type { Vehicle } from '../../sim/vehicle/vehicle';
import type { CarModel } from '../car/buildCar';
import { ParticlePool, type SpawnParams } from './fxCore';
import { ParticleRenderer } from './particleRenderer';
import { SkidMarks } from './skidMarks';
import { SnowRenderer } from './snowRenderer';
import { SnowSpray } from './snowSpray';

const tmp = new Vector3();
const fwd = new Vector3();
/** 긁힘 불꽃 줄기의 초당 개수 이월 칸(emitCarry). */
const SCRAPE_SLOT = 13;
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
  private time = 0;
  private lastGear = 1;
  private wet = 0;
  /** 눈 덮인 노면인가 — 타이어 연기·흙먼지·물보라 대신 눈이 튄다. */
  private snowy = false;
  private night = false;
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
    const flakes = Math.round(maxParticles / 4);
    this.snowSpray = new SnowSpray(flakes);
    this.snowView = new SnowRenderer(scene, flakes);
  }

  apply(c: Conditions): void {
    this.wet = c.wetness;
    this.snowy = c.snowCover > 0.5;
    if (!this.snowy) this.snowSpray.clear();
    const night = c.time === 'night';
    this.night = night;
    const k = night ? 0.28 : c.time === 'sunset' ? 0.75 : 0.95;
    this.renderer.setLight(k, k * (night ? 1.05 : 0.97), k * (night ? 1.2 : 0.95));
    // 눈은 그 시간의 빛에 물든다: 밤은 가로등·전조등, 노을은 누런 하늘(연기의 푸른 밤빛을 쓰면 눈밭 위에 푸른 얼룩으로 뜬다)
    if (night) this.snowView.setLight(0.46, 0.42, 0.39);
    else if (c.time === 'sunset') this.snowView.setLight(0.76, 0.69, 0.62);
    else this.snowView.setLight(k, k, k);
  }

  /** 프레임당 n개(소수점은 다음 프레임으로 이월). */
  private count(slot: number, rate: number, dt: number): number {
    const v = this.emitCarry[slot]! + rate * dt;
    const n = Math.floor(v);
    this.emitCarry[slot] = v - n;
    return n;
  }

  private emit(p: Partial<SpawnParams>): void {
    Object.assign(spawn, p);
    this.pool.spawn(spawn);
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
    // 밤에는 주변광(uLight)이 어두워 물안개가 안 보이므로 색을 조금 올려 둔다(가로등·뒤차 불빛에 비친 안개).
    const tone = this.night ? 1.05 : 0.88;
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
        r: tone,
        g: tone * 1.02,
        b: tone * 1.06,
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
        r: tone,
        g: tone * 1.02,
        b: tone * 1.06,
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
        r: 0.42,
        g: 0.035,
        b: 0.02,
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
  update(dt: number, v: Vehicle, model: CarModel, contact: Contact | null, roadY: number, pops?: readonly number[]): void {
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
      const surf = SURFACES[w.surface];
      const onRoad = w.surface === 'asphalt' || w.surface === 'curb';
      const sliding = !v.airborne && onRoad && w.skid > 0.32 && speed > 2.5;
      const heading = v.yaw + (i < 2 ? w.steer : 0);
      this.skids.add(i, sliding, tmp.x, tmp.y + 0.015, tmp.z, Math.sin(heading), Math.cos(heading), wp.width * 0.42, (w.skid - 0.25) * 1.4, this.time);

      if (this.snowy) this.snowSpray.wheel(v, i, tmp, v, dt);
      // 타이어 연기(젖은 길에서는 하얀 물안개). 눈길에서는 위의 눈이 대신한다.
      if (sliding && w.skid > 0.42 && !this.snowy) {
        const rate = (w.skid - 0.35) * 70 * Math.min(1, speed / 12 + 0.3);
        const n = this.count(i, rate, dt);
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
            r: white ? 0.95 : 0.86,
            g: white ? 0.96 : 0.86,
            b: white ? 1 : 0.88,
            a: white ? 0.28 : 0.42,
            drag: 1.4,
            gravity: 0.35,
            glow: false,
          });
        }
      }
      // 흙·자갈·잔디 먼지
      if (!v.airborne && surf.dust > 0 && speed > 4 && !this.snowy) {
        const n = this.count(4 + i, surf.dust * speed * 1.6, dt);
        for (let k = 0; k < n; k++) {
          this.emit({
            x: tmp.x,
            y: tmp.y + 0.2,
            z: tmp.z,
            vx: v.vx * 0.15 + (Math.random() - 0.5) * 2,
            vy: 0.8 + Math.random() * 1.5,
            vz: v.vz * 0.15 + (Math.random() - 0.5) * 2,
            life: 1.4 + Math.random(),
            size0: 0.6,
            size1: 3.2,
            r: 0.55,
            g: 0.45,
            b: 0.33,
            a: 0.38,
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

    // 벽·차에 부딪히면 불꽃 다발, 닿은 채 긁는 동안은 긁는 속도만큼 이어지는 불꽃 줄기
    if (contact) this.sparks(dt, v, contact, roadY);

    // 니트로 화염 / 변속 역화
    const gear = v.gearbox.gear;
    const backfire = gear > this.lastGear && v.rpm > v.params.engine.redlineRpm * 0.75 && !v.params.engine.electric;
    this.lastGear = gear;
    if (v.nitroActive || backfire) {
      for (const e of model.exhausts) {
        tmp.copy(e).applyMatrix4(root.matrixWorld);
        const n = backfire ? 10 : this.count(12, 90, dt);
        for (let k = 0; k < n; k++) {
          const sp = 6 + Math.random() * 6;
          const hot = v.nitroActive;
          this.emit({
            x: tmp.x,
            y: tmp.y,
            z: tmp.z,
            vx: v.vx - fwd.x * sp + (Math.random() - 0.5),
            vy: (Math.random() - 0.3) * 0.8,
            vz: v.vz - fwd.z * sp + (Math.random() - 0.5),
            life: 0.08 + Math.random() * 0.1,
            size0: hot ? 0.22 : 0.3,
            size1: 0.05,
            r: hot ? 0.55 : 1.8,
            g: hot ? 0.75 : 0.7,
            b: hot ? 2.2 : 0.2,
            a: 1,
            drag: 3,
            gravity: 0,
            glow: true,
          });
        }
      }
    }

    // 오버런 팡팡: 소리와 같은 팝 목록으로 배기구에서 짧은 불덩이
    if (pops) for (const p of pops) this.exhaustPop(p, v, model);

    this.pool.update(dt);
    this.renderer.sync(this.pool);
    this.snowSpray.update(dt);
    this.snowView.sync(this.snowSpray);
  }

  /** 새로 뿌리지 않고 남은 입자만 흘려보낸다(메뉴 배경: 직전 레이스의 연기·물보라가 공중에 멈춰 남지 않게). */
  settle(dt: number): void {
    this.pool.update(dt);
    this.renderer.sync(this.pool);
    this.snowSpray.update(dt);
    this.snowView.sync(this.snowSpray);
  }

  /**
   * 불꽃: 세게 부딪힌 순간 한 다발(충격량만큼), 닿은 채 미끄러지는 동안은 초당 (60 + 속도×16)개 줄기.
   * 불꽃은 차 속도를 물려받아 접점에서 흩날리며 뒤로 처지고(속도 방향으로 늘여 그려 줄무늬), 일부는 오래 남는 불티.
   */
  private sparks(dt: number, v: Vehicle, c: Contact, roadY: number): void {
    const burst = c.impulse > 600 ? Math.min(36, Math.round(6 + c.impulse / 700)) : 0;
    const stream = c.slide > 2.5 ? this.count(SCRAPE_SLOT, 60 + c.slide * 16, dt) : 0;
    const n = Math.min(60, burst + stream);
    const sp0 = Math.hypot(v.vx, v.vz) || 1;
    const bx = -v.vx / sp0;
    const bz = -v.vz / sp0;
    for (let k = 0; k < n; k++) {
      const big = k < burst;
      const ember = Math.random() < 0.18;
      let sx: number;
      let sz: number;
      if (big) {
        // 부딪힌 순간: 접점에서 사방으로 튀는 다발
        const a = Math.random() * Math.PI * 2;
        const sp = 4 + Math.random() * 9;
        sx = Math.cos(a) * sp + c.nx * (1.5 + Math.random() * 3);
        sz = Math.sin(a) * sp + c.nz * (1.5 + Math.random() * 3);
      } else {
        // 긁는 동안: 벽을 따라 뒤로 뿜어지는 수탉 꼬리(차에서 보면 뒤·벽 바깥쪽·위로)
        const back = 2 + Math.random() * 5;
        const out = 0.4 + Math.random() * 2.2;
        sx = bx * back + c.nx * out + (Math.random() - 0.5) * 1.2;
        sz = bz * back + c.nz * out + (Math.random() - 0.5) * 1.2;
      }
      const carry = 0.7 + Math.random() * 0.25;
      this.emit({
        x: c.x + (Math.random() - 0.5) * 0.25,
        y: roadY + 0.2 + Math.random() * 0.4,
        z: c.z + (Math.random() - 0.5) * 0.25,
        vx: v.vx * carry + sx,
        vy: 0.8 + Math.random() * (big ? 5 : 3),
        vz: v.vz * carry + sz,
        life: ember ? 0.5 + Math.random() * 0.4 : 0.2 + Math.random() * 0.3,
        size0: ember ? 0.08 : 0.13,
        size1: 0.03,
        r: 2.2,
        g: ember ? 0.75 : 1.25,
        b: ember ? 0.18 : 0.45,
        a: 1,
        drag: ember ? 1.2 : 2.2,
        gravity: -9.8,
        glow: true,
      });
    }
  }

  /** 배기구마다 짧은 불덩이(세기만큼 크고 많이). 가속을 뗀 오버런·리미터·변속 팝. */
  private exhaustPop(p: number, v: Vehicle, model: CarModel): void {
    if (v.params.engine.electric) return;
    fwd.set(Math.sin(v.yaw), 0, Math.cos(v.yaw));
    for (const e of model.exhausts) {
      tmp.copy(e).applyMatrix4(model.root.matrixWorld);
      const n = Math.round(2 + 6 * p);
      for (let k = 0; k < n; k++) {
        const sp = 2 + Math.random() * 6 * (0.5 + p);
        const core = k === 0 && p > 0.5;
        this.emit({
          x: tmp.x,
          y: tmp.y,
          z: tmp.z,
          vx: v.vx - fwd.x * sp + (Math.random() - 0.5) * 1.4,
          vy: (Math.random() - 0.2) * 1.2,
          vz: v.vz - fwd.z * sp + (Math.random() - 0.5) * 1.4,
          // 60fps에서 5~12프레임: 짧지만 낮은 프레임에서도 한 번은 그려지게
          life: 0.08 + Math.random() * 0.08 + (core ? 0.05 : 0),
          size0: (core ? 0.5 : 0.18 + Math.random() * 0.18) * (0.6 + 0.6 * p),
          size1: 0.04,
          r: 2.1,
          g: core ? 1.1 : 0.75,
          b: core ? 0.35 : 0.16,
          a: 1,
          drag: 7,
          gravity: 0,
          glow: true,
        });
      }
    }
  }

  dispose(): void {
    this.skids.dispose();
    this.snowView.dispose();
  }
}
