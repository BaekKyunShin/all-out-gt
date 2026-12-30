import { describe, expect, it } from 'vitest';
import { ChaseCamera, DEFAULT_CHASE, type CameraTarget } from './chase';

function target(over: Partial<CameraTarget> = {}): CameraTarget {
  return { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, speed: 0, accelLat: 0, nitro: false, shake: 0, ...over };
}

function settle(cam: ChaseCamera, t: CameraTarget, seconds: number, dt = 1 / 120): void {
  for (let s = 0; s < seconds; s += dt) cam.update(dt, t);
}

describe('ChaseCamera', () => {
  it('sits behind and above the car', () => {
    const cam = new ChaseCamera(DEFAULT_CHASE);
    cam.snap(target());
    settle(cam, target(), 2);
    // yaw 0 → 전방 +Z, 카메라는 -Z 쪽
    expect(cam.position.z).toBeLessThan(-DEFAULT_CHASE.distance * 0.8);
    expect(cam.position.y).toBeGreaterThan(DEFAULT_CHASE.height * 0.8);
    expect(Math.abs(cam.position.x)).toBeLessThan(0.05);
  });

  it('widens the field of view with speed and nitro, up to a cap', () => {
    const cam = new ChaseCamera(DEFAULT_CHASE);
    settle(cam, target({ speed: 0 }), 1);
    const slow = cam.fov;
    settle(cam, target({ speed: 60, vz: 60 }), 2);
    const fast = cam.fov;
    settle(cam, target({ speed: 200, vz: 200, nitro: true }), 2);
    expect(fast).toBeGreaterThan(slow + 5);
    expect(cam.fov).toBeLessThanOrEqual(DEFAULT_CHASE.fovMax + DEFAULT_CHASE.nitroKick + 1e-6);
  });

  it('follows the same way at different frame rates', () => {
    const run = (dt: number): number => {
      const cam = new ChaseCamera(DEFAULT_CHASE);
      cam.snap(target());
      let z = 0;
      for (let t = 0; t < 2; t += dt) {
        z += 30 * dt;
        cam.update(dt, target({ z, vz: 30, speed: 30 }));
      }
      return cam.position.z - z;
    };
    expect(run(1 / 30)).toBeCloseTo(run(1 / 240), 0);
  });

  it('slides toward the outside of a turn under lateral g', () => {
    const neutral = new ChaseCamera(DEFAULT_CHASE);
    const turning = new ChaseCamera(DEFAULT_CHASE);
    settle(neutral, target({ speed: 30, vz: 30 }), 2);
    settle(turning, target({ speed: 30, vz: 30, accelLat: 12 }), 2);
    // 왼쪽 선회(accelLat>0) → 카메라는 오른쪽(-X)으로 밀린다
    expect(turning.position.x).toBeLessThan(neutral.position.x - 0.1);
    expect(Math.abs(turning.roll)).toBeGreaterThan(0.005);
  });

  it('does not shake when shake intensity is zero and the car is slow', () => {
    const cam = new ChaseCamera(DEFAULT_CHASE);
    settle(cam, target(), 1);
    expect(cam.shakeOffset.x).toBe(0);
    expect(cam.shakeOffset.y).toBe(0);
    settle(cam, target({ shake: 1 }), 0.5);
    expect(Math.abs(cam.shakeOffset.x) + Math.abs(cam.shakeOffset.y)).toBeGreaterThan(0);
  });
});

describe('ChaseCamera 거리 유지', () => {
  it('일정 속도로 달리면 속도와 상관없이 정해진 거리 뒤에 머문다(지연이 쌓이지 않음)', () => {
    for (const v of [20, 60, 90]) {
      const cam = new ChaseCamera(DEFAULT_CHASE);
      let z = 0;
      cam.snap(target({ vz: v, speed: v }));
      for (let t = 0; t < 3; t += 1 / 120) {
        z += v / 120;
        cam.update(1 / 120, target({ z, vz: v, speed: v }));
      }
      const want = DEFAULT_CHASE.distance + DEFAULT_CHASE.distancePerSpeed * v;
      expect(Math.abs(z - cam.position.z - want), `v=${v}`).toBeLessThan(0.3);
    }
  });

  it('세게 가속하면 조금(최대 1.2m) 뒤로 밀린다', () => {
    const cam = new ChaseCamera(DEFAULT_CHASE);
    let z = 0;
    let v = 30;
    cam.snap(target({ vz: v, speed: v }));
    for (let t = 0; t < 2; t += 1 / 120) {
      v += 12 / 120;
      z += v / 120;
      cam.update(1 / 120, target({ z, vz: v, speed: v, accelLong: 12 }));
    }
    const base = DEFAULT_CHASE.distance + DEFAULT_CHASE.distancePerSpeed * v;
    const extra = z - cam.position.z - base;
    expect(extra).toBeGreaterThan(0.4);
    expect(extra).toBeLessThan(1.3);
  });
});

