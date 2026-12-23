import { BufferGeometry, Mesh, MeshBasicMaterial, Object3D, Scene, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { trackById } from '../../data/tracks';
import type { Conditions } from '../../data/conditions';
import type { PoseSample } from '../../online/room/poseCodec';
import type { CarModel } from '../../render/car/buildCar';
import type { GhostCarOptions, GhostLook } from '../../render/car/ghostCar';
import { frameOf } from '../../sim/race/ghostRecorder';
import type { GhostPose } from '../../sim/race/motionLerp';
import { roomGrid } from '../../sim/race/roomGrid';
import { buildTrack, createTrackQuery } from '../../sim/track/track';
import type { CarSpec } from '../../sim/vehicle/types';
import { calibrate } from '../../sim/vehicle/calibrate';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { carById } from '../../data/cars';
import { friendPaint } from './friendPaint';
import { LivePoseBuffer } from './livePoseBuffer';
import { TURN_S } from './startTurn';
import { RoomRivals, type FriendCar, type RivalBody, type RivalRunner } from './roomRivals';

const coast = trackById('coast')!;
const track = buildTrack(coast.layout);
const CARS = ['lamborghini-aventador-svj', 'porsche-911-gt3-rs', 'nissan-gtr-nismo', 'mclaren-720s', 'audi-r8-v10', 'bmw-m4-csl', 'mazda-rx7', 'bugatti-chiron-super-sport'];
const DAY: Conditions = { time: 'day', weather: 'clear', headlights: false } as Conditions;

/** 그리지 않는 몸: 무엇을 어떻게 그리라고 했는지만 적는다. GhostCar처럼 숨긴 뒤에는 show를 다시 불러야 보이고, 같은 차면 다시 받지 않는다. */
class FakeBody implements RivalBody {
  root: Object3D | undefined;
  look: GhostLook;
  drawn: { pose: GhostPose; fade: number; tail: number } | undefined;
  spec: CarSpec | undefined;
  conditions: unknown;
  disposed = false;
  private shown = false;
  private loading: Promise<void> | undefined;
  private readonly load: NonNullable<GhostCarOptions['load']>;

  constructor(_scene: Scene, { load, look }: GhostCarOptions) {
    this.load = load!;
    this.look = look!;
  }

  show(spec: CarSpec, dev: boolean): Promise<void> {
    this.shown = true;
    if (spec === this.spec && this.loading) return this.loading;
    this.spec = spec;
    this.root = undefined;
    const loading = this.load(spec, dev).then(({ root }) => {
      if (spec !== this.spec) return;
      this.root = root;
      this.root.visible = false;
    });
    loading.catch(() => {
      if (this.loading === loading) this.loading = undefined;
    });
    return (this.loading = loading);
  }

  apply(c: unknown): void {
    this.conditions = c;
  }

  update(pose: GhostPose, _camera: Vector3, _dt: number, fade = 1, tail = 1): void {
    if (!this.root) return;
    this.drawn = { pose: { ...pose }, fade, tail };
    this.root.visible = this.shown && fade > 0;
  }

  hide(): void {
    this.shown = false;
    if (this.root) this.root.visible = false;
  }

  dispose(): void {
    this.disposed = true;
  }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

/** 받는 중인 차를 하나씩 풀어 준다. name = 모델 이름(원본인지 직접 만든 차체인지 가린다). */
function loader(): { load: (spec: CarSpec) => Promise<CarModel>; arrive(id: string): Promise<void>; fail(id: string): Promise<void>; asked: string[] } {
  const waiting = new Map<string, { ok(m: CarModel): void; no(e: Error): void }[]>();
  const asked: string[] = [];
  const take = (id: string) => waiting.get(id)?.splice(0) ?? [];
  return {
    asked,
    load: (spec) => {
      asked.push(spec.id);
      return new Promise((ok, no) => void waiting.set(spec.id, [...(waiting.get(spec.id) ?? []), { ok, no }]));
    },
    arrive: async (id) => {
      for (const w of take(id)) w.ok({ root: Object.assign(new Object3D(), { name: 'original' }) } as unknown as CarModel);
      await settle();
    },
    fail: async (id) => {
      for (const w of take(id)) w.no(new Error('끊김'));
      await settle();
    },
  };
}

const friend = (i: number, paint: number | null = null): FriendCar => ({ id: i + 10, carId: CARS[i]!, paint });

/** 출발 자리의 0틱 표본만 든 새 버퍼(RoomSession이 판마다 짓는 것과 같다). */
function gridLog(i: number, count: number, on = track, startS = coast.startS): { log: LivePoseBuffer; car: Vehicle } {
  const car = new Vehicle(calibrate(carById(CARS[i]!)!));
  const slot = roomGrid(count, 0, startS, on.length).humans[i]!;
  car.placeAt(on, slot.s, slot.lateral);
  const log = new LivePoseBuffer();
  log.push([{ tick: 0, frame: frameOf(car), distance: 0, flags: 0 }], 0);
  return { log, car };
}

const field = (count: number): (RivalRunner & { car: Vehicle; log: LivePoseBuffer })[] => Array.from({ length: count }, (_, i) => ({ ...friend(i), ...gridLog(i, count) }));

/** 받아 두기까지 끝난 친구들과, 0번이 나인 판. spot = 1번이 설 자리(내 차에서 앞 · 왼쪽 m, 없으면 출발 자리). */
async function racing(count: number, spot?: [along: number, side: number]) {
  const bodies: FakeBody[] = [];
  const io = loader();
  const rivals = new RoomRivals(new Scene(), { load: io.load, body: (scene, o) => bodies[bodies.push(new FakeBody(scene, o)) - 1]! });
  rivals.apply(DAY);
  const runners = field(count);
  if (spot) (runners[1]!.log = new LivePoseBuffer()).push([{ ...beside(runners[0]!.car, ...spot), tick: 0 }], 0);
  void rivals.prepare(runners.slice(1));
  await settle();
  for (const r of runners) await io.arrive(r.carId);
  rivals.start(runners, 0, track);
  await settle();
  const me = runners[0]!.car;
  const camera = new Vector3(me.x - Math.sin(me.yaw) * 6, me.y + 2, me.z - Math.cos(me.yaw) * 6);
  const draw = (tick: number, at: { x: number; z: number; yaw: number } = me, eye = camera): void => rivals.update(tick, at, eye, 1 / 60);
  const bodyOf = (i: number): FakeBody => rivals.cars.find((c) => c.runner === i)!.body as FakeBody;
  return { rivals, runners, me, camera, draw, bodies, bodyOf, io };
}

/** 내 차 기준으로 앞(+) · 왼쪽(+)에 선 표본 하나. */
function beside(me: Vehicle, along: number, side: number): PoseSample {
  const [s, c] = [Math.sin(me.yaw), Math.cos(me.yaw)];
  return { tick: 8, frame: { ...frameOf(me), x: me.x + s * along + c * side, z: me.z + c * along - s * side, speed: 0 }, distance: 0, flags: 0 };
}

const FAR = new Vector3(0, 500, 0);

/** 아무것도 받지 않은 대기실. */
const lobby = () => {
  const bodies: FakeBody[] = [];
  const io = loader();
  const compile = vi.fn(async () => {});
  const rivals = new RoomRivals(new Scene(), { load: io.load, compile, body: (scene, o) => bodies[bodies.push(new FakeBody(scene, o)) - 1]! });
  return { rivals, bodies, io, compile };
};

afterEach(() => vi.restoreAllMocks());

describe('RoomRivals — 판 세우기', () => {
  it('나를 뺀 모두의 차를 출발 자리에, 저마다 고른 색으로 세운다', async () => {
    const { rivals, runners, draw, bodyOf } = await racing(8);
    draw(0);
    expect(rivals.cars.map((c) => c.runner)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const { runner, pose } of rivals.cars) {
      const { car, carId, paint } = runners[runner]!;
      expect(Math.hypot(pose.x - car.x, pose.z - car.z), CARS[runner]).toBeLessThan(0.02);
      expect(bodyOf(runner).spec!.id).toBe(carId);
      const { body, rim, light } = friendPaint({ carId, paint });
      expect(bodyOf(runner).look).toMatchObject({ body, rim, light });
      expect(bodyOf(runner).root!.visible).toBe(true);
    }
  });

  it('내가 몇 번째 자리든 나만 빼고 세운다', async () => {
    const { rivals, bodies, io } = lobby();
    const runners = field(4);
    void rivals.prepare(runners.filter((_, i) => i !== 2));
    for (const { carId } of runners) await io.arrive(carId);
    rivals.start(runners, 2, track);
    await settle();
    rivals.update(0, runners[2]!.car, FAR, 1 / 60);
    expect(rivals.cars.map((c) => c.runner)).toEqual([0, 1, 3]);
    expect(bodies.map((b) => [b.spec!.id, b.root!.name, b.root!.visible])).toEqual([0, 1, 3].map((i) => [CARS[i], 'original', true]));
  });

  it('판마다 새로: 다시 시작하면 새 버퍼의 출발 자리에서, 다른 트랙이어도 벽 안에 선다', async () => {
    const { rivals, runners, draw, bodyOf } = await racing(3);
    runners[1]!.log.push([{ tick: 8, frame: { ...frameOf(runners[1]!.car), x: 1e4 }, distance: 0, flags: 0 }], 8);
    draw(8);
    const def = trackById('city')!, city = buildTrack(def.layout);
    const again = runners.map((r, i) => ({ ...r, ...gridLog(i, 3, city, def.startS) }));
    rivals.stop();
    rivals.start(again, 0, city);
    await settle();
    draw(0);
    expect(rivals.cars).toHaveLength(2);
    expect([1, 2].map((i) => bodyOf(i).root!.visible)).toEqual([true, true]);
    for (const { runner, pose } of rivals.cars) expect(Math.hypot(pose.x - again[runner]!.car.x, pose.z - again[runner]!.car.z)).toBeLessThan(0.02);
  });

  it('끝내면 모두 숨는다', async () => {
    const { rivals, draw, bodies } = await racing(3);
    draw(0);
    rivals.stop();
    expect(rivals.cars).toHaveLength(0);
    expect(bodies.every((b) => !b.root!.visible)).toBe(true);
  });
});

describe('RoomRivals — 대기실에 서 있던 차를 이어받는다', () => {
  /** 0번이 나인 판. standing = 불투명한 차가 서 있는 친구(차례). 한 프레임에 1/60초씩 밀며 모습을 모은다. */
  const handed = async (count: number, standing: number[], camera = FAR) => {
    const { rivals, io, bodies } = lobby();
    const runners = field(count);
    void rivals.prepare(runners.slice(1));
    for (const r of runners) await io.arrive(r.carId);
    rivals.start(runners, 0, track, new Set(standing.map((i) => runners[i]!.id)));
    const look = (i: number) => {
      const car = rivals.cars.find((c) => c.runner === i)!, { root, drawn } = car.body as FakeBody;
      return { fade: drawn!.fade, tail: drawn!.tail, visible: root!.visible, covered: rivals.covered(runners[i]!.id) };
    };
    const step = (): void => rivals.update(0, runners[0]!.car, camera, 1 / 60);
    /** 돌기 시작한 뒤 t초까지 민다. */
    let at = 0;
    const until = (t: number): void => {
      for (; at < Math.round(t * 60); at++) step();
    };
    return { rivals, runners, bodies, look, step, until };
  };
  const EVERYONE = [1, 2, 3, 4, 5, 6, 7];

  it('모두 한꺼번에, 카메라가 돌기 시작한 0.05초 뒤부터 0.45초 동안 평소의 모습까지 끊기지 않고 떠오른다', async () => {
    const { look, step } = await handed(8, EVERYONE), seen: number[][] = [];
    for (let k = 0; k < 36; k++) {
      step();
      seen.push(EVERYONE.map((i) => look(i).fade));
    }
    // 평소의 옅기(내 차와 겹치는 만큼)는 자리마다 다르다: 그에 견준다
    const usual = seen.at(-1)!, all = seen.map((row) => row.map((fade, i) => fade / usual[i]!)), fades = all.map((row) => row[0]!);
    all.forEach((row, k) => row.forEach((risen) => expect(risen, `${k}`).toBeCloseTo(fades[k]!, 6)));
    expect(fades[2]).toBe(0);
    expect(fades[4]).toBeGreaterThan(0);
    expect(fades[15]).toBeGreaterThan(0.4);
    expect(fades[15]).toBeLessThan(0.6);
    expect(fades[30]).toBe(1);
    fades.reduce((was, now) => (expect(now - was).toBeGreaterThanOrEqual(0), expect(now - was).toBeLessThan(0.08), now));
  });

  it('떠오르기 시작하면 불투명한 차를 지우기 시작하라고 알린다', async () => {
    const { look, until } = await handed(2, [1]);
    until(0.03);
    expect(look(1)).toMatchObject({ visible: false, covered: false });
    until(0.1);
    expect(look(1)).toMatchObject({ visible: true, covered: true });
  });

  it('도는 카메라에 가까운 친구 차는 옅었다가(3.2m에서 30%) 카메라가 서면 돌아온다. 7m 밖의 차는 그대로다', async () => {
    const seen = async (away: number, t: number): Promise<number> => {
      const { x, y, z } = field(2)[1]!.car, { look, until } = await handed(2, [1], new Vector3(x + away, y, z));
      until(t);
      return look(1).fade;
    };
    /** 돌지 않을 때의 옅기(NEAR_FADE 등)에 견준 배수. */
    const against = async (away: number, t: number): Promise<number> => (await seen(away, t)) / (await seen(away, 3));
    expect(await against(3.2, 1.2)).toBeCloseTo(0.3, 2);
    const half = await against(5, 1.2);
    expect(half).toBeGreaterThan(0.4);
    expect(half).toBeLessThan(0.9);
    expect(await against(7.1, 1.2)).toBe(1);
    const back = await against(3.2, 2.05);
    expect(back).toBeGreaterThan(0.45);
    expect(back).toBeLessThan(0.85);
    expect(await against(3.2, 2.45)).toBeCloseTo(1, 5);
  });

  it('미등은 도는 동안 꺼져 있다가 카메라가 설 때 켜진다', async () => {
    const { look, until } = await handed(3, [1, 2]);
    until(1.6);
    expect([look(1).tail, look(2).tail]).toEqual([0, 0]);
    until(2.05);
    expect(look(1).tail).toBeGreaterThan(0.2);
    expect(look(1).tail).toBeLessThan(0.8);
    until(TURN_S);
    expect([look(1).tail, look(2).tail]).toEqual([1, 1]);
  });

  it('대기실에 차가 서 있지 않던 친구도 같은 때에 떠오른다', async () => {
    const { look, until } = await handed(3, [2]);
    until(0.25);
    const [one, two] = [look(1).fade, look(2).fade];
    until(1);
    expect(one / look(1).fade).toBeCloseTo(two / look(2).fade, 6);
    expect(one).toBeGreaterThan(0);
    expect(one).toBeLessThan(look(1).fade);
  });

  it('카메라가 돌지 않는 판은 처음부터 평소의 모습이다', async () => {
    const { rivals, runners, draw } = await racing(2);
    draw(0);
    const body = rivals.cars[0]!.body as FakeBody;
    expect([body.drawn!.tail, rivals.covered(runners[1]!.id)]).toEqual([1, true]);
  });

  it('못 받은 차는 지어질 때까지 불투명한 차가 서 있고, 한 프레임에 한 대씩만 짓는다', async () => {
    const { rivals, bodies } = lobby(), runners = field(4);
    rivals.start(runners, 0, track, new Set(runners.map((r) => r.id)));
    const built = (): number => bodies.filter((b) => b.root).length;
    const counts: number[] = [];
    // 떠오를 때(0.05초)가 지나도 아직 짓지 않은 차의 자리는 비우지 않는다
    for (let k = 0; k < 10; k++) rivals.update(0, runners[0]!.car, FAR, 1 / 60);
    expect(rivals.covered(runners[3]!.id)).toBe(false);
    await settle();
    rivals.start(runners, 0, track, new Set(runners.map((r) => r.id)));
    const from = built();
    for (let k = 0; k < 4; k++) {
      rivals.update(0, runners[0]!.car, FAR, 1 / 60);
      await settle();
      counts.push(built() - from);
    }
    expect(counts).toEqual([1, 2, 3, 3]);
    rivals.update(0, runners[0]!.car, FAR, 1 / 60);
    expect(rivals.covered(runners[3]!.id)).toBe(true);
  });

  it('settle: 기다리지 않고 모두 달릴 때의 모습이 된다(창을 떠나 있다 돌아왔다). 다음 판은 처음부터', async () => {
    const { rivals, runners, look, step } = await handed(3, [1, 2]);
    step();
    rivals.settle();
    step();
    expect(look(2)).toEqual({ fade: 1, tail: 1, visible: true, covered: true });
    rivals.stop();
    rivals.start(field(3), 0, track);
    step();
    expect(look(1)).toMatchObject({ fade: 1, tail: 1 });
    expect(rivals.covered(runners[1]!.id)).toBe(true);
  });
});

describe('RoomRivals — 매 프레임', () => {
  it('벽을 뚫고 나간 자리는 벽 안으로 옮겨 그린다', async () => {
    const { rivals, runners, me, draw } = await racing(2);
    runners[1]!.log.push([beside(me, 0, 30)], 8);
    draw(8);
    const q = track.query(rivals.cars[0]!.pose.x, rivals.cars[0]!.pose.y, rivals.cars[0]!.pose.z, createTrackQuery());
    expect(q.lateral).toBeLessThan(q.wallLeft);
  });

  it('소식이 끊기면 0.7초까지 그대로, 1초에 사라지고, 다시 오면 나타난다', async () => {
    const { rivals, runners, me, draw, bodyOf } = await racing(2);
    const fadeAt = (tick: number): number => (draw(tick, me, FAR), bodyOf(1).drawn!.fade);
    const near = fadeAt(0);
    expect(near).toBeGreaterThan(0.9);
    expect(fadeAt(84)).toBeCloseTo(near, 6);
    expect(fadeAt(102)).toBeCloseTo(near / 2, 1);
    expect(fadeAt(130)).toBe(0);
    expect(rivals.cars[0]!.fade).toBe(0);
    expect(bodyOf(1).root!.visible).toBe(false);
    runners[1]!.log.push([{ ...beside(me, 0, 3.2), tick: 200 }], 200);
    fadeAt(200);
    expect(fadeAt(260)).toBeCloseTo(near, 6);
  });

  it('내 차와 겹치면 3할까지 옅어지고, 나란히 달리면 다 보인다', async () => {
    const at = async (along: number, side: number): Promise<number> => {
      const { me, draw, bodyOf } = await racing(2, [along, side]);
      draw(8, me, FAR);
      return bodyOf(1).drawn!.fade;
    };
    expect(await at(0, 0)).toBeCloseTo(0.3, 2);
    expect(await at(0, 2.3)).toBeCloseTo(1, 2);
    expect(await at(5, 0)).toBeCloseTo(1, 2);
    // 바로 뒤 5m는 내 차와 카메라 사이다 — 내 차 위에 그려진다.
    expect(await at(-5, 0)).toBeLessThan(0.7);
    // 먼 추적 카메라(9.5m 뒤)보다도 뒤면 가리는 것이 없다.
    expect(await at(-12.5, 0)).toBeCloseTo(1, 2);
  });

  it('내 차와 카메라 사이로 넘어온 차는 더 옅고 미등이 꺼진다. 앞에서 겹치거나 옆 차로에 있으면 그대로다', async () => {
    const at = async (spot: [along: number, side: number]): Promise<{ fade: number; tail: number }> => {
      const { me, draw, bodyOf } = await racing(2, spot);
      draw(8, me, FAR);
      return bodyOf(1).drawn!;
    };
    for (const spot of [[4, 0], [2, 0], [0, 3.6], [-4, 3.6], [-4, -3.6]] as [number, number][]) expect((await at(spot)).tail, `${spot}`).toBeCloseTo(1, 6);
    expect((await at([1, 0])).fade).toBeCloseTo(0.3, 2);
    // 두 차의 꽁무니가 나란해지면 그 미등이 내 차 위에 그려진다: 몸이 옅어지기 전에 미등부터 꺼져 있다.
    expect((await at([-0.2, 0.3])).tail).toBe(0);
    for (const spot of [[-3, 0], [-4.5, 0.5], [-6, -0.5]] as [number, number][]) {
      const { fade, tail } = await at(spot);
      expect(tail, `${spot}`).toBe(0);
      expect(fade, `${spot}`).toBeLessThan(0.2);
    }
  });

  it('다시 앞으로 나가는 동안 미등과 몸이 끊기지 않고 돌아온다', async () => {
    const { rivals, me: { yaw }, draw, bodyOf } = await racing(2);
    draw(0);
    const { x, z } = rivals.cars[0]!.pose;
    /** 친구 차를 내 차보다 along만큼 앞에 둔다(나를 옮긴다). */
    const at = (along: number): { fade: number; tail: number } => {
      draw(0, { x: x - Math.sin(yaw) * along, z: z - Math.cos(yaw) * along, yaw }, FAR);
      return bodyOf(1).drawn!;
    };
    let last = at(-7);
    expect(last.tail).toBe(0);
    for (let along = -6.9; along < 3; along += 0.1) {
      const now = at(along);
      expect(Math.abs(now.tail - last.tail), `${along.toFixed(1)}m`).toBeLessThan(0.12);
      expect(Math.abs(now.fade - last.fade), `${along.toFixed(1)}m`).toBeLessThan(0.06);
      last = now;
    }
    expect(last.tail).toBe(1);
  });

  it('카메라에 가까운 차는 옅다: 7m까지 절반, 17m부터 다 보인다', async () => {
    const { me, draw, bodyOf, rivals } = await racing(2, [0, 4]);
    const fadeFrom = (d: number): number => {
      draw(8);
      const { x, y, z } = rivals.cars[0]!.pose;
      draw(8, me, new Vector3(x, y + d, z));
      expect(rivals.cars[0]!.distance).toBeCloseTo(d, 6);
      return bodyOf(1).drawn!.fade;
    };
    expect(fadeFrom(6)).toBeCloseTo(0.5, 6);
    expect(fadeFrom(12)).toBeCloseTo(0.75, 6);
    expect(fadeFrom(17)).toBeCloseTo(1, 6);
  });

  it('모션 블러에는 보이는 차만 넘긴다', async () => {
    const { rivals, runners, me, draw, bodyOf } = await racing(3);
    runners[2]!.log.push([{ ...beside(me, 0, 4), tick: 200 }], 200);
    draw(200);
    draw(260);
    const mine = new Object3D(), roots = [mine];
    rivals.blurInto(roots);
    expect(roots).toEqual([mine, bodyOf(2).root]);
  });

  it('날씨가 바뀌면 모든 차에, 뒤에 온 친구의 차에도', async () => {
    const { rivals, bodies, io } = await racing(3);
    const night = { ...DAY, time: 'night' } as Conditions;
    rivals.apply(night);
    expect(bodies.map((b) => b.conditions)).toEqual([night, night]);
    rivals.stop();
    void rivals.prepare([friend(1), friend(2), friend(4)]);
    await io.arrive(CARS[4]!);
    expect(bodies.at(-1)!.conditions).toBe(night);
  });
});

describe('RoomRivals — 차 받아 두기', () => {
  it('못 받은 차는 그 판 동안 직접 만든 차체로 달린다(달리는 중에 도착해도 그대로), 다음 판부터 원본', async () => {
    const { rivals, io } = lobby();
    const runners = field(3);
    void rivals.prepare(runners.slice(1));
    await io.arrive(CARS[1]!);
    rivals.start(runners, 0, track);
    rivals.update(0, runners[0]!.car, FAR, 1 / 60);
    await settle();
    const names = (): string[] => rivals.cars.map((c) => c.body.root!.name);
    expect(names()[0]).toBe('original');
    expect(names()[1]).toBe(`car:${CARS[2]}`);
    await io.arrive(CARS[2]!);
    rivals.update(1, runners[0]!.car, FAR, 1 / 60);
    expect(names()[1]).toBe(`car:${CARS[2]}`);
    rivals.stop();
    rivals.start(field(3), 0, track);
    expect(names()).toEqual(['original', 'original']);
  });

  it('차를 바꾸지 않으면 다시 받지 않고, 색만 바꾸면 색만 갈아입힌다', async () => {
    const { rivals, bodies, io } = lobby();
    void rivals.prepare([friend(1), friend(2)]);
    await io.arrive(CARS[1]!);
    void rivals.prepare([friend(1, 0xf2c000), friend(2)]);
    await settle();
    expect(io.asked).toEqual([CARS[1], CARS[2]]);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]!.look.body).toBe(friendPaint({ carId: CARS[1]!, paint: 0xf2c000 }).body);
  });

  it('차를 바꾸면 그 차를 받고, 나간 친구의 차는 버린다', async () => {
    const { rivals, bodies, io } = lobby();
    void rivals.prepare([friend(1), friend(2)]);
    await io.arrive(CARS[1]!);
    void rivals.prepare([{ ...friend(1), carId: CARS[5]! }]);
    await settle();
    expect(io.asked).toEqual([CARS[1], CARS[2], CARS[5]]);
    expect(bodies.map((b) => b.disposed)).toEqual([false, true]);
  });

  it('받을 차례를 기다리는 동안 차를 바꾸거나 나갔으면 그 차는 더 쓰지 않는다고 알린다. 받지 않아도 조용하다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const turns: { id: string; wanted: () => boolean; no(e: Error): void }[] = [];
    const rivals = new RoomRivals(new Scene(), {
      load: ({ id }, _dev, wanted) => new Promise((_, no) => void turns.push({ id, wanted, no })),
      body: (scene, o) => new FakeBody(scene, o),
    });
    for (const k of [1, 5, 1]) void rivals.prepare([{ ...friend(1), carId: CARS[k]! }, friend(2)]);
    const wanted = (): [string, boolean][] => turns.map((t) => [t.id, t.wanted()]);
    // 처음 차로 돌아와도 앞의 부탁은 버려졌다(GhostCar가 새로 받는다)
    expect(wanted()).toEqual([[CARS[1], false], [CARS[2], true], [CARS[5], false], [CARS[1], true]]);
    void rivals.prepare([{ ...friend(1), carId: CARS[1]! }]);
    expect(wanted()[1]).toEqual([CARS[2], false]);
    for (const t of turns) if (!t.wanted()) t.no(new Error('쓰지 않는다'));
    await settle();
    expect(warn).not.toHaveBeenCalled();
    rivals.dispose();
    expect(wanted().some(([, on]) => on)).toBe(false);
    turns[3]!.no(new Error('쓰지 않는다'));
    await settle();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('달리는 동안에는 받지도 버리지도 않고, 판이 끝나면 밀린 것을 한다', async () => {
    const { rivals, bodies, io } = lobby();
    const runners = field(3);
    void rivals.prepare(runners.slice(1));
    await io.arrive(CARS[1]!);
    await io.arrive(CARS[2]!);
    rivals.start(runners, 0, track);
    void rivals.prepare([friend(2), friend(6)]);
    await settle();
    expect(bodies.some((b) => b.disposed)).toBe(false);
    expect(io.asked).not.toContain(CARS[6]);
    rivals.stop();
    expect(bodies[0]!.disposed).toBe(true);
    await settle();
    expect(io.asked).toContain(CARS[6]);
  });

  it('prepare는 모두 받고 셰이더까지 지은 뒤 끝난다', async () => {
    const { rivals, io, compile } = lobby();
    let done = false;
    void rivals.prepare([friend(1), friend(2)]).then(() => (done = true));
    await io.arrive(CARS[1]!);
    expect(done).toBe(false);
    await io.arrive(CARS[2]!);
    expect(done).toBe(true);
    expect(compile).toHaveBeenCalledTimes(2);
  });

  it('받은 차는 셰이더까지 지은 뒤 대기실에서 한 번 그려 둔다: 출발하며 모두 한꺼번에 처음 그리면 멈춘다', async () => {
    const scene = new Scene(), root = new Object3D(), parts = [0, 1].map(() => new Mesh(new BufferGeometry(), new MeshBasicMaterial()));
    root.add(...parts);
    const steps: string[] = [];
    const drawing = (): unknown[] => {
      const out: Mesh[] = [];
      scene.traverseVisible((o) => void ((o as Mesh).isMesh && out.push(o as Mesh)));
      for (const m of out) m.onAfterRender(...([{ properties: { get: () => ({}) } }] as unknown as Parameters<Mesh['onAfterRender']>));
      return out.map((m) => m.geometry);
    };
    const rivals = new RoomRivals(scene, { load: async () => ({ root }) as CarModel, compile: async () => void steps.push(`셰이더 ${drawing().length}`), body: (s, o) => new FakeBody(s, o) });
    await rivals.prepare([friend(1)]);
    expect(steps).toEqual(['셰이더 0']);
    expect([rivals.rehearsing, drawing(), drawing(), drawing(), rivals.rehearsing]).toEqual([true, [parts[0]!.geometry], [parts[1]!.geometry], [], false]);
    expect(root.visible).toBe(false);
    // 받지 못해 판에서 바로 짓는 차체는 그 자리에서 보인다: 따로 그리지 않는다
    const runners = field(3);
    rivals.start(runners, 0, track);
    for (let i = 0; i < 3; i++) (rivals.update(0, runners[0]!.car, FAR, 1 / 60), await settle());
    expect(rivals.cars[1]!.body.root).toBeDefined();
    expect(drawing().filter((g) => g !== parts[0]!.geometry && g !== parts[1]!.geometry)).toEqual([]);
  });

  it('받지 못했으면 직접 만든 차체로 달리고, 다음에 다시 받는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { rivals, io } = lobby();
    const runners = field(2);
    const ready = rivals.prepare(runners.slice(1));
    await io.fail(CARS[1]!);
    await ready;
    expect(warn).toHaveBeenCalledOnce();
    rivals.start(runners, 0, track);
    rivals.update(0, runners[0]!.car, FAR, 1 / 60);
    await settle();
    expect(rivals.cars[0]!.body.root!.name).toBe(`car:${CARS[1]}`);
    rivals.stop();
    void rivals.prepare(runners.slice(1));
    await settle();
    expect(io.asked).toEqual([CARS[1], CARS[1]]);
  });

  it('받아 둔 뒤 색을 바꾸고 바로 출발해도 새 색으로 달린다', async () => {
    const { rivals, bodies, io } = lobby();
    const runners = field(2);
    void rivals.prepare(runners.slice(1));
    await io.arrive(CARS[1]!);
    rivals.start([runners[0]!, { ...runners[1]!, paint: 0xf2c000 }], 0, track);
    expect(rivals.cars[0]!.body).toBe(bodies[0]);
    expect(bodies[0]!.look.body).toBe(friendPaint({ carId: CARS[1]!, paint: 0xf2c000 }).body);
  });

  describe('차를 바꾸고 바로 출발하면 새 차의 직접 만든 차체로 달린다', () => {
    const swap = async () => {
      const at = lobby();
      const runners = field(2);
      void at.rivals.prepare(runners.slice(1));
      await settle();
      const swapped = [runners[0]!, { ...runners[1]!, carId: CARS[5]! }];
      const race = async (): Promise<string> => {
        at.rivals.start(swapped, 0, track);
        at.rivals.update(0, runners[0]!.car, FAR, 1 / 60);
        await settle();
        const { name } = at.rivals.cars[0]!.body.root!;
        at.rivals.stop();
        return name;
      };
      return { ...at, swapped, race };
    };

    it('새 차를 받는 중이면', async () => {
      const { rivals, io, swapped, race } = await swap();
      await io.arrive(CARS[1]!);
      void rivals.prepare(swapped.slice(1));
      expect(await race()).toBe(`car:${CARS[5]}`);
      await io.arrive(CARS[5]!);
      expect(await race()).toBe('original');
    });

    it('바뀐 것을 아직 받으러 가지도 못했으면', async () => {
      const { io, race } = await swap();
      await io.arrive(CARS[1]!);
      expect(await race()).toBe(`car:${CARS[5]}`);
    });

    it('바꾸기 전 차가 뒤늦게 도착해도 새 차를 받은 것으로 치지 않는다', async () => {
      const { rivals, io, swapped, race } = await swap();
      void rivals.prepare(swapped.slice(1));
      await io.arrive(CARS[1]!);
      expect(await race()).toBe(`car:${CARS[5]}`);
    });

    it('바꾸기 전 차를 뒤늦게 못 받아도 새 차는 그대로 받는다', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { rivals, io, swapped, race } = await swap();
      void rivals.prepare(swapped.slice(1));
      await io.fail(CARS[1]!);
      void rivals.prepare(swapped.slice(1));
      await io.arrive(CARS[5]!);
      expect(io.asked).toEqual([CARS[1], CARS[5]]);
      expect(warn).not.toHaveBeenCalled();
      expect(await race()).toBe('original');
    });
  });

  it('밀린 것은 한 번만 한다', async () => {
    const { rivals, runners, bodies, io } = await racing(3);
    void rivals.prepare([friend(2)]);
    rivals.stop();
    void rivals.prepare(runners.slice(1));
    await io.arrive(CARS[1]!);
    rivals.start(runners, 0, track);
    rivals.stop();
    expect(bodies.map((b) => b.disposed)).toEqual([true, false, false]);
  });

  it('끝내면 그 판에만 쓴 차체를 버린다', async () => {
    const { rivals, bodies, io } = lobby();
    const runners = field(3);
    void rivals.prepare(runners.slice(1));
    await io.arrive(CARS[1]!);
    rivals.start(runners, 0, track);
    expect(bodies).toHaveLength(3);
    rivals.stop();
    expect(bodies.map((b) => b.disposed)).toEqual([false, false, true]);
  });

  it('치우면 모든 차를 버리고, 밀린 것도 하지 않는다', async () => {
    const { rivals, bodies, io } = await racing(3);
    void rivals.prepare([friend(2), friend(6)]);
    rivals.dispose();
    expect(bodies.every((b) => b.disposed)).toBe(true);
    expect(rivals.cars).toHaveLength(0);
    rivals.stop();
    await settle();
    expect(bodies).toHaveLength(2);
    expect(io.asked).not.toContain(CARS[6]);
  });
});
