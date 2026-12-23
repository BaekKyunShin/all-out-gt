import { describe, expect, it } from 'vitest';
import { DEG } from '../../core/math';
import { CARS } from '../../data/cars';
import { ChaseCamera, DEFAULT_CHASE } from '../../render/camera/chase';
import type { CamPose, CarPose } from '../../render/camera/cinematic';
import { roomGrid } from '../../sim/race/roomGrid';
import { stageCar } from '../menuStage';
import { newEye, solveParty, type PartyCar } from './roomShot';
import { StartTurn, TURN_S } from './startTurn';

/** 앞줄의 도로 가운데가 원점, 앞 = +z, 왼쪽 = +x. */
const FRONT = 26;
/** 도심의 오른쪽 벽(도로 가운데에서 m). */
const WALL = 16.33;
function party(h: number, a: number): PartyCar[] {
  const g = roomGrid(h, a, 1000, 4000);
  return [...g.humans, ...g.ai].map(({ s, lateral }, i) => ({ ...stageCar(CARS[(i * 5) % CARS.length]!), ahead: s - (1000 - FRONT), left: lateral, ai: i >= h }));
}
const newPose = (): CamPose => ({ position: { x: 0, y: 0, z: 0 }, look: { x: 0, y: 0, z: 0 }, fov: 0, roll: 0 });
/** 대기실의 카메라. */
function lobbyEye(cars: readonly PartyCar[]): CamPose {
  const eye = solveParty(cars, 1280, 720, 3, newEye()), reach = 10;
  return {
    position: { x: eye.left, y: eye.up, z: eye.ahead },
    look: { x: eye.left + Math.cos(eye.pitch) * Math.sin(eye.yaw) * reach, y: eye.up + Math.sin(eye.pitch) * reach, z: eye.ahead + Math.cos(eye.pitch) * Math.cos(eye.yaw) * reach },
    fov: eye.fov, roll: 0,
  };
}
/** 달릴 때의 카메라. */
function chaseEye(car: CarPose): CamPose {
  const chase = new ChaseCamera(DEFAULT_CHASE);
  chase.snap({ ...car, vx: 0, vz: 0, speed: 0, accelLat: 0, nitro: false, shake: 0 });
  return { position: { ...chase.position }, look: { ...chase.look }, fov: chase.fov, roll: 0 };
}
interface Case { name: string; cars: PartyCar[]; me: PartyCar; car: CarPose; from: CamPose; to: CamPose; turn: StartTurn }
const CASES: Case[] = Array.from({ length: 7 }, (_, i) => i + 2).flatMap((h) => [0, 1, 9 - h].flatMap((a) => {
  if (h + a > 9) return [];
  const cars = party(h, a), from = lobbyEye(cars);
  return cars.slice(0, h).map((me, i): Case => {
    const car = { x: me.left, y: 0, z: me.ahead, yaw: 0 };
    return { name: `사람 ${h} · AI ${a} · ${i + 1}번째 자리`, cars, me, car, from, to: chaseEye(car), turn: new StartTurn(from, car, cars.filter((c) => c !== me).map((c) => ({ ...c, ahead: c.ahead - me.ahead, left: c.left - me.left })), WALL - 1.5 + me.left) };
  });
}));
const STEPS = Math.round(TURN_S * 60);
const path = ({ turn, to }: Case): CamPose[] => Array.from({ length: STEPS + 1 }, (_, i) => turn.pose(i / STEPS, to, newPose()));
const dirOf = ({ position: p, look: l }: CamPose): [number, number, number] => {
  const d = [l.x - p.x, l.y - p.y, l.z - p.z] as const, n = Math.hypot(...d);
  return [d[0] / n, d[1] / n, d[2] / n];
};
const angle = (a: readonly number[], b: readonly number[]): number => Math.acos(Math.min(1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!)) / DEG;

describe('StartTurn — 대기실의 카메라가 내 차 뒤로 돌아 들어간다', () => {
  it('지금 보던 그림에서 떠나 달릴 때의 카메라에 꼭 닿는다', () => {
    for (const c of CASES) {
      const first = c.turn.pose(0, c.to, newPose()), last = c.turn.pose(1, c.to, newPose());
      expect(Object.values(first.position), c.name).toEqual(Object.values(c.from.position).map((v) => expect.closeTo(v, 5)));
      expect(angle(dirOf(first), dirOf(c.from)), c.name).toBeLessThan(0.01);
      expect(first.fov).toBeCloseTo(c.from.fov, 5);
      expect(last).toEqual(c.to);
      expect(c.turn.pose(3, c.to, newPose()), '끝난 뒤에는 그대로 따라간다').toEqual(c.to);
    }
  });

  it('차의 오른쪽으로만 돌고, 트랙의 옆벽을 넘지 않는다', () => {
    for (const c of CASES) {
      const az = path(c).map(({ position: p }) => Math.atan2(p.x - c.car.x, p.z - c.car.z));
      for (let i = 1; i < az.length - 1; i++) {
        const step = az[i]! - az[i - 1]!;
        expect(step, `${c.name} ${i}`).toBeLessThanOrEqual(1e-9);
        expect(step, `${c.name} ${i}`).toBeGreaterThan(-0.06);
      }
      for (const { position } of path(c)) expect(position.x, c.name).toBeGreaterThan(1.4 - WALL);
    }
  });

  it('어느 차도 뚫지 않는다', () => {
    for (const c of CASES)
      for (const [i, { position: p }] of path(c).entries())
        for (const o of c.cars) {
          const over = Math.abs(p.z - o.ahead - o.centerAhead) < o.length / 2 + 0.15 && Math.abs(p.x - o.left) < o.width / 2 + 0.15;
          // 마지막 자리는 달릴 때의 카메라가 정한다
          if (over && i < STEPS * 0.85) expect(p.y, `${c.name} ${i}`).toBeGreaterThan(o.height + 0.25);
        }
  });

  it('도는 내내 내 차가 화면에 있고, 시선은 갑자기 돌지 않는다', () => {
    for (const c of CASES) {
      const all = path(c);
      let was = dirOf(all[0]!);
      for (const [i, pose] of all.entries()) {
        const { position: p } = pose, to = [c.car.x - p.x, 0.6 - p.y, c.car.z - p.z], n = Math.hypot(...to), dir = dirOf(pose);
        const half = Math.atan(Math.tan((pose.fov * DEG) / 2) * (16 / 9)) / DEG;
        expect(angle(dir, to.map((v) => v / n)), `${c.name} ${i}`).toBeLessThan(half);
        expect(angle(dir, was), `${c.name} ${i}`).toBeLessThan(3);
        was = dir;
      }
    }
  });

  it('옆에 아무도 없으면 낮게 돌고, 옆 차를 넘어야 하면 그만큼만 오른다', () => {
    const top = (c: Case): number => Math.max(...path(c).map((p) => p.position.y));
    const right = CASES.filter((c) => c.cars.length === 2 && c.me.left < 0), left = CASES.filter((c) => c.cars.length === 2 && c.me.left > 0);
    for (const c of right) expect(top(c), c.name).toBeLessThan(1.8);
    for (const c of left) expect(top(c), c.name).toBeLessThan(2.8);
    for (const c of CASES) expect(top(c), c.name).toBeLessThan(4.2);
  });
});