describe('드리프트 카메라', () => {
  const DEG = Math.PI / 180;
  const V = 25;
  /** 차는 +Z(yaw 0)를 보는데 진행 방향은 오른쪽으로 slipDeg만큼 틀어진 왼쪽 드리프트(z는 진행 거리). */
  const sliding = (slipDeg: number, z = 0): CameraTarget => {
    const vel = -slipDeg * DEG;
    return target({ z, speed: V, vx: Math.sin(vel) * V, vz: Math.cos(vel) * V });
  };
  /** 화면이 바라보는 방향(카메라 → 바라보는 점). */
  const viewYaw = (cam: ChaseCamera): number => Math.atan2(cam.look.x - cam.position.x, cam.look.z - cam.position.z);
  /** 카메라가 차 뒤에서 옆으로 돌아간 각(0 = 바로 뒤, 클수록 옆면이 보인다). */
  const around = (cam: ChaseCamera, t: CameraTarget): number => Math.atan2(cam.position.x - t.x, t.z - cam.position.z);
  const NO_SWING = { ...DEFAULT_CHASE, driftVelocityBlend: DEFAULT_CHASE.velocityBlend, driftSide: 0, driftPull: 0 };

  function settled(slipDeg: number, cfg = DEFAULT_CHASE, seconds = 3): { cam: ChaseCamera; t: CameraTarget } {
    const cam = new ChaseCamera(cfg);
    const t = sliding(slipDeg);
    cam.snap(t);
    settle(cam, t, seconds);
    return { cam, t };
  }

  it('미끄럼각이 클수록 화면이 진행 방향을 더 따른다', () => {
    const follow = (slipDeg: number): number => viewYaw(settled(slipDeg).cam) / (-slipDeg * DEG);
    expect(follow(20)).toBeGreaterThan(follow(10) + 0.1);
    expect(follow(35)).toBeGreaterThan(follow(20));
    expect(follow(35)).toBeGreaterThan(0.75);
  });

  it('드리프트 중에는 카메라가 바깥으로 돌아 차 옆면이 더 보인다', () => {
    const swing = settled(30);
    const plain = settled(30, NO_SWING);
    expect(around(swing.cam, swing.t)).toBeGreaterThan(around(plain.cam, plain.t) + 10 * DEG);
  });

  it('스핀처럼 미끄럼각이 아주 커져도 드리프트 카메라가 더 휘둘리지 않는다', () => {
    const extra = (slipDeg: number): number => {
      const swing = settled(slipDeg);
      const plain = settled(slipDeg, NO_SWING);
      return Math.hypot(swing.cam.position.x - plain.cam.position.x, swing.cam.position.z - plain.cam.position.z);
    };
    const drift = extra(40);
    expect(drift).toBeGreaterThan(1);
    for (const slipDeg of [60, 120, 170]) expect(extra(slipDeg), `${slipDeg}°`).toBeLessThan(drift + 0.3);
  });

  it('작은 미끄럼(8° 미만)에서는 평소 카메라와 똑같다', () => {
    const swing = settled(6);
    const plain = settled(6, NO_SWING);
    expect(swing.cam.position.x).toBeCloseTo(plain.cam.position.x, 9);
    expect(swing.cam.position.z).toBeCloseTo(plain.cam.position.z, 9);
    expect(viewYaw(swing.cam)).toBeCloseTo(viewYaw(plain.cam), 9);
  });

  it('미끄럼이 사라지면 부드럽게 평소 자리로 돌아온다', () => {
    const cam = new ChaseCamera(DEFAULT_CHASE);
    const calm = new ChaseCamera(DEFAULT_CHASE);
    cam.snap(sliding(30));
    settle(cam, sliding(30), 2);
    // 한 프레임 만에 튀지 않는다.
    const before = { ...cam.position };
    cam.update(1 / 120, sliding(0));
    expect(Math.hypot(cam.position.x - before.x, cam.position.z - before.z)).toBeLessThan(0.1);
    settle(cam, sliding(0), 3);
    calm.snap(sliding(0));
    settle(calm, sliding(0), 3);
    expect(cam.position.x).toBeCloseTo(calm.position.x, 2);
    expect(cam.position.z).toBeCloseTo(calm.position.z, 2);
  });

  it('드리프트로 들어가고 나오는 움직임이 프레임 속도와 무관하다', () => {
    const run = (dt: number): { x: number; z: number } => {
      const cam = new ChaseCamera(DEFAULT_CHASE);
      cam.snap(sliding(0));
      let z = 0;
      for (let t = 0; t < 1.5; t += dt) {
        z += V * dt;
        cam.update(dt, sliding(t < 0.9 ? 32 : 0, z));
      }
      return { x: cam.position.x, z: cam.position.z - z };
    };
    const slow = run(1 / 30);
    const fast = run(1 / 240);
    expect(slow.x).toBeCloseTo(fast.x, 1);
    expect(slow.z).toBeCloseTo(fast.z, 1);
  });
});

