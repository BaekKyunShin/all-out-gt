import { Object3D, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { RoomState } from '../../online/room/client';
import { createGhostPose } from '../../sim/race/motionLerp';
import { tagRise } from '../../ui/hud/tagLayout';
import { friendPaint } from './friendPaint';
import type { RoomRival } from './roomRivals';
import { RoomHud, type RoomScene } from './roomHud';
import type { RoomRunner, RoomSession } from './roomSession';

const DIMS = { length: 4.6, width: 2, height: 1.2 };
const VIEW = { w: 1920, h: 1080 };

/** 셋이 달린다. 나는 둘째(자리 1)이고 카메라는 내 뒤에서 +z를 본다. */
function start() {
  const runners = [['민수', 0xd01020], ['나', null], ['새벽', 0x050505]].map(([nick, paint], i) => ({
    id: 11 + i, nick, carId: 'porsche-911-gt3-rs', paint, ms: null, away: false, gone: undefined,
  })) as unknown as (RoomRunner & { gone: RoomRunner['gone'] })[];
  const order = { order: [0, 1, 2], rankOf: (i: number) => order.order.indexOf(i) + 1, apartMs: (i: number) => (i === 1 ? undefined : 400 + i) };
  const session = { runners, me: 1, order, race: { phase: 'racing' }, status: 'driving' };
  const link = { link: { at: 'on' } } as unknown as RoomState;
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 2000);
  camera.position.set(0, 2, -6);
  camera.lookAt(0, 1, 20);
  camera.updateMatrixWorld();
  const root = new Object3D();
  const rival = (runner: number, x: number, z: number): RoomRival => ({
    runner, spec: { dims: DIMS } as never, paint: friendPaint(runners[runner]!), body: { root: new Object3D() } as never,
    pose: Object.assign(createGhostPose(), { x, z, yaw: 0.3, ny: 1 }), fade: 1, distance: Math.hypot(x, z + 6),
  });
  const cars = [rival(0, -2, 20), rival(2, 3, 40)];
  const scene: RoomScene = { cars, camera, view: VIEW, me: { root, yaw: 0.1, dims: DIMS }, shown: true };
  const hud = new RoomHud(session as unknown as RoomSession, { state: () => link });
  return { hud, session, runners, order, link, camera, root, cars, scene, update: () => hud.update(scene) };
}

