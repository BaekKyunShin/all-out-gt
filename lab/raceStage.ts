import { Vector3, type Object3D, type PerspectiveCamera, type Scene } from 'three';
import { roomAi } from '../src/app/room/roomAi';
import { RoomRivals } from '../src/app/room/roomRivals';
import type { RivalEntry } from '../src/app/lineup';
import { stockPaint } from '../src/data/stockPaints';
import { CARS } from '../src/data/cars';
import type { Conditions } from '../src/data/conditions';
import { finishPose, newPose } from '../src/render/camera/cinematic';
import { AiDriver } from '../src/sim/ai/driver';
import type { RacingLine } from '../src/sim/ai/racingLine';
import { createContact, resolveWalls } from '../src/sim/collision/collision';
import { createGhostPose, type GhostPose } from '../src/sim/race/ghostPlayback';
import { frameOf } from '../src/sim/race/ghostRecorder';
import type { MotionFrame } from '../src/sim/race/ghostTypes';
import { motionLerp } from '../src/sim/race/motionLerp';
import { roomGrid } from '../src/sim/race/roomGrid';
import type { Track } from '../src/sim/track/track';
import { calibrate } from '../src/sim/vehicle/calibrate';
import { FULL_ASSISTS, emptyInput, type CarSpec, type DriverInput } from '../src/sim/vehicle/types';
import { Vehicle } from '../src/sim/vehicle/vehicle';
import { tagRise } from '../src/ui/hud/tagLayout';
import type { Racer } from './roomRacers';

/**
 * 친구 방 주행 시안의 무대: 개발 서버에 떠 있는 실제 게임(window.__apexGame) 위에 친구들의 반투명한 차(RoomRivals)를 얹는다.
 * 게임 코드는 고치지 않는다 — 그리기 직전(pipeline.render)과 물리 틱(rivals.step)에 끼어들 뿐이다.
 * 쓰는 곳: scripts/docs/race-plates.mjs(사진) · scripts/docs/race-start-video.mjs(출발 영상).
 */

/** 게임에서 쓰는 것만(Game의 비공개 칸 — 개발 서버에서만 닿는다). */
interface GameLike {
  scene: Scene;
  camera: PerspectiveCamera;
  track: Track;
  line: RacingLine;
  def: { startS: number };
  conditions: Conditions;
  vehicle: Vehicle;
  prev: { x: number; y: number; z: number; yaw: number };
  carView: { model: { root: Object3D } };
  rivals: { list: { vehicle: Vehicle; spec: CarSpec; view: { model: { root: Object3D; body: Object3D; updateWheels(spin: number[], steer: number[], drop: number[], rate: number[]): void } } }[]; step: (...a: unknown[]) => void };
  pipeline: { render: (dt: number) => void; motionBlur?: { setBodies(b: Object3D[]): void }; speed?: { strength: number; aberration: number; lines: number } };
  blurBodies: Object3D[];
  session: { phase: string };
  timeScale: number;
  startRace(n: number, lineup: readonly RivalEntry[]): void;
}

export interface StageTag {
  /** 사람 차례(racers의 번호). */
  i: number;
  /** 화면 자리(0~1, 왼쪽 위 기준)와 카메라에서의 거리(m). */
  x: number;
  y: number;
  d: number;
  /** 카메라가 보는 쪽으로 내 차보다 앞선 거리(m, 뒤면 음수). */
  f: number;
}