describe('언덕에서의 높이', () => {
  /** 길 높이 y(t)를 속도 v로 달리며 카메라가 차보다 얼마나 위에 있는지 잰다(처음 settle초는 빼고). */
  function heights(y: (t: number) => number, seconds: number, settleS = 0, dt = 1 / 120): { min: number; max: number } {
    const v = 60;
    const cam = new ChaseCamera(DEFAULT_CHASE);
    cam.snap(target({ y: y(0), vz: v, speed: v }));
    let min = Infinity;
    let max = -Infinity;
    for (let t = dt; t < seconds; t += dt) {
      cam.update(dt, target({ y: y(t), z: v * t, vz: v, speed: v }));
      if (t < settleS) continue;
      min = Math.min(min, cam.position.y - y(t));
      max = Math.max(max, cam.position.y - y(t));
    }
    return { min, max };
  }

  it('오르막을 계속 달려도 정해진 높이에 머문다(가라앉지 않는다)', () => {
    const h = heights((t) => 60 * 0.1 * t, 4, 2);
    expect(h.min).toBeCloseTo(DEFAULT_CHASE.height, 1);
    expect(h.max).toBeCloseTo(DEFAULT_CHASE.height, 1);
  });

  it('내리막에서는 길과 나란하다: 차와 앞길이 평지에서와 같은 자리에 보인다(뒷날개가 코너를 가리지 않는다)', () => {
    const v = 60;
    const run = (grade: number): ChaseCamera => {
      const cam = new ChaseCamera(DEFAULT_CHASE);
      cam.snap(target({ vz: v, speed: v }));
      for (let i = 1; i <= 480; i++) cam.update(1 / 120, target({ y: (v * grade * i) / 120, z: (v * i) / 120, vz: v, speed: v }));
      return cam;
    };
    const [flat, down] = [run(0), run(-0.08)];
    const back = 4 * v - down.position.z;
    // 내리막의 노면 높이: 카메라 아래(차보다 뒤)는 차보다 높고, 바라보는 곳(앞)은 낮다.
    const road = -0.08 * 4 * v;
    expect(down.position.y - (road + 0.08 * back)).toBeCloseTo(flat.position.y, 1);
    expect(down.look.y - (road - 0.08 * DEFAULT_CHASE.lookAhead)).toBeCloseTo(flat.look.y, 1);
  });

  it('꼭대기를 넘어 내리막으로 들어설 때 카메라가 튀어 오르지 않는다', () => {
    // 8% 오르막 2초 → 1초에 걸쳐 8% 내리막 → 2초. 차 위 높이가 변하는 빠르기를 본다.
    const v = 60;
    const cam = new ChaseCamera(DEFAULT_CHASE);
    cam.snap(target({ vz: v, speed: v }));
    let y = 0;
    let last = cam.position.y;
    let fastest = 0;
    for (let i = 1; i <= 600; i++) {
      y += (v * 0.08 * Math.max(-1, Math.min(1, 1 - 2 * (i / 120 - 2)))) / 120;
      cam.update(1 / 120, target({ y, z: (v * i) / 120, vz: v, speed: v }));
      if (i > 60) fastest = Math.max(fastest, Math.abs(cam.position.y - y - last) * 120);
      last = cam.position.y - y;
    }
    expect(fastest).toBeLessThan(0.8);
  });

  it('언덕에 들어서고 꼭대기를 넘는 동안에도 높이가 크게 변하지 않는다', () => {
    // 1초에 걸쳐 10% 오르막이 되고, 2초 오른 뒤, 1초에 걸쳐 평지가 된다.
    const rate = (t: number): number => 6 * Math.max(0, Math.min(1, t, 4 - t));
    const ys = [0];
    for (let i = 1; i <= 720; i++) ys.push(ys[i - 1]! + rate(i / 120) / 120);
    const h = heights((t) => ys[Math.round(t * 120)]!, 6);
    expect(h.min).toBeGreaterThan(DEFAULT_CHASE.height - 0.2);
    expect(h.max).toBeLessThan(DEFAULT_CHASE.height + 0.2);
  });

  it('노면의 잔 요철은 그대로 따라가지 않는다', () => {
    const bump = 0.03;
    const cam = new ChaseCamera(DEFAULT_CHASE);
    cam.snap(target({ vz: 60, speed: 60 }));
    let low = Infinity;
    let high = -Infinity;
    for (let t = 0; t < 3; t += 1 / 120) {
      cam.update(1 / 120, target({ y: bump * Math.sin(2 * Math.PI * 10 * t), vz: 60, speed: 60 }));
      if (t < 1) continue;
      low = Math.min(low, cam.position.y);
      high = Math.max(high, cam.position.y);
    }
    expect(high - low).toBeLessThan(2 * bump * 0.35);
  });

  it('언덕을 따르는 높이가 프레임 속도와 무관하다', () => {
    const run = (dt: number): number => {
      const cam = new ChaseCamera(DEFAULT_CHASE);
      const y = (t: number): number => (t < 1 ? 3 * t * t : 3 + 6 * (t - 1));
      cam.snap(target({ vz: 60, speed: 60 }));
      const n = Math.round(1.2 / dt);
      for (let i = 1; i <= n; i++) cam.update(dt, target({ y: y(i * dt), vz: 60, speed: 60 }));
      return cam.position.y;
    };
    expect(run(1 / 30)).toBeCloseTo(run(1 / 240), 1);
  });
});

