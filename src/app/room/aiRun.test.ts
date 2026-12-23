import { describe, expect, it } from 'vitest';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import { digest } from '../../sim/fingerprint';
import { RaceSession } from '../../sim/race/session';
import { SIM_STEP } from '../../sim/step';
import { FULL_ASSISTS } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { CarPack } from '../carPack';
import { resolveWalls, createContact } from '../../sim/collision/collision';
import type { AiRun } from './aiRun';
import { aiField } from './aiTestKit';

const state = (run: AiRun): string => digest(run.cars.map(({ params: _, ...rest }) => rest));

describe('AiRun — 모두에게 같은 AI', () => {
  it('혼자 하는 레이스의 AI와 똑같이 달린다: 멀리 서 있는 내 차 하나만 없을 뿐이다', () => {
    const { run } = aiField(COAST_CIRCUIT, 4), solo = aiField(COAST_CIRCUIT, 4);
    const { track } = solo, me = new Vehicle(run.cars[0]!.params), pack = new CarPack(), contact = createContact();
    me.placeAt(track, COAST_CIRCUIT.startS + track.length / 2, 0);
    pack.reset(me, solo.run.cars);
    const field = solo.run.field;
    for (let t = 0; t < 2400; t++) {
      run.tick();
      pack.tick(true, { ...field[0]!.input, throttle: 0, brake: 0, steer: 0 }, { track, gripScale: 1, assists: FULL_ASSISTS }, {
        step: (dt, all, gripScale, dragScale) => {
          for (const { vehicle, ai, input } of field) {
            ai.update(dt, all, input);
            vehicle.step(dt, input, { track, gripScale, assists: FULL_ASSISTS, dragScale: dragScale(vehicle) });
            resolveWalls(vehicle, track, contact);
          }
        },
      }, () => {});
    }
    expect(state(run)).toBe(state(solo.run));
    expect(run.cars[0]!.speed).toBeGreaterThan(20);
  });

  it('사본은 원본과 똑같이 달리고 원본을 건드리지 않는다', () => {
    const { run } = aiField(COAST_CIRCUIT, 3), twin = aiField(COAST_CIRCUIT, 3).run;
    for (let t = 0; t < 600; t++) {
      run.tick();
      twin.tick();
    }
    const copy = run.copy(), before = state(run);
    for (let t = 0; t < 1200; t++) copy.tick();
    expect(state(run)).toBe(before);
    for (let t = 0; t < 1200; t++) twin.tick();
    expect(state(copy)).toBe(state(twin));

  });

  it('결승 기록은 그 틱에 결승선을 지난 순간이다(틱의 끝이 아니라). 화면에 보이기 전에 미리 달려 본 사본도 같은 기록을 낸다', () => {
    const { track, run } = aiField(COAST_CIRCUIT, 3, { laps: 2 });
    const race = new RaceSession(track.length, COAST_CIRCUIT.startS, 2, run.cars.map((v, i) => ({ id: `${i}`, isPlayer: false, s: () => v.q.s })), { countdownSeconds: 0, holdSeconds: 0 });
    const step = (): void => {
      run.tick();
      race.update(SIM_STEP);
    };
    for (let t = 0; t < 15_000; t++) step();
    const ahead = run.copy();
    for (let t = 0; ahead.ms.includes(null) && t < 40_000; t++) ahead.tick();
    for (let t = 0; run.ms.includes(null) && t < 40_000; t++) step();
    expect(run.ms).toEqual(ahead.ms);
    race.entrants.forEach(({ finishedAtMs }, i) => {
      expect(finishedAtMs! - run.ms[i]!).toBeGreaterThan(0);
      expect(finishedAtMs! - run.ms[i]!).toBeLessThan(SIM_STEP * 1000);
    });
  }, 60_000);
});