/** 화면에서 내 차가 차지하는 네모(0~1). 이름표가 여기에 닿으면 뗀다. */
export interface ScreenBox {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** 내 차에서 앞(+) · 왼쪽(+) 몇 m에 둘지, 얼마나 옅게(끊겨 사라지는 중 — 없으면 1). */
export type Spot = readonly [along: number, side: number, fade?: number];

/** 결승 뒤 t초의 회전 카메라(지금 레이스의 결승 연출 그대로). */
interface Shot {
  finish: number;
}

const STEP = 1 / 120;
const spec = (id: string): CarSpec => CARS.find((c) => c.id === id)!;

/** 한 대가 혼자 달린 자취: 출발점부터의 거리마다 자세. */
interface Trail {
  d: number[];
  frames: MotionFrame[];
}

/** from부터 span m를 AI 운전으로 달린 자취(speed = 들어올 때 속도 m/s). */
function drive(g: GameLike, car: CarSpec, from: number, span: number, speed: number, pace: number, seed: number): Trail {
  const v = new Vehicle(calibrate(car));
  const ai = new AiDriver(g.track, g.line, v, { pace, seed, gripScale: g.conditions.grip });
  const input = emptyInput();
  const contact = createContact();
  rolling(v, g.track, from, 0, speed);
  const out: Trail = { d: [], frames: [] };
  let d = 0;
  let last = v.q.s;
  while (d < span && out.d.length < 120 * 60) {
    ai.update(STEP, [v], input);
    v.step(STEP, input, { track: g.track, gripScale: g.conditions.grip, assists: FULL_ASSISTS });
    resolveWalls(v, g.track, contact);
    let ds = v.q.s - last;
    if (ds < -g.track.length / 2) ds += g.track.length;
    d += ds;
    last = v.q.s;
    out.d.push(d);
    out.frames.push(frameOf(v));
  }
  return out;
}

/** 달리던 속도로 트랙 위에 놓는다. */
function rolling(v: Vehicle, track: Track, s: number, lateral: number, speed: number): void {
  v.placeAt(track, ((s % track.length) + track.length) % track.length, lateral);
  v.vx = Math.sin(v.yaw) * speed;
  v.vz = Math.cos(v.yaw) * speed;
  v.speed = speed;
  for (const w of v.wheels) w.spinRate = speed / 0.34;
}

function at(t: Trail, d: number, out: GhostPose): GhostPose {
  let lo = 0;
  let hi = t.d.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t.d[mid]! <= d) lo = mid;
    else hi = mid;
  }
  const span = t.d[hi]! - t.d[lo]!;
  return motionLerp(t.frames[lo]!, t.frames[hi]!, span > 0 ? Math.min(1, Math.max(0, (d - t.d[lo]!) / span)) : 0, out);
}

const game = (): GameLike => (window as unknown as { __apexGame: GameLike }).__apexGame;

export class RaceStage {
  readonly g = game();
  readonly racers: readonly Racer[];
  tags: StageTag[] = [];
  mine: ScreenBox = { l: 0, t: 0, r: 0, b: 0 };
  private readonly me: number;
  private readonly rivals: RoomRivals;
  /** 사람마다 이 프레임의 자세와 옅기(끊겨 사라지는 중). 판의 차(RivalLook) 자리에 넣는다. */
  private readonly poses: GhostPose[];
  private readonly fades: number[];
  private readonly bots: RivalEntry[];
  /** 단단한 차로 세우는 친구(사람 차례): 게임의 AI 차 자리를 빌려 AI들 뒤에 선다. */
  private readonly solid: readonly number[];
  /** 사진 찍기 요청: 다음 그리기 바로 뒤에 그 프레임을 넘긴다. */
  private shot: ((png: string) => void) | undefined;
  /** grid로 달리는 동안의 모든 차(사람 → AI 차례). 출발 영상의 타워 · 미니맵이 읽는다. */
  field: { racer?: Racer; ai?: RivalEntry; v: Vehicle }[] = [];
  private place: () => void = () => {};
  private lens: Shot | undefined;
  private readonly p = new Vector3();
  private readonly look = new Vector3();

  constructor(racers: readonly Racer[], me: number, ai: number, code: string, solid: readonly number[] = []) {
    this.racers = racers;
    this.me = me;
    this.solid = solid;
    const extra = roomAi(code, 0, null);
    this.bots = [
      ...Array.from({ length: ai }, (_, i) => roomAi(code, i, null)),
      ...solid.map((i) => ({ ...extra, spec: spec(racers[i]!.carId), paint: racers[i]!.paint ?? stockPaint(racers[i]!.carId) })),
    ];
    this.rivals = new RoomRivals(this.g.scene);
    this.poses = racers.map(() => createGhostPose());
    this.fades = racers.map(() => 1);
  }

  /** 친구 차를 받고, 그리기 직전에 끼어든다. AI 차는 게임이 쓰는 단단한 차 그대로(roomAi). */
  async load(): Promise<void> {
    const { g } = this;
    g.startRace(this.bots.length, this.bots);
    const runners = this.racers.map(({ carId, paint }, i) => ({
      id: i,
      carId,
      paint: paint ?? null,
      look: { poseAt: (_alpha: number, out: GhostPose) => Object.assign(out, this.poses[i]), fade: () => this.fades[i]!, passing: () => true, moved: () => false, vehicle: g.vehicle, prev: g.vehicle },
    }));
    this.rivals.apply(g.conditions);
    await this.rivals.prepare(runners.filter((_, i) => i !== this.me));
    this.rivals.start(runners, this.me);
    const render = g.pipeline.render.bind(g.pipeline);
    g.pipeline.render = (dt) => {
      this.beforeRender(dt);
      render(dt);
      const done = this.shot;
      this.shot = undefined;
      done?.(document.querySelector('canvas')!.toDataURL('image/png'));
    };
  }

