import type { Mesh, Object3D, Scene, Vector3 } from 'three';
import { smoothstep } from '../../core/math';
import { CARS, carById } from '../../data/cars';
import type { Conditions } from '../../data/conditions';
import type { RunnerView } from '../../online/room/protocol';
import type { CarModel } from '../../render/car/buildCar';
import { GhostCar, fetchGhostModel, ghostModelNow, type GhostCarOptions } from '../../render/car/ghostCar';
import { createGhostPose, type GhostPose } from '../../sim/race/motionLerp';
import type { Track } from '../../sim/track/track';
import type { CarSpec } from '../../sim/vehicle/types';
import { overlapFade } from '../challengeMode';
import { friendPaint, type FriendPaint } from './friendPaint';
import type { LivePoseBuffer } from './livePoseBuffer';
import { MELT_AT, meltedAt, Rehearsal, settledAt } from './roomDepart';
import { holdInWalls } from './wallHold';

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

/** 이 판을 달리는 사람. log = 받은 자세(판마다 새것 — 출발 자리의 0틱 표본이 들어 있다). */
export interface RivalRunner extends FriendCar {
  readonly log: Pick<LivePoseBuffer, 'poseAt' | 'fadeAt'>;
}

/** 친구 차의 몸. 지금은 반투명한 차(GhostCar)뿐이고, 부딪히는 레이스(2-b)의 단단한 차가 이 자리에 온다. */
export type RivalBody = Pick<GhostCar, 'root' | 'show' | 'apply' | 'update' | 'hide' | 'dispose'> & Required<Pick<GhostCarOptions, 'look'>>;

/** 달리는 친구 차 하나. 이름표와 미니맵도 여기서 읽는다. */
export interface RoomRival {
  /** 달리는 사람(RaceView.runners)의 차례. */
  readonly runner: number;
  readonly spec: CarSpec;
  readonly paint: FriendPaint;
  readonly body: RivalBody;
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
  devModel?: boolean;
  body?: (scene: Scene, options: Required<GhostCarOptions>) => RivalBody;
}

/** 받아 둔 차. */
interface Garage {
  readonly body: RivalBody;
  carId: string;
  /** 받는 중이거나 받은 것. 실패하면 비운다(다음에 다시 받는다). */
  loading: Promise<void> | undefined;
  ready: boolean;
}

interface Racing extends RoomRival {
  /** 선수 번호. */
  readonly id: number;
  readonly log: RivalRunner['log'];
  /** 벽 안에 세울 때의 크기. */
  readonly half: { halfLength: number; halfWidth: number };
  /** 앞 프레임의 트랙 index(holdInWalls). */
  hint: number;
  ready: boolean;
  /** 떠오르기 시작한 뒤로(초, 그 전이면 음수). 다 떠오른 차는 끝없음. */
  since: number;
}

/** 놓인 자리와 방향. */
interface Placed {
  x: number;
  z: number;
  yaw: number;
}

const specOf = (carId: string): CarSpec => carById(carId) ?? CARS[0]!;

/**
 * 친구 방에서 함께 달리는 친구들의 차(최대 7대). 방에 있는 동안 하나를 두고 판마다 다시 쓴다.
 * 대기실에서 prepare로 차를 받아 두고, 출발하면 start, 매 프레임 update, 판이 끝나면 stop.
 */
export class RoomRivals {
  private readonly scene: Scene;
  private readonly deps: RoomRivalsDeps;
  private readonly garage = new Map<number, Garage>();
  private racing: Racing[] = [];
  /** 차를 못 받은 친구가 이번 판에 쓰는, 직접 만든 차체. */
  private spares: RivalBody[] = [];
  /** 아직 짓지 않은 것. 한 대가 수십 ms라 프레임마다 하나씩 짓는다. */
  private toBuild: Racing[] = [];
  /** 달리는 동안 바뀐 방 사람들. 판이 끝나면 맞춘다. */
  private later: readonly FriendCar[] | undefined;
  private conditions: Conditions | undefined;
  /** 대기실에서 돌아 들어가기 시작한 뒤로(초). 돌지 않는 판이면 끝없음. */
  private turned = Infinity;
  /** 받은 차를 대기실에서 한 번 그려 둔다. */
  private readonly rehearsal = new Rehearsal();
  private track!: Track;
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

  /** 받은 차 가운데 아직 한 번도 그리지 않은 것이 있다: 이때 떠나면 도는 첫머리가 멈칫할 수 있다. */
  get rehearsing(): boolean {
    return this.rehearsal.busy;
  }

  /**
   * 대기실: 방 친구들(나를 뺀)의 차를 받아 숨긴 채 다 꾸며 둔다. 방이 바뀔 때마다 부르면 바뀐 것만 한다.
   * 모두 준비되면 끝난다(못 받은 차가 있어도 끝난다). 달리는 동안에는 적어 두기만 한다 — 차를 짓느라 화면이 멈칫한다.
   */
  async prepare(friends: readonly FriendCar[]): Promise<void> {
    if (this.racing.length > 0) {
      this.later = friends;
      return;
    }
    for (const [id, { body }] of this.garage) {
      if (friends.some((f) => f.id === id)) continue;
      body.dispose();
      this.garage.delete(id);
    }
    await Promise.all(friends.map((f) => this.fetch(f)));
  }

