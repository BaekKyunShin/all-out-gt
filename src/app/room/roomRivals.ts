import type { Mesh, Object3D, Scene, Texture, Vector3 } from 'three';
import { smoothstep } from '../../core/math';
import { carOrFirst } from '../../data/cars';
import type { Conditions } from '../../data/conditions';
import type { RunnerView } from '../../online/room/protocol';
import { buildCar, type CarModel } from '../../render/car/buildCar';
import { modelFitFor } from '../../render/car/carModels';
import { CarView } from '../../render/car/carView';
import { GhostCar, fetchGhostModel, ghostModelNow, type GhostCarOptions } from '../../render/car/ghostCar';
import { carTemplateNow, createAiCar } from '../../render/car/modelCar';
import { createGhostPose, type GhostPose } from '../../sim/race/motionLerp';
import type { CarSpec } from '../../sim/vehicle/types';
import type { Vehicle } from '../../sim/vehicle/vehicle';
import { overlapFade } from '../challengeMode';
import { CarMix, type RivalLook } from './carMix';
import { friendPaint, type FriendPaint } from './friendPaint';
import type { SceneCar } from './roomCars';
import { MELT_AT, meltedAt, Rehearsal, settledAt } from './roomDepart';

/** 기록 도전의 반투명한 차보다 또렷하게(불투명도 약 0.5): 지나간 기록이 아니라 지금 겨루는 상대다. */
const OPACITY = 1.6;
/** 낮에도 켜 두는 미등: 온몸이 비치는 차라 어디가 뒤인지 알려 준다. */
const DAY_TAIL = 0.35;
/** 내 차와 겹쳐도 이만큼은 남긴다. 다 숨기면 소식이 끊긴 것과 같아 보인다. */
const OVERLAP_FLOOR = 0.3;
/**
 * 내 차와 카메라 사이로 넘어온 차는 내 차 위에 그려져, 그 미등이 내 차의 미등이나 경고로 읽힌다. 꽁무니가 내 차 꽁무니에 TAIL_NEAR(m) 앞까지 오면
 * 미등이 꺼지기 시작해 나란해지면 꺼져 있고, 거기서 뒤로 BETWEEN_FULL(m)까지 몸도 BETWEEN_SIGHT만 남는다. 먼 추적 카메라(9.5m 뒤)를 지나면 원래대로 돌아온다.
 */
const TAIL_NEAR = 1.5, BETWEEN_FULL = 2, BETWEEN_SIGHT = 0.15, BETWEEN_END = 9, BETWEEN_GONE = 12;
/** 옆으로 맞닿는 거리의 이 배수를 벗어나면 옆 차로의 차다. */
const BESIDE = 1.6;
/** 카메라에서 NEAR(m)까지는 NEAR_FADE로 옅고 FAR부터 다 보인다: 출발할 때 옆에 선 차가 화면을 덮지 않게. */
const NEAR = 7, FAR = 17, NEAR_FADE = 0.5;
/** 대기실에서 돌아 들어가는 카메라는 친구 차 바로 곁을 지난다: 그동안은 from(m)부터 옅어져 to에서 sight만 남는다. */
const TURN_NEAR = { from: 7, to: 3.2, sight: 0.3 } as const;

/** 방의 친구 한 사람의 차. */
export type FriendCar = Pick<RunnerView, 'id' | 'carId' | 'paint'>;

/** 방의 AI 차의 번호(room.ai의 n번): 선수 번호와 겹치지 않는다. */
export const aiCarId = (n: number): number => -1 - n;

/** 이 판을 달리는 사람. */
export interface RivalRunner extends FriendCar {
  readonly look: RivalLook;
}

/** 이 판의 AI 차. 단단한 차(view)는 Rivals가 짓고 움직인다. */
export interface RivalAi extends RivalRunner {
  readonly view: CarView;
}

/** 방의 규칙과 AI. */
export interface RoomField<A extends FriendCar> {
  /** 친구 차끼리 부딪힌다: 통과하는 동안에만 반투명하다. 아니면 늘 반투명하다. */
  bump?: boolean;
  /** AI 차들(번호는 aiCarId). 어느 방에서나 부딪힌다. */
  ai?: readonly A[];
}

/** 반투명한 몸. */
export type RivalBody = Pick<GhostCar, 'root' | 'show' | 'apply' | 'update' | 'hide' | 'dispose'> & Required<Pick<GhostCarOptions, 'look'>>;