  /**
   * 사진: s에서 speed로 달리는 순간. 친구 · AI는 저마다 혼자 달린 자취에서 내 차보다 spots만큼 앞뒤 자리의 자세를 쓴다
   * (구도는 정하고, 코너의 기울기 · 조향 · 자리는 실제 주행 것).
   */
  async follow(s: number, speed: number, spots: readonly (Spot | null)[], botSpots: readonly (Spot | null)[] = [], lateral = 0): Promise<void> {
    const { g } = this;
    const from = s - 260, own = this.bots.length - this.solid.length;
    botSpots = [...botSpots.slice(0, own), ...Array<Spot | null>(Math.max(0, own - botSpots.length)).fill(null), ...this.solid.map((i) => spots[i] ?? null)];
    const trails = new Map<number, Trail>();
    const run = (car: CarSpec, k: number): Trail => drive(g, car, from - 80, 620, speed * 0.94, 0.94 + (k % 3) * 0.02, k);
    this.racers.forEach((r, i) => i !== this.me && trails.set(i, run(spec(r.carId), i)));
    const botTrails = this.bots.map((b, k) => run(b.spec, k + 10));
    while (g.session.phase !== 'racing') await new Promise(requestAnimationFrame);
    g.rivals.step = () => {};
    rolling(g.vehicle, g.track, from, lateral, speed * 0.94);
    Object.assign(g.prev, { x: g.vehicle.x, y: g.vehicle.y, z: g.vehicle.z, yaw: g.vehicle.yaw });
    const pose = createGhostPose();
    const shift = (p: GhostPose, side: number): void => {
      p.x += Math.cos(p.yaw) * side;
      p.z -= Math.sin(p.yaw) * side;
    };
    this.place = () => {
      let d = g.vehicle.q.s - (from - 80);
      if (d < -g.track.length / 2) d += g.track.length;
      for (const [i, t] of trails) {
        const at0 = spots[i];
        const out = this.poses[i]!;
        this.fades[i] = at0 && !this.solid.includes(i) ? (at0[2] ?? 1) : 0;
        if (!at0) continue;
        at(t, d + at0[0], out);
        shift(out, at0[1]);
      }
      botTrails.forEach((t, k) => {
        const spot = botSpots[k];
        const r = g.rivals.list[k]!;
        r.view.model.root.visible = !!spot;
        if (!spot) return;
        at(t, d + spot[0], pose);
        shift(pose, spot[1]);
        settle(r.view.model.root, pose);
        r.view.model.body.rotation.set(-pose.bodyPitch, 0, pose.bodyRoll, 'YXZ');
      });
    };
    const passed = (): boolean => {
      let d = g.vehicle.q.s - s;
      if (d < -g.track.length / 2) d += g.track.length;
      return d >= 0 && d < 200;
    };
    while (!passed()) await new Promise(requestAnimationFrame);
  }

  /** 카메라를 내 차 기준으로 직접 놓는다(결승 뒤 화면). 없으면 게임의 추적 카메라. */
  aim(shot: Shot | undefined): void {
    this.lens = shot;
  }

  capture(): Promise<string> {
    return new Promise((r) => (this.shot = r));
  }

  /**
   * 출발 영상: 방의 출발 자리(roomGrid)에 세우고 사람마다 AiDriver로 실제로 달린다. react = 신호를 보고 밟기까지(초).
   * 친구끼리는 통과하므로 서로를 보지 않고, AI(단단한 차)만 피한다 — 실제 방의 물리와 같다.
   */
  grid(react: readonly number[], pace: readonly number[]): void {
    const { g } = this;
    const slots = roomGrid(this.racers.length, this.bots.length, g.def.startS, g.track.length);
    const bots = g.rivals.list.map((r) => r.vehicle);
    const cars = this.racers.map((r, i) => {
      const v = i === this.me ? g.vehicle : new Vehicle(calibrate(spec(r.carId)));
      v.placeAt(g.track, slots.humans[i]!.s, slots.humans[i]!.lateral);
      return { v, ai: new AiDriver(g.track, g.line, v, { pace: pace[i % pace.length]!, seed: i, gripScale: g.conditions.grip }), input: emptyInput() };
    });
    g.rivals.list.forEach((r, k) => r.vehicle.placeAt(g.track, slots.ai[k]!.s, slots.ai[k]!.lateral));
    Object.assign(g.prev, { x: g.vehicle.x, y: g.vehicle.y, z: g.vehicle.z, yaw: g.vehicle.yaw });
    this.field = [...cars.map((c, i) => ({ racer: this.racers[i]!, v: c.v })), ...bots.map((v, k) => ({ ai: this.bots[k]!, v }))];
    const contact = createContact();
    const mine = cars[this.me]!;
    let t = 0;
    const steerFor = (c: (typeof cars)[number], i: number): DriverInput => {
      c.ai.update(STEP, [c.v, ...bots], c.input);
      if (t < react[i % react.length]!) Object.assign(c.input, { throttle: 0, brake: 0, steer: 0, nitro: false });
      return c.input;
    };
    const step = g.rivals.step.bind(g.rivals);
    g.rivals.step = (...a) => {
      step(...a);
      cars.forEach((c, i) => {
        if (i === this.me) return;
        c.v.step(STEP, steerFor(c, i), { track: g.track, gripScale: g.conditions.grip, assists: FULL_ASSISTS });
        resolveWalls(c.v, g.track, contact);
      });
      t += STEP;
    };
    (g as unknown as { autoDriver: { update(dt: number, all: unknown, input: DriverInput): void } }).autoDriver = {
      update: (_dt, _all, input) => void Object.assign(input, steerFor(mine, this.me)),
    };
    this.place = () => {
      cars.forEach((c, i) => {
        if (i === this.me) return;
        const f = frameOf(c.v);
        motionLerp(f, f, 0, this.poses[i]!);
      });
    };
  }

