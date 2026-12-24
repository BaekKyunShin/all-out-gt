import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { PROVING_GROUND } from '../../data/tracks/proving';
import { purePursuitSteer } from '../ai/purePursuit';
import { SIM_STEP } from '../step';
import { buildTrack } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { FULL_ASSISTS, emptyInput, type DriverInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { driftNitro } from './drift';
import { gridSlots } from './session';
import { SoloRun, type SoloRunEnv } from './soloRun';

const track = buildTrack(PROVING_GROUND.layout);

function gridCar(id = CARS[0]!.id): Vehicle {
  const v = new Vehicle(calibrate(CARS.find((c) => c.id === id)!));
  const slot = gridSlots(1, PROVING_GROUND.startS, track.length)[0]!;
  v.placeAt(track, slot.s, slot.lateral);
  return v;
}

const env = (): SoloRunEnv => ({ track, startS: PROVING_GROUND.startS, gripScale: 1, assists: { ...FULL_ASSISTS } });

function makeRun(id?: string): SoloRun {
  return new SoloRun(gridCar(id), env());
}

const gas = (): DriverInput => ({ ...emptyInput(), throttle: 1 });

describe('SoloRun', () => {
  it('틱마다 1/120초씩 간다', () => {
    const run = makeRun();
    run.tick(emptyInput());
    run.tick(emptyInput());
    expect(run.ticks).toBe(2);
    expect(run.timeMs).toBeCloseTo(2 * SIM_STEP * 1000, 9);
  });

  it('출발선(0m)부터 10m마다 처음 지난 시각을 남긴다', () => {
    const run = makeRun();
    const input = gas();
    for (let i = 0; i < 900 && run.marks.length < 3; i++) run.tick(input);
    expect(run.marks.length).toBeGreaterThanOrEqual(3);
    expect(run.marks[0]!).toBeGreaterThan(0);
    expect(run.marks[1]!).toBeGreaterThan(run.marks[0]!);
    expect(run.marks[2]!).toBeGreaterThan(run.marks[1]!);
  });

  it('트랙 복귀 요청은 다음 틱 시작에 한 번만 한다', () => {
    const run = makeRun();
    const input = gas();
    for (let i = 0; i < 240; i++) run.tick(input);
    expect(run.vehicle.speed).toBeGreaterThan(5);
    run.requestRecover();
    expect(run.tick(emptyInput()).recovered).toBe(true);
    expect(Math.abs(run.vehicle.speed)).toBeLessThan(0.5);
    expect(run.tick(emptyInput()).recovered).toBe(false);
  });

  it('같은 조작이면 두 판이 비트 단위로 같다', () => {
    const a = makeRun();
    const b = makeRun();
    for (let i = 0; i < 600; i++) {
      const input: DriverInput = { ...gas(), steer: i % 200 < 100 ? 0.3 : -0.3 };
      a.tick(input);
      b.tick({ ...input });
    }
    expect(b.vehicle.x).toBe(a.vehicle.x);
    expect(b.vehicle.z).toBe(a.vehicle.z);
    expect(b.vehicle.yaw).toBe(a.vehicle.yaw);
    expect(b.marks).toEqual(a.marks);
  });

  it('만든 뒤 넘긴 환경을 바꿔도 이 판의 그립·보조는 그대로다', () => {
    const e = env();
    const a = new SoloRun(gridCar(), e);
    const b = makeRun();
    e.gripScale = 0.3;
    e.assists.stability = false;
    e.assists.traction = false;
    for (let i = 0; i < 600; i++) {
      const input: DriverInput = { ...gas(), steer: i % 200 < 100 ? 0.3 : -0.3 };
      a.tick(input);
      b.tick({ ...input });
    }
    expect(a.vehicle.x).toBe(b.vehicle.x);
    expect(a.vehicle.z).toBe(b.vehicle.z);
    expect(a.vehicle.speed).toBe(b.vehicle.speed);
  });

  describe('드리프트 점수(틱 안에서 재서 부스트 충전이 결정론적)', () => {
    /** 가속 → 핸드브레이크를 누르는 동안 오른쪽 드리프트 → 떼고 도로 가운데를 따라가며 제동(미끄럼이 끝나 0.6초 뒤 확정). */
    function drive(run: SoloRun, t: number): DriverInput {
      const input = gas();
      if (t >= 480 && t < 530) Object.assign(input, { handbrake: true, steer: 1 });
      else if (t >= 530) Object.assign(input, { throttle: 0, brake: 1, steer: purePursuitSteer(run.vehicle, track, 25, 0), steerMode: 'direct' });
      return input;
    }

    function driftRun(): { run: SoloRun; banked: number; nitroBefore: number; nitroAfter: number; walls: number } {
      const run = makeRun('porsche-911-gt3-rs');
      run.vehicle.nitro = 0.2;
      let banked = 0;
      let nitroBefore = 0;
      let nitroAfter = 0;
      let walls = 0;
      for (let t = 0; t < 720; t++) {
        const before = run.vehicle.nitro;
        const r = run.tick(drive(run, t));
        if (r.wall > 0) walls++;
        if (r.banked > 0) {
          expect(r.driftEvent).toEqual({ kind: 'banked', points: r.banked, combo: expect.any(Number) });
          banked = r.banked;
          nitroBefore = before;
          nitroAfter = run.vehicle.nitro;
        }
      }
      return { run, banked, nitroBefore, nitroAfter, walls };
    }

    it('핸드브레이크 드리프트가 확정되면 그 틱에 driftNitro(점수)만큼 부스트가 찬다', () => {
      const { run, banked, nitroBefore, nitroAfter, walls } = driftRun();
      expect(walls).toBe(0);
      expect(banked).toBeGreaterThan(0);
      expect(run.drift.total).toBe(banked);
      expect(nitroAfter).toBe(Math.min(1, nitroBefore + driftNitro(banked)));
      expect(run.vehicle.nitro).toBe(nitroAfter);
    });

    it('두 판이 부스트 게이지까지 비트 단위로 같다', () => {
      const a = driftRun();
      const b = driftRun();
      expect(a.banked).toBeGreaterThan(0);
      expect(b.banked).toBe(a.banked);
      expect(b.run.vehicle.nitro).toBe(a.run.vehicle.nitro);
      expect(b.run.vehicle.x).toBe(a.run.vehicle.x);
      expect(b.run.vehicle.z).toBe(a.run.vehicle.z);
    });

    it('확정·실패가 없는 틱은 banked 0, driftEvent null', () => {
      const run = makeRun();
      const r = run.tick(gas());
      expect(r.banked).toBe(0);
      expect(r.driftEvent).toBeNull();
    });
  });
});
