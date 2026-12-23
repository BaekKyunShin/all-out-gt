import { CARS } from '../../data/cars';
import type { TrackDef } from '../../data/tracks/types';
import { aiField } from '../ai/field';
import { buildRacingLine, RIVAL_LINE } from '../ai/racingLine';
import { DMath } from '../math/detMath';
import { roomGrid } from '../race/roomGrid';
import { buildTrack } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { FULL_ASSISTS } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { RoomWorld, type Turn } from './roomWorld';

/** 시험 도구: 그 트랙의 출발 자리에 선 사람 humans명과 AI ai대. 화면 모델은 없다(엔진 간 시험이 브라우저마다 돈다). */
export function worldOn({ layout, startS }: TrackDef, humans: number, ai = 0, { seed = 5, gripScale = 1, laps = 1, bump = true } = {}): RoomWorld {
  const track = buildTrack(layout), grid = roomGrid(humans, ai, startS, track.length), specOf = (i: number) => CARS[(i * 5 + seed) % CARS.length]!;
  const stand = ({ s, lateral }: { s: number; lateral: number }, i: number): Vehicle => {
    const v = new Vehicle(calibrate(specOf(i)));
    v.placeAt(track, s, lateral);
    v.nitro = 1;
    return v;
  };
  const field = ai > 0 ? aiField(grid.ai.map((_, i) => specOf(humans + i)), grid.ai, seed, gripScale, track, buildRacingLine(track, RIVAL_LINE)) : [];
  for (const { vehicle } of field) vehicle.nitro = 1;
  return new RoomWorld(grid.humans.map(stand), field, { track, startS, laps, gripScale, bump });
}

/** 아무것도 하지 않는 한 틱. */
export const turn = (change: Partial<Turn> = {}): Turn => ({ keys: 0, boost: 0, recover: false, end: false, late: false, lost: false, assists: FULL_ASSISTS, ...change });

/** car를 other의 뒤 behind(m) · 옆 side(m)에 같은 방향으로, 그 빠르기(m/s)로 둔다. */
export function putBehind(world: RoomWorld, car: number, other: number, behind: number, side = 0, speed = 0): void {
  const a = world.cars[car]!, b = world.cars[other]!, { track } = world.rules;
  a.placeAt(track, b.q.s - behind, b.q.lateral + side);
  roll(a, speed);
}

export function roll(v: Vehicle, speed: number): void {
  const { sin, cos } = DMath.sincos(v.yaw, { sin: 0, cos: 0 });
  v.vx = sin * speed;
  v.vz = cos * speed;
  v.refreshSpeed();
}