describe('RoomHud: 방 판 → 주행 화면의 값', () => {
  it('사람은 출발 자리 차례로 나까지 들어가고, 판 내내 같은 배열 · 같은 객체다', () => {
    const { hud, runners, update } = start();
    const { racers } = hud.state, first = racers[0];
    expect(racers.map(({ id, name, color }) => [id, name, color])).toEqual(runners.map((r) => [r.id, r.nick, friendPaint(r).mark]));
    expect(hud.state.me).toBe(1);
    const got = update();
    expect(got).toBe(hud.state);
    expect(got.racers).toBe(racers);
    expect(got.racers[0]).toBe(first);
  });

  it('순위 · 나와의 차이 · 순위 차례', () => {
    const { hud, order, update } = start();
    update();
    expect(hud.state.racers.map((r) => [r.rank, r.gapMs])).toEqual([[1, 400], [2, undefined], [3, 402]]);
    order.order = [2, 1, 0];
    update();
    expect(hud.state.order).toEqual([2, 1, 0]);
    expect(hud.state.racers.map((r) => r.rank)).toEqual([3, 2, 1]);
  });

  it('완주 · 끊김 · 나감: 완주한 사람이 끊겨도 완주다', () => {
    const { hud, runners, update } = start();
    runners[0]!.gone = 'left';
    runners[2]!.gone = 'lost';
    update();
    expect(hud.state.racers.map((r) => r.state)).toEqual(['left', undefined, 'lost']);
    runners[2]!.ms = 80_000;
    runners[0]!.gone = undefined;
    update();
    expect(hud.state.racers.map((r) => r.state)).toEqual([undefined, undefined, 'done']);
  });

  it('이름표는 차 지붕 위(노면에서 선 쪽)의 화면 px이고, 미니맵은 차의 자리다', () => {
    const { hud, cars, camera, update } = start();
    update();
    const [a] = hud.state.racers;
    const up = cars[0]!.pose;
    expect([a!.x, a!.z, a!.yaw]).toEqual([-2, 20, 0.3]);
    expect(a!.distance).toBe(cars[0]!.distance);
    const roof = new Vector3(up.x, DIMS.height + tagRise(cars[0]!.distance), up.z).project(camera);
    expect(a!.tagX).toBeCloseTo(((roof.x + 1) / 2) * VIEW.w, 3);
    expect(a!.tagY).toBeCloseTo(((1 - roof.y) / 2) * VIEW.h, 3);
    // 옆에 바짝 선 차는 더 낮게 띄운다
    cars[0]!.distance = 5;
    const far = a!.tagY;
    update();
    expect(a!.tagY).toBeGreaterThan(far + 1);
    // 옆으로 기운 노면이면 그쪽으로 선다
    const { tagX } = a!;
    Object.assign(up, { nx: 0.5, ny: Math.sqrt(0.75) });
    update();
    expect(Math.abs(a!.tagX - tagX)).toBeGreaterThan(10);
  });

  it('화면 밖 · 카메라 뒤 · 다 옅어진 차 · 아직 그려지지 않은 차에는 이름표가 없다', () => {
    const { hud, cars, update } = start();
    const car = cars[0]!, [a] = hud.state.racers;
    const hidden = (change: () => void, back: () => void): void => {
      change();
      update();
      expect(a!.distance).toBe(Infinity);
      back();
      update();
      expect(a!.distance).toBe(car.distance);
    };
    hidden(() => (car.pose.x = 90), () => (car.pose.x = -2));
    hidden(() => (car.pose.z = -30), () => (car.pose.z = 20));
    hidden(() => (car.fade = 0), () => (car.fade = 1));
    hidden(() => (car.body.root!.visible = false), () => (car.body.root!.visible = true));
    expect(hud.state.racers[1]!.distance).toBe(Infinity); // 나
  });

  it('카메라가 보는 쪽으로 내 차보다 얼마나 앞섰나: 뒤면 음수, 나는 0', () => {
    const { hud, cars, camera, root, update } = start();
    root.position.set(0, 0, 22);
    update();
    const { x, z } = camera.getWorldDirection(new Vector3());
    expect(hud.state.racers.map((r) => r.forward)).toEqual([expect.closeTo(-2 * x + -2 * z, 6), 0, expect.closeTo(3 * x + 18 * z, 6)]);
    expect(hud.state.racers[0]!.forward).toBeLessThan(0);
    // 카메라가 옆을 보면 그쪽이 앞이다
    camera.position.set(-10, 2, 22);
    camera.lookAt(0, 2, 22);
    camera.updateMatrixWorld();
    cars[0]!.pose.x = 4;
    update();
    expect(hud.state.racers[0]!.forward).toBeCloseTo(4, 6);
  });

  it('내 차가 화면에서 차지한 네모: 여덟 꼭짓점을 다 담고, 후드 시점이면 없다', () => {
    const { hud, root, scene, update } = start();
    update();
    const { l, r, t, b } = hud.state.car!;
    expect(l).toBeGreaterThan(300);
    expect(l + r).toBeCloseTo(VIEW.w, 3);
    expect(r - l).toBeGreaterThan(300);
    expect(b - t).toBeGreaterThan(200);
    root.position.x = 2; // 왼쪽(+x)으로
    update();
    expect(hud.state.car!.l).toBeLessThan(l);
    expect([hud.state.racers[1]!.x, hud.state.racers[1]!.yaw]).toEqual([2, 0.1]);
    scene.shown = false;
    update();
    expect(hud.state.car).toBeUndefined();
  });

  it('출발 전 · 내 인터넷이 끊겨 다시 잇는 중', () => {
    const { hud, session, link, update } = start();
    session.race.phase = 'countdown';
    update();
    expect([hud.state.grid, hud.state.offline]).toEqual([true, false]);
    session.status = 'stopped'; // 신호등을 보지 못하고 멈춘 사람
    link.link = { at: 'again', tries: 1, nextAt: null };
    update();
    expect([hud.state.grid, hud.state.offline]).toEqual([false, true]);
  });
});