/** 달리는 친구 차 하나. 이름표와 미니맵도 여기서 읽는다. */
export interface RoomRival {
  /** 달리는 사람(RaceView.runners)의 차례. */
  readonly runner: number;
  readonly spec: CarSpec;
  readonly paint: FriendPaint;
  readonly ghost: RivalBody;
  /** 단단한 차. 통과하는 방이거나 아직 짓지 못했으면 없다. */
  solid: CarView | undefined;
  /** 이번 프레임에 보이는 몸(둘 다 보이면 단단한 차). 아무것도 보이지 않으면 없다. */
  root: Object3D | undefined;
  /** 이번 프레임에 그린 자세. */
  readonly pose: GhostPose;
  /** 소식이 끊긴 만큼 옅어진 정도(1 = 이어짐, 0 = 사라짐). 내 차를 가려 옅어진 몫은 들어 있지 않다. */
  fade: number;
  /** 카메라에서의 거리(m). */
  distance: number;
}

export interface RoomRivalsDeps {
  /**
   * 차 원본 받기(기본 fetchGhostModel). 받는 차례는 부르는 쪽의 줄(LoadLine)이 정한다. 못 받으면 거부해야 한다: 다른 차체로 대신하면 받은 것으로 알고 다시 받지 않는다.
   * wanted = 아직 쓸 차인가. 기다리는 동안 그 친구가 차를 바꿨거나 나갔으면 받지 않고 거부하면 된다.
   */
  load?: (spec: CarSpec, devModel: boolean, wanted: () => boolean) => Promise<CarModel>;
  /** 처음 보일 때 멈칫하지 않게 셰이더를 미리 짓는다. */
  compile?: (root: Object3D) => Promise<void>;
  /** 대기실에 서 있던 것과 같은 단단한 차를 바로 짓는다(기본 solidNow). */
  solid?: (spec: CarSpec, paint: number | null, devModel: boolean) => SceneCar;
  /** 단단한 차의 셰이더를, 반사맵까지 입힌 채로. */
  warm?: (model: CarModel) => Promise<void>;
  devModel?: boolean;
  body?: (scene: Scene, options: Required<GhostCarOptions>) => RivalBody;
}

/** 받아 둔 차. */
interface Garage {
  readonly body: RivalBody;
  carId: string;
  paint: number | null;
  /** 받는 중이거나 받은 것. 실패하면 비운다(다음에 다시 받는다). */
  loading: Promise<void> | undefined;
  ready: boolean;
  /** 부딪히는 방의 단단한 차. solidReady = 셰이더까지 지었다. */
  solid: SceneCar | undefined;
  solidReady: boolean;
}

interface Racing extends RoomRival {
  /** 선수 번호(AI면 aiCarId). */
  readonly id: number;
  readonly look: RivalLook;
  readonly mix: CarMix;
  /** 단단한 몸이 있는 차다(아직 짓지 못했더라도). */
  readonly hard: boolean;
  /** 반투명한 몸을 지었다. */
  ready: boolean;
  /** 반투명한 차가 떠오르기 시작한 뒤로(초, 그 전이면 음수). 다 떠오른 차는 끝없음. */
  since: number;
}

/** 놓인 자리와 방향. */
interface Placed {
  x: number;
  z: number;
  yaw: number;
}

/**
 * 친구 방에서 함께 달리는 차들(최대 7대)의 그림. 차마다 몸이 둘이다: 부딪히는 차는 단단하고(친구의 것은 여기서, AI의 것은 Rivals가 짓는다),
 * 나와 서로 지나가는 동안과 통과하는 방의 친구 차는 반투명하다. 방에 있는 동안 하나를 두고 판마다 다시 쓴다.
 * 대기실에서 prepare로 받아 두고, 출발하면 start, 매 프레임 place(카메라를 정하기 전)와 update(정한 뒤), 판이 끝나면 stop.
 */
