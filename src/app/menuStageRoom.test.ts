import { describe, expect, it } from 'vitest';
import { CARS } from '../data/cars';
import { newPose } from '../render/camera/cinematic';
import { roomGrid } from '../sim/race/roomGrid';
import { MenuStage, STAGE, openSide, stageCar, stageFocus, stageFor, stageToWorld, type StagePose } from './menuStage';
import { newEye, partyFar, solveParty, type PartyCar } from './room/roomShot';

const party = (h: number, a = 0): PartyCar[] => {
  const g = roomGrid(h, a, 1000, 4000);
  return [...g.humans, ...g.ai].map(({ s, lateral }, i) => ({ ...stageCar(CARS[(i * 5) % CARS.length]!), ahead: s - 974, left: lateral, ai: i >= h }));
};
const W = 1920, H = 1080, ASPECT = W / H;
/** 내 차가 party의 me번째인 무대. */
function stage(cars: PartyCar[], me: number): MenuStage {
  const s = new MenuStage('main');
  s.setViewport(W, H);
  s.setRoom(openSide(cars[me]!.left, 16, 16));
  s.setCar(cars[me]!, true);
  s.setParty(cars, cars[me]!, true);
  s.setScreen('room', true);
  return s;
}
/** 카메라의 자리와 바라보는 점(앞줄의 도로 가운데 기준). 내 차를 제자리에 +z로 세워 월드로 옮겨 읽는다. */
function camera(s: MenuStage, pose: StagePose, me: PartyCar) {
  const c = stageToWorld(pose, s.stageCar, { x: me.left, y: 0, z: me.ahead, yaw: 0 }, newPose());
  return { ahead: c.position.z, left: c.position.x, up: c.position.y, yaw: Math.atan2(c.look.x - c.position.x, c.look.z - c.position.z), fov: c.fov };
}

describe('대기실의 무대', () => {
  it('친구 방에 들어가기 전은 메인의 구도, 대기실은 제 구도다', () => {
    expect(stageFor('friends')).toBe('main');
    expect(stageFor('room')).toBe('room');
  });

  it('내 차가 어느 자리에 있든 카메라는 모두를 담는 그 자리에 선다', () => {
    const cars = party(3, 2), eye = solveParty(cars, W, H, 0, newEye());
    for (const me of [0, 1, 2]) {
      const s = stage(cars, me), got = camera(s, s.update(0, ASPECT), cars[me]!);
      expect(got.ahead).toBeCloseTo(eye.ahead, 4);
      expect(got.left).toBeCloseTo(eye.left, 4);
      expect(got.up).toBeCloseTo(eye.up, 4);
      expect(got.fov).toBeCloseTo(eye.fov, 4);
      expect(Math.cos(got.yaw - eye.yaw)).toBeCloseTo(1, 6);
    }
  });

  it('친구가 늘면 지금 자세에서 천천히 물러난다. 한 프레임에 건너뛰지 않는다', () => {
    const two = party(2), three = party(3), s = stage(two, 0);
    let last = camera(s, s.update(0, ASPECT), two[0]!);
    s.setParty(three, three[0]!);
    expect(s.moving).toBe(true);
    let steps = 0;
    for (; s.moving && steps < 400; steps++) {
      const next = camera(s, s.update(1 / 60, ASPECT), three[0]!);
      expect(Math.hypot(next.ahead - last.ahead, next.left - last.left, next.up - last.up)).toBeLessThan(0.35);
      expect(Math.abs(next.yaw - last.yaw)).toBeLessThan(0.02);
      last = next;
    }
    expect(steps / 60).toBeGreaterThan(STAGE.move);
    const eye = solveParty(three, W, H, steps / 60, newEye());
    expect(last.left).toBeCloseTo(eye.left, 1);
    // 같은 차들이면 아무 일도 없다
    s.setParty(three.map((c) => ({ ...c })), three[0]!);
    expect(s.moving).toBe(false);
  });

  it('아직 아무도 없으면 메인의 구도로 있다', () => {
    const plain = new MenuStage('main'), s = new MenuStage('main'), car = stageCar(CARS[0]!);
    for (const m of [plain, s]) {
      m.setRoom(openSide(-3, 16, 16));
      m.setCar(car, true);
    }
    s.setScreen('room', true);
    expect({ ...s.update(0, ASPECT) }).toEqual({ ...plain.update(0, ASPECT) });
  });

  it('초점: 대기실은 가장 먼 사람까지 또렷하고, 다른 화면은 전과 같이 내 차까지다', () => {
    const cars = party(5, 2), s = stage(cars, 0);
    s.update(0, ASPECT);
    const got = s.focus();
    expect(got.start).toBeCloseTo(partyFar(solveParty(cars, W, H, 0, newEye()), cars), 3);
    s.setScreen('garage', true);
    const pose = s.update(0, ASPECT);
    expect(s.focus()).toEqual(stageFocus(pose, s.stageCar));
  });

  it('뒤에 줄이 있으면 덜 흐린다(높은 데서 보는데 많이 흐리면 장난감처럼 보인다)', () => {
    const strength = (h: number, a: number): number => {
      const s = stage(party(h, a), 0);
      s.update(0, ASPECT);
      return s.focus().strength;
    };
    expect(strength(4, 0)).toBe(0.5);
    for (const [h, a] of [[1, 1], [2, 5], [5, 0], [8, 0]] as const) expect(strength(h, a), `사람 ${h} · AI ${a}`).toBe(0.3);
  });

  it('초점은 구도가 바뀌는 동안 뚝 바뀌지 않는다', () => {
    const cars = party(5, 2), s = stage(party(1), 0);
    s.update(0, ASPECT);
    let last = s.focus();
    s.setParty(cars, cars[0]!);
    for (let i = 0; i < 200; i++) {
      s.update(1 / 60, ASPECT);
      const next = s.focus();
      expect(Math.abs(next.start - last.start)).toBeLessThan(1.2);
      expect(Math.abs(next.strength - last.strength)).toBeLessThan(0.01);
      last = next;
    }
  });

  it('움직임 줄이기에서는 곧바로 바뀌고 숨 쉬지 않는다', () => {
    const s = stage(party(1), 0), cars = party(4);
    s.setReducedMotion(true);
    s.update(0, ASPECT);
    s.setParty(cars, cars[0]!);
    const a = { ...s.update(1 / 60, ASPECT) }, b = { ...s.update(5, ASPECT) };
    expect(s.moving).toBe(false);
    expect(a).toEqual(b);
  });
});
