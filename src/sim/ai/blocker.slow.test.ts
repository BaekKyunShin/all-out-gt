import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { ALPINE_CIRCUIT } from '../../data/tracks/alpine';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import { CITY_CIRCUIT } from '../../data/tracks/city';
import type { TrackDef } from '../../data/tracks/types';
import { createContact, resolveCarPair, resolveWalls } from '../collision/collision';
import { gridSlots } from '../race/session';
import { buildTrack } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { FULL_ASSISTS, emptyInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { AiDriver } from './driver';
import { buildRacingLine } from './racingLine';

const DT = 1 / 120;

interface Probe {
  v: Vehicle;
  ai: AiDriver;
  input: ReturnType<typeof emptyInput>;
  travelled: number;
  prevS: number;
  still: number;
  maxStill: number;
}

/**
 * 사용자 제보(2026-12-05): 역주행해서 차를 가로(90°)로 세워 두면 AI가 고장 난다.
 * → 멈춘 차 뒤에서 속도를 0으로 맞춰 서 버리고(옆으로 비키려면 앞으로 가야 한다) 뒤차도 줄줄이 섰다.
 * 플레이어 차를 트랙 곳곳에 가로로 세워 두고 AI 7대를 출발시켜, 모두 그 차를 지나 계속 달리는지 본다.
 */
function scenario(def: TrackDef, offset: number, onLine: boolean, seconds: number): Probe[] {
  const track = buildTrack(def.layout);
  const line = buildRacingLine(track, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 });
  const s = (def.startS + offset) % track.length;
  const player = new Vehicle(calibrate(CARS.find((c) => c.id === 'porsche-911-gt3-rs')!));
  player.placeAt(track, s, onLine ? line.offset[Math.round(s / track.spacing) % track.count]! : 0);
  player.yaw += Math.PI / 2;
  const slots = gridSlots(8, def.startS, track.length);
  const probes: Probe[] = [];
  for (let k = 1; k < 8; k++) {
    const v = new Vehicle(calibrate(CARS[k % CARS.length]!));
    v.placeAt(track, slots[k]!.s, slots[k]!.lateral);
    const ai = new AiDriver(track, line, v, { pace: 0.95, seed: k });
    probes.push({ v, ai, input: emptyInput(), travelled: 0, prevS: v.q.s, still: 0, maxStill: 0 });
  }
  const all = [player, ...probes.map((p) => p.v)];
  const contact = createContact();
  const parked = { ...emptyInput(), handbrake: true };
  for (let t = 0; t < seconds; t += DT) {
    player.step(DT, parked, { track, gripScale: 1, assists: FULL_ASSISTS });
    for (const p of probes) {
      p.ai.update(DT, all, p.input);
      p.v.step(DT, p.input, { track, gripScale: 1, assists: FULL_ASSISTS });
    }
    for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) resolveCarPair(all[a]!, all[b]!, contact);
    for (const v of all) resolveWalls(v, track, contact);
    for (const p of probes) {
      const ds = (p.v.q.s - p.prevS + track.length) % track.length;
      p.travelled += ds < track.length / 2 ? ds : ds - track.length;
      p.prevS = p.v.q.s;
      p.still = Math.abs(p.v.speed) < 1.5 ? p.still + DT : 0;
      p.maxStill = Math.max(p.maxStill, p.still);
    }
  }
  return probes;
}

describe('AI: 가로로 세운 차가 길을 막아도', () => {
  for (const def of [COAST_CIRCUIT, ALPINE_CIRCUIT, CITY_CIRCUIT]) {
    for (let offset = 150; offset <= 2850; offset += 300) {
      for (const onLine of [true, false]) {
        it(`${def.id} +${offset}m ${onLine ? '주행선 위' : '도로 가운데'}: 모두 지나가 계속 달린다`, () => {
          const probes = scenario(def, offset, onLine, 120);
          for (const p of probes) {
            expect(p.maxStill).toBeLessThan(8);
            expect(p.travelled).toBeGreaterThan(offset + 100);
          }
        });
      }
    }
  }
});