export class RoomRivals {
  private readonly scene: Scene;
  private readonly deps: RoomRivalsDeps;
  private readonly garage = new Map<number, Garage>();
  private racing: Racing[] = [];
  private bots: Racing[] = [];
  /** 차를 못 받은 사람이 이번 판에 쓰는, 그 자리에서 지은 몸. */
  private spares: { dispose(): void }[] = [];
  private spareBodies: RivalBody[] = [];
  /** 아직 짓지 않은 몸. 하나가 수십 ms라 프레임마다 하나씩 짓는다. */
  private toBuild: ((alpha: number) => void)[] = [];
  /** 친구의 단단한 차들(지은 것만). */
  private hard: { view: CarView; vehicle: Vehicle }[] = [];
  /** 달리는 동안 바뀐 방 사람들. 판이 끝나면 맞춘다. */
  private later: Parameters<RoomRivals['prepare']> | undefined;
  private bump = false;
  private conditions: Conditions | undefined;
  private env: [map: Texture | null, level: number] = [null, 1];
  private headlights = 0;
  /** 대기실에서 돌아 들어가기 시작한 뒤로(초). 돌지 않는 판이면 끝없음. */
  private turned = Infinity;
  /** 받은 차를 대기실에서 한 번 그려 둔다. */
  private readonly rehearsal = new Rehearsal();
  private mine!: CarSpec['dims'];

  constructor(scene: Scene, deps: RoomRivalsDeps = {}) {
    this.scene = scene;
    this.deps = deps;
    scene.add(this.rehearsal.root);
  }

  /** 이번 판의 친구 차들. 판이 없으면 비어 있다. */
  get cars(): readonly RoomRival[] {
    return this.racing;
  }

  /** 친구의 단단한 차와 그 차의 몸: 물보라 · 스치는 소리 · 반사 · 가까운 차 고르기가 AI 차와 함께 읽는다. 반투명한 동안에는 숨어 있다(root.visible). */
  get solids(): readonly { readonly view: CarView; readonly vehicle: Vehicle }[] {
    return this.hard;
  }

  /** 그 차의 반투명한 몸(시험 · 개발용 화면). */
  ghostOf(id: number): RivalBody | undefined {
    return this.all.find((c) => c.id === id)?.ghost;
  }

  /** 받은 차 가운데 아직 한 번도 그리지 않은 것이 있다: 이때 떠나면 도는 첫머리가 멈칫할 수 있다. */
  get rehearsing(): boolean {
    return this.rehearsal.busy || [...this.garage.values()].some((k) => k.solid && !k.solidReady);
  }

  /**
   * 대기실: 방 친구들(나를 뺀)과 AI의 차를 받아 숨긴 채 다 꾸며 둔다. 방이 바뀔 때마다 부르면 바뀐 것만 한다.
   * 모두 준비되면 끝난다(못 받은 차가 있어도 끝난다). 달리는 동안에는 적어 두기만 한다 — 차를 짓느라 화면이 멈칫한다.
   */
  async prepare(friends: readonly FriendCar[], { bump = false, ai = [] }: RoomField<FriendCar> = {}): Promise<void> {
    if (this.racing.length > 0) {
      this.later = [friends, { bump, ai }];
      return;
    }
    this.bump = bump;
    const cars = [...friends, ...ai];
    for (const [id, kept] of this.garage) {
      if (cars.some((f) => f.id === id)) continue;
      this.garage.delete(id);
      kept.body.dispose();
      this.soften(kept);
    }
    await Promise.all(cars.map((f) => this.fetch(f)));
  }

  /**
   * 출발 자리에 세운다. 아직 못 받은 차는 이 판 동안 직접 만든 차체로 달린다: 달리는 중에 바꾸면 눈에 띈다.
   * standing = 대기실의 불투명한 차가 그 자리에 서 있는 사람들(선수 번호). 주면 카메라가 도는 동안 이어받는다(단단한 차는 바로, 반투명한 차는 떠오르며)
   * — 없으면 처음부터 모두 서 있다.
   */
  start(runners: readonly RivalRunner[], me: number, { bump = false, ai = [], standing }: RoomField<RivalAi> & { standing?: ReadonlySet<number> | undefined } = {}): void {
    this.clear();
    this.mine = carOrFirst(runners[me]!.carId).dims;
    this.turned = standing ? 0 : Infinity;
    runners.forEach((r, i) => {
      if (i !== me) this.racing.push(this.enter(r, i, bump, standing !== undefined && !bump));
    });
    ai.forEach((r, i) => {
      const car = this.enter(r, runners.length + i, true, false);
      car.solid = r.view;
      this.bots.push(car);
      this.toBuild.push(() => void this.warmDots(r.view.model)); // 판마다 새로 지은 차라 대기실에서 해 둘 수 없다
    });
    // 보이지 않는 차라 반투명한 몸보다 먼저 짓는다
    this.toBuild.unshift(...this.racing.flatMap((car) => (car.hard ? this.harden(car, runners[car.runner]!) : [])));
  }

