import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { SURFACE_GRIP } from '../../data/challenge';
import { CANYON_CIRCUIT } from '../../data/tracks/canyon';
import { createContact, resolveWalls } from '../collision/collision';
import { buildTrack } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { FULL_ASSISTS, emptyInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { AiDriver, rivalPace } from './driver';
import { rivalLine } from './racingLine';
import { testLap } from './testDriver';

const DT = 1 / 120;
const track = buildTrack(CANYON_CIRCUIT.layout);
const line = rivalLine(track, CANYON_CIRCUIT);

/** 레이스에서 가장 빠른 상대 차(rivalPace의 끝)로 한 바퀴. offRoad = 길 밖으로 가장 멀리 나간 거리(m). */
function rivalLap(carId: string, gripScale: number): { time: number; wallHits: number; offRoad: number } {
  const v = new Vehicle(calibrate(CARS.find((c) => c.id === carId)!));
  v.placeAt(track, CANYON_CIRCUIT.startS);
  const ai = new AiDriver(track, line, v, { pace: rivalPace(1), seed: 1, gripScale });
  const contact = createContact();
  const input = emptyInput();
  let travelled = 0;
  let prevS = v.q.s;
  let wallHits = 0;
  let offRoad = 0;
  for (let t = 0; t < 240; t += DT) {
    ai.update(DT, [v], input);
    v.step(DT, input, { track, gripScale, assists: FULL_ASSISTS });
    if (resolveWalls(v, track, contact) > 0) wallHits++;
    offRoad = Math.max(offRoad, Math.abs(v.q.lateral) - track.halfWidth[v.q.index]!);
    const ds = (v.q.s - prevS + track.length) % track.length;
    if (ds < track.length / 2) travelled += ds;
    prevS = v.q.s;
    if (travelled >= track.length) return { time: t, wallHits, offRoad };
  }
  return { time: Infinity, wallHits, offRoad };
}

// 시간 상한: 첫 실행(시험 운전 최장 마름 95.7s · 빗길 102.8s · 눈길 110.2s) + 10%.
describe('레드 캐니언 서킷 완주', () => {
  for (const [name, grip, limit] of [['마른 노면', 1, 106], ['빗길', SURFACE_GRIP.wet, 114], ['눈길', SURFACE_GRIP.snow, 122]] as const) {
    it.each(CARS.map((c) => c.id))(`%s: ${name}에서 벽에 닿지 않고 한 바퀴`, (id) => {
      const r = testLap(track, CANYON_CIRCUIT.startS, id, grip);
      expect(r.time).toBeLessThan(limit);
      expect(r.wallHits).toBe(0);
    });

    it.each(CARS.map((c) => c.id))(`%s: 가장 빠른 상대 차로도 ${name}에서 벽에 닿지 않고, 길 밖으로 크게 나가지 않는다`, (id) => {
      const r = rivalLap(id, grip);
      expect(r.time).toBeLessThan(limit);
      expect(r.wallHits).toBe(0);
      expect(r.offRoad).toBeLessThan(4);
    });
  }
});