describe('상용 레이싱 게임 같은 속도감', () => {
  it('시속 250km에서는 정지 때보다 시야각이 뚜렷이 넓되, 코너가 멀어 보일 만큼 넓지는 않다', () => {
    const cam = new ChaseCamera(DEFAULT_CHASE);
    settle(cam, target({ speed: 0 }), 1);
    const still = cam.fov;
    const v = 250 / 3.6;
    settle(cam, target({ speed: v, vz: v }), 3);
    expect(cam.fov - still).toBeGreaterThan(18);
    expect(cam.fov).toBeLessThan(83);
  });

  it('세게 브레이크를 밟아도 큰 차가 화면 아래에 닿을 만큼 다가붙지 않는다', () => {
    const v = 50;
    const near = (accelLong: number): number => {
      const cam = new ChaseCamera(DEFAULT_CHASE);
      settle(cam, target({ speed: v, vz: v, accelLong }), 3);
      return -cam.position.z;
    };
    expect(near(0) - near(-12)).toBeLessThan(0.7);
    expect(near(0) - near(-12)).toBeGreaterThan(0.3);
  });

  it('빨라질수록 카메라가 조금 다가붙는다(시야각 확대와 함께 배경이 쏟아지는 느낌)', () => {
    expect(DEFAULT_CHASE.distancePerSpeed).toBeLessThan(0);
    expect(DEFAULT_CHASE.distance + DEFAULT_CHASE.distancePerSpeed * 70).toBeGreaterThan(4.5);
  });

  it('코너에서 원심력 방향으로 화면이 더 기운다(1g에 1.5° 이상)', () => {
    expect(DEFAULT_CHASE.rollPerG).toBeGreaterThan((1.5 * Math.PI) / 180);
  });
});