  /** 달릴 차가 그 자리에 섰거나 떠오르기 시작했다(또는 그 사람이 달리지 않는다): 대기실의 차를 치우기 시작해도 된다. */
  covered(id: number): boolean {
    const car = this.racing.find((c) => c.id === id);
    return !car || (car.hard ? car.solid !== undefined : car.ready && car.since >= 0);
  }

  /** 이어받기를 지금 끝낸다. */
  settle(): void {
    this.turned = Infinity;
    for (const car of this.racing) car.since = Infinity;
  }

  /** 매 프레임, 카메라를 정하기 전: 친구의 단단한 차를 판의 자리에 놓는다. alpha = 앞 틱과 지금 사이(RoomFrame). */
  place(alpha: number, headlights: number): void {
    this.headlights = headlights;
    for (const { solid, look } of this.racing) {
      if (!solid) continue;
      solid.headlights = headlights;
      solid.update(look.vehicle, look.prev, alpha);
    }
  }

  /** 매 프레임, 카메라를 정한 뒤. me = 화면의 내 차, dt = 바퀴를 굴릴 시간(초). */
  update(alpha: number, me: Placed, camera: Vector3, dt: number): void {
    this.toBuild.shift()?.(alpha);
    this.turned += dt;
    const settled = settledAt(this.turned);
    for (const car of this.all) {
      const { pose, look, solid, mix, ghost } = car;
      look.poseAt(alpha, pose);
      car.fade = look.fade();
      car.distance = Math.hypot(pose.x - camera.x, pose.y - camera.y, pose.z - camera.z);
      if (car.ready || car.since < 0) car.since += dt;
      mix.update(!car.hard || look.passing(), dt, look.moved());
      // 한쪽 몸을 아직 짓지 못했으면 지은 쪽이 온전히 선다
      const glass = !solid ? 1 : car.ready ? mix.ghost : 0;
      if (solid) melt(solid.model, 1 - (1 - glass) * mix.rise);
      if (car.ready) {
        const over = this.over(car, me), behind = -this.lead(car, me);
        const near = 1 - smoothstep(TURN_NEAR.to, TURN_NEAR.from, car.distance);
        const sight = this.sight(car, me, over * smoothstep(0, BETWEEN_FULL, behind)) * (1 - (1 - TURN_NEAR.sight) * near * (1 - settled));
        ghost.update(pose, camera, dt, car.fade * sight * meltedAt(car.since) * glass * mix.rise, settled * (1 - over * (1 - smoothstep(0, TAIL_NEAR, -behind))));
      }
      car.root = [solid?.model.root, ghost.root].find((o) => o?.visible);
    }
  }

  /** 모션 블러가 따로 움직임을 계산할 차들에 보이는 친구 차를 더한다(그 가운데 가까운 셋만 쓴다 — MotionHistory). AI의 단단한 차는 부르는 쪽이 이미 넣었다. */
  blurInto(roots: Object3D[]): void {
    for (const { root } of this.racing) if (root) roots.push(root);
    for (const { root, solid } of this.bots) if (root && root !== solid?.model.root) roots.push(root);
  }

  /** 시간대 · 날씨. */
  apply(conditions: Conditions): void {
    this.conditions = conditions;
    for (const { body } of this.garage.values()) body.apply(conditions);
    for (const body of this.spareBodies) body.apply(conditions);
  }

  /** 단단한 차의 반사맵(AI 차와 같다). */
  setEnvironment(map: Texture | null, level: number): void {
    this.env = [map, level];
    for (const { view } of this.hard) view.model.setEnvironment(map, level);
  }

  /** 판이 끝났다(대기실로 · 나가기): 모두 숨기고, 그동안 미룬 차를 받는다. */
  stop(): void {
    this.clear();
    const { later } = this;
    this.later = undefined;
    if (later) void this.prepare(...later);
  }

  dispose(): void {
    this.clear();
    this.later = undefined;
    for (const kept of this.garage.values()) {
      kept.body.dispose();
      this.soften(kept);
    }
    this.garage.clear();
    this.rehearsal.root.removeFromParent();
  }

  private get all(): readonly Racing[] {
    return this.bots.length > 0 ? [...this.racing, ...this.bots] : this.racing;
  }