  /**
   * 출발 자리에 세운다. 아직 못 받은 차는 이 판 동안 직접 만든 차체로 달린다: 달리는 중에 바꾸면 눈에 띈다.
   * standing = 대기실의 불투명한 차가 그 자리에 서 있는 사람들(선수 번호). 주면 카메라가 도는 동안 떠오르며 이어받는다 — 없으면 처음부터 모두 서 있다.
   */
  start(runners: readonly RivalRunner[], me: number, track: Track, standing?: ReadonlySet<number>): void {
    this.clear();
    this.track = track;
    this.mine = specOf(runners[me]!.carId).dims;
    this.turned = standing ? 0 : Infinity;
    runners.forEach((r, i) => {
      if (i === me) return;
      const kept = this.garage.get(r.id), ready = kept?.ready === true && kept.carId === r.carId;
      const paint = friendPaint(r);
      const body = ready ? kept.body : this.build(paint, async (s, dev) => ghostModelNow(s, dev));
      const spec = specOf(r.carId), { length, width } = spec.dims;
      const half = { halfLength: length / 2, halfWidth: width / 2 };
      const car: Racing = { id: r.id, runner: i, spec, paint, body, log: r.log, pose: createGhostPose(), half, hint: -1, fade: 0, distance: Infinity, ready, since: standing ? -MELT_AT : Infinity };
      this.racing.push(car);
      if (ready) {
        this.dress(body, paint);
        void body.show(car.spec, this.deps.devModel ?? false); // 지난 판 끝에 숨겼다(같은 차라 다시 받지 않는다)
        return;
      }
      this.spares.push(body);
      this.toBuild.push(car);
    });
  }

  /** 그 자리에 떠오르기 시작했다(또는 그 사람이 달리지 않는다): 불투명한 차를 지우기 시작해도 된다. */
  covered(id: number): boolean {
    const car = this.racing.find((c) => c.id === id);
    return !car || (car.ready && car.since >= 0);
  }

  /** 이어받기를 지금 끝낸다. */
  settle(): void {
    this.turned = Infinity;
    for (const car of this.racing) car.since = Infinity;
  }

  /** 매 프레임. tick = 그릴 틱(RoomSession.drawTick), me = 화면의 내 차, dt = 바퀴를 굴릴 시간(초). */
  update(tick: number, me: Placed, camera: Vector3, dt: number): void {
    const next = this.toBuild.shift();
    if (next) void this.bring(next.body, next.spec).then(() => (next.ready = true));
    this.turned += dt;
    const settled = settledAt(this.turned);
    for (const car of this.racing) {
      const { pose, log } = car;
      log.poseAt(tick, pose);
      car.hint = holdInWalls(this.track, pose, car.half, car.hint);
      car.fade = log.fadeAt(tick);
      car.distance = Math.hypot(pose.x - camera.x, pose.y - camera.y, pose.z - camera.z);
      if (car.ready || car.since < 0) car.since += dt;
      if (!car.ready) continue;
      const over = this.over(car, me), behind = -this.lead(car, me);
      const risen = meltedAt(car.since), near = 1 - smoothstep(TURN_NEAR.to, TURN_NEAR.from, car.distance);
      const sight = this.sight(car, me, over * smoothstep(0, BETWEEN_FULL, behind)) * (1 - (1 - TURN_NEAR.sight) * near * (1 - settled));
      car.body.update(pose, camera, dt, car.fade * sight * risen, settled * (1 - over * (1 - smoothstep(0, TAIL_NEAR, -behind))));
    }
  }

  /** 모션 블러가 따로 움직임을 계산할 차들에 보이는 친구 차를 더한다(그 가운데 가까운 셋만 쓴다 — MotionHistory). */
  blurInto(roots: Object3D[]): void {
    for (const { body: { root } } of this.racing) if (root?.visible) roots.push(root);
  }

  /** 시간대 · 날씨. */
  apply(conditions: Conditions): void {
    this.conditions = conditions;
    for (const { body } of this.garage.values()) body.apply(conditions);
    for (const body of this.spares) body.apply(conditions);
  }

  /** 판이 끝났다(대기실로 · 나가기): 모두 숨기고, 그동안 미룬 차를 받는다. */
  stop(): void {
    this.clear();
    const { later } = this;
    this.later = undefined;
    if (later) void this.prepare(later);
  }

  dispose(): void {
    this.clear();
    this.later = undefined;
    for (const { body } of this.garage.values()) body.dispose();
    this.garage.clear();
    this.rehearsal.root.removeFromParent();
  }

  private clear(): void {
    for (const { body } of this.racing) body.hide();
    for (const body of this.spares) body.dispose();
    this.racing = [];
    this.spares = [];
    this.toBuild = [];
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
    if (!kept) this.garage.set(id, (kept = { body: this.keep(id, paint), carId, loading: undefined, ready: false }));
    else this.dress(kept.body, paint);
    if (kept.loading && kept.carId === carId) return kept.loading;
    const loading = this.bring(kept.body, specOf(carId)).then(
      () => {
        if (kept.loading !== loading) return;
        kept.ready = true;
        const parts: Mesh[] = [];
        kept.body.root?.traverse((o) => void ((o as Mesh).isMesh && parts.push(o as Mesh)));
        this.rehearsal.add(parts);
      },
      (e: unknown) => {
        if (kept.loading !== loading || this.garage.get(id) !== kept) return;
        kept.loading = undefined;
        console.warn(`친구 차를 받지 못했다(${carId})`, e);
      },
    );
    return Object.assign(kept, { carId, loading, ready: false }).loading;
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
