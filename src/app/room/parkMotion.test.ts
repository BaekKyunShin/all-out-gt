import { describe, expect, it } from 'vitest';
import { Parking, ROLL_TIME } from './parkMotion';

const DIMS = { wheelRadius: 0.35, wheelbase: 2.6 };
const run = (p: Parking, seconds: number, dt = 1 / 60, each: () => void = () => undefined): void => {
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    p.update(dt);
    each();
  }
};

describe('출발 자리에 서는 움직임', () => {
  it('처음부터 서 있던 차는 움직이지 않는다', () => {
    const p = new Parking(DIMS);
    run(p, 1);
    expect(p).toMatchObject({ back: 0, aside: 0, yaw: 0, steer: 0, speed: 0, dive: 0, brake: 0, moving: false });
  });

  it('뒤에서 굴러와 제자리에 정확히 선다. 되돌아가거나 튀지 않는다', () => {
    const p = new Parking(DIMS);
    p.rollIn(0);
    expect(p.back, '배경 흐림 속에서 나타난다').toBeGreaterThan(60);
    expect(p.moving).toBe(true);
    let last = p.back, fastest = 0;
    run(p, ROLL_TIME + 0.1, 1 / 60, () => {
      expect(p.back).toBeLessThanOrEqual(last);
      fastest = Math.max(fastest, (last - p.back) * 60);
      last = p.back;
    });
    expect(fastest).toBeLessThan(22);
    expect(p).toMatchObject({ back: 0, aside: 0, yaw: 0, steer: 0, speed: 0 });
    expect(ROLL_TIME).toBeLessThan(5.5);
  });

  it('바퀴는 굴러간 만큼 돈다', () => {
    const p = new Parking(DIMS);
    p.rollIn(0);
    const { back, spin } = p;
    run(p, 1);
    expect((p.spin - spin) * DIMS.wheelRadius).toBeCloseTo(back - p.back, 6);
    expect(p.speed / DIMS.wheelRadius).toBeGreaterThan(10);
  });

  it('멈추는 동안 앞이 숙고, 서고 나면 한 번 되튀었다가 가라앉는다. 브레이크등은 서고도 조금 더 켜져 있다', () => {
    const p = new Parking(DIMS);
    p.rollIn(0);
    let deepest = 0, rebound = 0;
    run(p, ROLL_TIME + 1.5, 1 / 120, () => {
      deepest = Math.max(deepest, p.dive);
      if (p.back === 0) rebound = Math.min(rebound, p.dive);
      if (p.speed > 0.5 && p.back < 6) expect(p.brake).toBeGreaterThan(0.9);
    });
    expect(deepest).toBeGreaterThan(0.012);
    expect(deepest).toBeLessThan(0.04);
    expect(rebound).toBeLessThan(-0.002);
    const q = new Parking(DIMS);
    q.rollIn(0);
    run(q, ROLL_TIME + 0.2);
    expect(q.brake).toBeGreaterThan(0.9);
    expect(q.moving, '차체가 아직 흔들린다').toBe(true);
    run(q, 2.5);
    expect(q.brake).toBe(0);
    expect(q.dive).toBe(0);
    expect(q.moving).toBe(false);
  });

  it('뒤에 AI가 서 있으면 그 사이로 와서 마지막에 자리로 옮긴다: 나란한 동안은 비켜 있고, 꺾는 각은 완만하다', () => {
    const p = new Parking(DIMS);
    p.rollIn(1.6);
    expect(p.aside).toBeCloseTo(1.6, 6);
    let turned = 0;
    run(p, ROLL_TIME + 0.1, 1 / 120, () => {
      if (p.back > 9) expect(p.aside).toBeCloseTo(1.6, 6);
      expect(Math.abs(p.yaw)).toBeLessThan(0.36);
      turned = Math.min(turned, p.yaw);
    });
    expect(turned, '왼쪽으로 비켜 있다가 오른쪽으로 들어온다').toBeLessThan(-0.1);
    expect(p).toMatchObject({ aside: 0, yaw: 0, steer: 0 });
    // 더 멀리 비켜 온 차는 더 일찍부터 천천히 옮긴다
    p.rollIn(-3);
    run(p, ROLL_TIME, 1 / 120, () => expect(Math.abs(p.yaw)).toBeLessThan(0.36));
  });

  it('프레임이 느려도 같은 자리에 선다. place는 하던 움직임을 그친다', () => {
    const p = new Parking(DIMS);
    p.rollIn(0);
    run(p, ROLL_TIME + 3, 0.1);
    expect(p).toMatchObject({ back: 0, dive: 0, moving: false });
    p.rollIn(1.6);
    p.update(0.5);
    p.place();
    expect(p).toMatchObject({ back: 0, aside: 0, yaw: 0, steer: 0, speed: 0, dive: 0, brake: 0, moving: false });
  });
});