  private clear(): void {
    for (const { ghost } of this.all) ghost.hide();
    for (const { solid } of this.bots) if (solid) melt(solid.model, 0); // Rivals가 다음 판에 다시 쓴다
    for (const { view } of this.hard) view.model.root.removeFromParent();
    for (const body of this.spares) body.dispose();
    this.racing = [];
    this.bots = [];
    this.hard = [];
    this.spares = [];
    this.spareBodies = [];
    this.toBuild = [];
  }

  /** 판에 들인다. rising = 대기실의 차가 서 있는 동안 떠오른다. */
  private enter(r: RivalRunner, runner: number, hard: boolean, rising: boolean): Racing {
    const { id, carId, look } = r, kept = this.garage.get(id), ready = kept?.ready === true && kept.carId === carId;
    const paint = friendPaint(r), spec = carOrFirst(carId);
    const ghost = ready ? kept.body : this.build(paint, async (s, dev) => ghostModelNow(s, dev));
    const car: Racing = {
      id, runner, spec, paint, look, ghost, ready, hard, solid: undefined, root: undefined,
      mix: new CarMix(!hard), pose: createGhostPose(), fade: 0, distance: Infinity, since: rising ? -MELT_AT : Infinity,
    };
    if (ready) {
      this.dress(ghost, paint);
      void ghost.show(spec, this.deps.devModel ?? false); // 지난 판 끝에 숨겼다(같은 차라 다시 받지 않는다)
    } else {
      this.spares.push(ghost);
      this.spareBodies.push(ghost);
      const build = (): void => void this.bring(ghost, spec).then(() => (car.ready = true));
      this.toBuild.push(build);
    }
    return car;
  }

  /** 친구의 단단한 차를 세운다. 받아 둔 것이 없으면 돌려주는 일을 차례가 왔을 때 하면 된다. */
  private harden(car: Racing, { carId, paint, look }: RivalRunner): RoomRivals['toBuild'] {
    const stand = (model: SceneCar): void => {
      const { view } = this.hard[this.hard.push({ view: new CarView(model), vehicle: look.vehicle }) - 1]!;
      model.setEnvironment(...this.env);
      model.root.visible = false; // 다음 update가 자리에 놓고 보인다
      this.scene.add(model.root);
      car.solid = view;
    };
    const kept = this.garage.get(car.id);
    if (kept?.solid && kept.solidReady && kept.carId === carId) {
      kept.solid.setPaint?.(paint);
      stand(kept.solid);
      return [];
    }
    return [(alpha) => {
      const model = this.model(car.spec, paint);
      this.spares.push(model);
      stand(model);
      void this.warmDots(model);
      this.place(alpha, this.headlights);
    }];
  }

  private model(spec: CarSpec, paint: number | null): SceneCar {
    return (this.deps.solid ?? solidNow)(spec, paint, this.deps.devModel ?? false);
  }

  /** 꽁무니가 내 차 꽁무니보다 앞선 거리(m, 뒤면 음수). */
  private lead({ pose, spec: { dims } }: RoomRival, me: Placed): number {
    return (pose.x - me.x) * Math.sin(me.yaw) + (pose.z - me.z) * Math.cos(me.yaw) + (this.mine.length - dims.length) / 2;
  }

  /** 내 차와 같은 줄에 있나(0~1). 옆 차로로 벗어나거나 카메라보다 뒤로 가면 0. */
  private over(car: RoomRival, me: Placed): number {
    const { pose, spec: { dims } } = car;
    const beside = Math.abs((pose.x - me.x) * Math.cos(me.yaw) - (pose.z - me.z) * Math.sin(me.yaw)) / ((this.mine.width + dims.width) / 2);
    return (1 - smoothstep(1, BESIDE, beside)) * (1 - smoothstep(BETWEEN_END, BETWEEN_GONE, -this.lead(car, me)));
  }

  /** 내 차를 가리는 만큼 옅게(0~1). between = 내 차와 카메라 사이로 넘어온 정도. */
  private sight({ pose, spec: { dims }, distance }: RoomRival, me: Placed, between: number): number {
    const apart = overlapFade(pose.x - me.x, pose.z - me.z, me.yaw, (this.mine.length + dims.length) / 2, (this.mine.width + dims.width) / 2);
    const own = OVERLAP_FLOOR + (1 - OVERLAP_FLOOR) * apart;
    return (own + (BETWEEN_SIGHT - own) * between) * (NEAR_FADE + (1 - NEAR_FADE) * smoothstep(NEAR, FAR, distance));
  }

