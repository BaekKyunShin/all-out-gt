import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { SURFACE_GRIP, SURFACES } from '../../data/challenge';
import { isChallengeTrack, TRACKS } from '../../data/tracks';
import type { TrackDef } from '../../data/tracks/types';
import { AiDriver } from '../ai/driver';
import { rivalLine } from '../ai/racingLine';
import { stepAi } from '../ai/stepAi';
import { RaceProgress } from '../race/progress';
import { gridSlots } from '../race/session';
import { SIM_STEP } from '../step';
import { buildTrack } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { emptyInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { createContact, resolveWalls } from './collision';

/**
 * 벽 타기: 브레이크를 밟지 않고 벽에 기대 도는 것이 제대로 줄여 도는 것보다 빠르면 안 된다.
 * 물리 버전 4까지는 열두 코스 모두에서 벽 쪽이 더 빠른 차가 있었고, 눈 오는 도심에서는 열두 차 모두 한 바퀴에 3~10초 빨랐다.
 */
const STEP = SIM_STEP;

interface Lap { seconds: number; wallSeconds: number }

function course(def: TrackDef) {
  const track = buildTrack(def.layout), line = rivalLine(track, def), [grid] = gridSlots(1, def.startS, track.length);
  const stand = (carId: string): { v: Vehicle; p: RaceProgress } => {
    const v = new Vehicle(calibrate(CARS.find((c) => c.id === carId)!)), p = new RaceProgress(track.length, def.startS);
    v.placeAt(track, grid!.s, grid!.lateral);
    v.nitro = 0;
    p.reset(v.q.s);
    return { v, p };
  };
  /** 같은 운전자가 코너마다 노리는 빠르기만 바꿔서 정지 출발 한 바퀴. pace가 크면 한 번도 줄이지 않는다. */
  const aiLap = (carId: string, gripScale: number, pace: number): Lap => {
    const { v, p } = stand(carId), ai = new AiDriver(track, line, v, { pace, seed: 1, gripScale }), car = { vehicle: v, ai, input: emptyInput() }, contact = createContact();
    let wall = 0, t = 0;
    for (; t < 300 && !p.lapDone; t += STEP) {
      stepAi([car], [v], track, gripScale, contact);
      if (contact.impulse > 0) wall += STEP;
      p.update(v.q.s, STEP);
    }
    return { seconds: p.lapDone ? p.lastLapMs! / 1000 : Infinity, wallSeconds: wall };
  };
  /** 방향키를 한 번도 누르지 않고 ↑ + Shift만. */
  const straightLap = (carId: string): number => {
    const { v, p } = stand(carId), contact = createContact(), input = { ...emptyInput(), throttle: 1, nitro: true };
    v.nitro = 1;
    for (let t = 0; t < 300 && !p.lapDone; t += STEP) {
      v.step(STEP, input, { track, gripScale: 1, assists: { stability: true, traction: true, abs: true, drift: true, autoGear: true } });
      resolveWalls(v, track, contact);
      p.update(v.q.s, STEP);
    }
    return p.lapDone ? p.lastLapMs! / 1000 : Infinity;
  };
  return { aiLap, straightLap };
}

describe('벽 타기는 이득이 아니다', () => {
  for (const def of TRACKS.filter(isChallengeTrack)) {
    const { aiLap } = course(def);
    it.each(SURFACES)(`${def.name.ko} %s: 열두 차 모두, 줄이지 않고 벽에 기대 도는 쪽이 느리다`, (surface) => {
      const grip = SURFACE_GRIP[surface];
      for (const { id } of CARS) {
        const braking = Math.min(...[0.9, 1, 1.1].map((pace) => aiLap(id, grip, pace).seconds)), leaning = aiLap(id, grip, 9);
        if (leaning.wallSeconds < 0.3) continue; // 줄일 데가 거의 없는 서킷이라 기댈 일도 없었다
        expect(leaning.seconds - braking, `${id}: 벽에 닿은 시간 ${leaning.wallSeconds.toFixed(1)}초`).toBeGreaterThan(def.id === 'city' ? 1 : 0.3); // 급한 코너가 많은 도심이 가장 벌어졌던 곳이다
      }
    });
  }

  it('첫 서킷에서 방향키 없이 ↑ + Shift만 누르면 완주는 하지만, 상대 가운데 가장 느린 차보다도 느리다', () => {
    const { aiLap, straightLap } = course(TRACKS[0]!);
    for (const { id } of CARS) {
      const lap = straightLap(id);
      expect(lap, id).toBeLessThan(300);
      expect(lap, id).toBeGreaterThan(aiLap(id, 1, 0.6).seconds);
    }
  });
});
