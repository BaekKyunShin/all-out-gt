import { describe, expect, it } from 'vitest';
import { AiDriver } from '../sim/ai/driver';
import { rivalLine } from '../sim/ai/racingLine';
import { stepAi } from '../sim/ai/stepAi';
import { createContact } from '../sim/collision/collision';
import { RaceProgress } from '../sim/race/progress';
import { gridSlots } from '../sim/race/session';
import { SIM_STEP } from '../sim/step';
import { buildTrack } from '../sim/track/track';
import { calibrate } from '../sim/vehicle/calibrate';
import { emptyInput, type CarSpec } from '../sim/vehicle/types';
import { Vehicle } from '../sim/vehicle/vehicle';
import { CARS } from './cars';
import { SURFACE_GRIP, SURFACES } from './challenge';
import { isChallengeTrack, TRACKS } from './tracks';

/**
 * 등급 안의 차들은 어느 노면에서나 견줄 만하고, 등급의 차례는 지켜진다.
 * 같은 솜씨(상대 AI, 한계의 92%)로 네 서킷을 정지 출발 한 바퀴씩 돌아 그 합으로 견준다. 가장 빠른 길을 찾은 랩이 아니라 어림이라
 * (AI는 R8의 선회 한계를 다 쓰지 못하고, GT-R은 거꾸로 후하게 나온다) 크게 벌어지는 것만 막는다.
 * 2026-12-29에 맞추기 전에는 A가 9 · 11 · 14초(마름 · 젖음 · 눈), B가 9초씩 벌어졌다. S는 이 어림으로는 시론이 눈에서 크게 처져 넣지 않았다.
 */
const SPREAD = { A: 9.5, B: 6 } as const;
const courses = TRACKS.filter(isChallengeTrack).map((def) => {
  const track = buildTrack(def.layout);
  return { track, line: rivalLine(track, def), startS: def.startS };
});

function lap({ track, line, startS }: (typeof courses)[number], spec: CarSpec, gripScale: number): number {
  const v = new Vehicle(calibrate(spec)), p = new RaceProgress(track.length, startS), [grid] = gridSlots(1, startS, track.length);
  v.placeAt(track, grid!.s, grid!.lateral);
  v.nitro = 0;
  p.reset(v.q.s);
  const car = { vehicle: v, ai: new AiDriver(track, line, v, { pace: 0.92, seed: 1, gripScale }), input: emptyInput() }, contact = createContact();
  for (let t = 0; t < 300 && !p.lapDone; t += SIM_STEP) {
    stepAi([car], [v], track, gripScale, contact);
    p.update(v.q.s, SIM_STEP);
  }
  return p.lapDone ? p.lastLapMs! / 1000 : Infinity;
}

describe.each(SURFACES)('등급 균형 — %s', (surface) => {
  const sums = CARS.map((spec) => ({ id: spec.id, carClass: spec.carClass, sum: courses.reduce((a, c) => a + lap(c, spec, SURFACE_GRIP[surface]), 0) }));
  const of = (carClass: CarSpec['carClass']): number[] => sums.filter((x) => x.carClass === carClass).map((x) => x.sum);
  const text = (carClass: CarSpec['carClass']): string => sums.filter((x) => x.carClass === carClass).map((x) => `${x.id} ${x.sum.toFixed(1)}`).join(' · ');

  it.each(['A', 'B'] as const)('%s 등급: 네 서킷 합이 크게 벌어지지 않는다', (carClass) => {
    expect(Math.max(...of(carClass)) - Math.min(...of(carClass)), text(carClass)).toBeLessThan(SPREAD[carClass]);
  });

  it('등급마다 가장 빠른 차는 S · A · B 차례이고, B의 가장 빠른 차도 A의 가장 느린 차보다 느리다', () => {
    expect(Math.min(...of('S'))).toBeLessThan(Math.min(...of('A')));
    expect(Math.max(...of('A'))).toBeLessThan(Math.min(...of('B')) - 10);
  });
});