  private fetch(friend: FriendCar): Promise<void> {
    const { id, carId } = friend, paint = friendPaint(friend);
    let kept = this.garage.get(id);
    if (!kept) this.garage.set(id, (kept = { body: this.keep(id, paint), carId, paint: friend.paint, loading: undefined, ready: false, solid: undefined, solidReady: false }));
    else this.dress(kept.body, paint);
    kept.paint = friend.paint;
    if (kept.carId === carId) {
      kept.solid?.setPaint?.(friend.paint);
      if (kept.ready) return this.solidify(id, kept);
      if (kept.loading) return kept.loading;
    }
    this.soften(kept);
    const loading: Promise<void> = this.bring(kept.body, carOrFirst(carId)).then(
      () => {
        if (kept.loading !== loading) return;
        kept.ready = true;
        const parts: Mesh[] = [];
        kept.body.root?.traverse((o) => void ((o as Mesh).isMesh && parts.push(o as Mesh)));
        this.rehearsal.add(parts);
        return this.solidify(id, kept);
      },
      (e: unknown) => {
        if (kept.loading !== loading || this.garage.get(id) !== kept) return;
        kept.loading = undefined;
        console.warn(`친구 차를 받지 못했다(${carId})`, e);
      },
    );
    return Object.assign(kept, { carId, loading, ready: false }).loading;
  }

  /** 부딪히는 방: 원본을 받은 친구의 단단한 차까지 지어, 셰이더와 처음 그리는 일을 대기실에서 마친다. */
  private async solidify(id: number, kept: Garage): Promise<void> {
    if (!this.bump || id < 0 || kept.solid || this.garage.get(id) !== kept) return;
    const model = (kept.solid = this.model(carOrFirst(kept.carId), kept.paint));
    await this.deps.warm?.(model);
    await this.warmDots(model);
    if (kept.solid !== model) return;
    kept.solidReady = true;
    this.rehearsal.addRacer(model);
  }

  /** 서로 지나가며 지우는 모습의 재질과 셰이더를 짓는다. */
  private warmDots(model: SceneCar): Promise<void> | undefined {
    model.melt?.(0.5);
    const warmed = this.deps.warm?.(model);
    model.melt?.(0);
    return warmed;
  }

  private soften(kept: Garage): void {
    kept.solid?.dispose();
    kept.solid = undefined;
    kept.solidReady = false;
  }

  /** 원본을 받아 둘 몸. 그 사람이 마지막으로 고른 차만 쓸 차다. */
  private keep(id: number, paint: FriendPaint): RivalBody {
    const { load = fetchGhostModel } = this.deps;
    let last = 0;
    const body: RivalBody = this.build(paint, (spec, dev) => {
      const turn = ++last;
      return load(spec, dev, () => turn === last && this.garage.get(id)?.body === body);
    });
    return body;
  }

  /** 차를 끼우고 셰이더까지 짓는다. */
  private async bring(body: RivalBody, spec: CarSpec): Promise<void> {
    await body.show(spec, this.deps.devModel ?? false);
    if (body.root) await this.deps.compile?.(body.root);
  }

  private build(paint: FriendPaint, load: NonNullable<GhostCarOptions['load']>): RivalBody {
    const options = { load, look: lookOf(paint) };
    const body = this.deps.body?.(this.scene, options) ?? new GhostCar(this.scene, options);
    if (this.conditions) body.apply(this.conditions);
    return body;
  }

  private dress(body: RivalBody, paint: FriendPaint): void {
    body.look = lookOf(paint);
  }
}

/** 친구 차의 모습. */
export const lookOf = ({ body, rim, light }: FriendPaint): Required<GhostCarOptions>['look'] => ({ body, rim, light, opacity: OPACITY, shade: 1, dayTail: DAY_TAIL });

/** 받아 둔 원본으로(없으면 직접 만든 차체로) 지은 단단한 차. */
export function solidNow(spec: CarSpec, paint: number | null, devModel: boolean): SceneCar {
  const fit = modelFitFor(spec, devModel), template = fit && carTemplateNow(spec, fit);
  return template ? createAiCar(template, spec, paint) : buildCar(spec, paint ?? undefined);
}

/** 단단한 차를 k만큼 지운다(0 = 온전하다, 1 = 숨는다). 서서히 지울 수 없는 차체는 절반에서 끊는다. */
function melt(model: SceneCar, k: number): void {
  model.root.visible = model.melt ? k < 1 : k < 0.5;
  model.melt?.(k);
}