  /** 친구 차와 (있으면) 카메라를 이 프레임의 자리에 놓고, 이름표 자리를 잰다. */
  private beforeRender(dt: number): void {
    const { g } = this;
    this.place();
    const car = g.carView.model.root;
    if (this.lens) {
      const { x, y, z } = car.position;
      const shot = finishPose(this.lens.finish, { x, y, z, yaw: g.vehicle.yaw }, newPose());
      g.camera.position.set(shot.position.x, shot.position.y, shot.position.z);
      g.camera.up.set(0, 1, 0);
      g.camera.fov = shot.fov;
      g.camera.lookAt(shot.look.x, shot.look.y, shot.look.z);
      g.camera.updateProjectionMatrix();
      g.camera.updateMatrixWorld(true);
      // 추적 카메라용 속도 효과(방사형 번짐 · 속도선)는 끈다(게임의 연출 카메라와 같다).
      if (g.pipeline.speed) Object.assign(g.pipeline.speed, { strength: 0, aberration: 0, lines: 0 });
    }
    this.mine = this.boxOf(car, spec(this.racers[this.me]!.carId).dims);
    this.rivals.update(0, { x: car.position.x, z: car.position.z, yaw: g.vehicle.yaw }, g.camera.position, dt);
    this.rivals.blurInto(g.blurBodies);
    this.tags = [];
    const look = g.camera.getWorldDirection(this.look);
    for (const { runner, pose, root, spec: { dims }, distance } of this.rivals.cars) {
      if (!root && !this.solid.includes(runner)) continue;
      const h = dims.height + tagRise(distance);
      const p = this.p.set(pose.x + pose.nx * h, pose.y + pose.ny * h, pose.z + pose.nz * h);
      p.project(g.camera);
      const f = (pose.x - car.position.x) * look.x + (pose.z - car.position.z) * look.z;
      if (Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1) this.tags.push({ i: runner, x: (p.x + 1) / 2, y: (1 - p.y) / 2, d: distance, f });
    }
    g.pipeline.motionBlur?.setBodies(g.blurBodies);
  }

  /** 차의 상자(길이 · 너비 · 높이) 여덟 꼭짓점이 화면에서 차지하는 네모. */
  private boxOf(root: Object3D, d: CarSpec['dims']): ScreenBox {
    root.updateMatrixWorld();
    const out = { l: 1, t: 1, r: 0, b: 0 };
    for (let k = 0; k < 8; k++) {
      const p = this.p.set((k & 1 ? 0.5 : -0.5) * d.width, k & 2 ? d.height : 0, (k & 4 ? 0.5 : -0.5) * d.length).applyMatrix4(root.matrixWorld).project(this.g.camera);
      out.l = Math.min(out.l, (p.x + 1) / 2);
      out.r = Math.max(out.r, (p.x + 1) / 2);
      out.t = Math.min(out.t, (1 - p.y) / 2);
      out.b = Math.max(out.b, (1 - p.y) / 2);
    }
    return out;
  }
}

const up = new Vector3();
const fwd = new Vector3();
const left = new Vector3();

/** 단단한 차(AI)의 뿌리를 자세에 맞춰 놓는다(GhostCar.update와 같은 기준). */
function settle(root: Object3D, pose: GhostPose): void {
  root.position.set(pose.x, pose.y, pose.z);
  up.set(pose.nx, pose.ny, pose.nz).normalize();
  fwd.set(Math.sin(pose.yaw), 0, Math.cos(pose.yaw));
  fwd.addScaledVector(up, -fwd.dot(up)).normalize();
  left.crossVectors(up, fwd).normalize();
  root.matrix.makeBasis(left, up, fwd);
  root.quaternion.setFromRotationMatrix(root.matrix);
}
